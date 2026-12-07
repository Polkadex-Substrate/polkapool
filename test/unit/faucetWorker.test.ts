import { afterEach, expect, test, vi } from 'vitest';
import worker from '../../worker/index.ts';
import { readFileSync } from 'node:fs';

const host = 'https://swap-testnet.polkadex.ee';
const address = 'eskp2V5rTkRXGpBBV35ue1Dzbtu8QG2riA3FsfycBLfbwxd89';
const hash = '0x' + 'ab'.repeat(32);
const request = (overrides: Record<string,string> = {}, method = 'POST', origin = host) => new Request(origin+'/api/faucet', {
  method, headers: {origin, 'CF-Connecting-IP': '192.0.2.1', 'X-Faucet-Address': address, ...overrides},
});
const api = 'https://faucet-testnet.polkadex.ee/faucet/v1';
const env = () => ({ FAUCET_API: api, FAUCET_API_KEY: 'fixture', FAUCET_AUTH_HEADER:'X-Faucet-Key', FAUCET_LIMIT: { limit: vi.fn(async () => ({success:true})) } });
const reply = (value: unknown, status = 200) => Response.json(value, {status});
afterEach(() => vi.unstubAllGlobals());
test('testnet alone binds a three-per-minute limit and the API always reaches the Worker', () => {
  const config = JSON.parse(readFileSync('wrangler.jsonc','utf8').replace(/^\s*\/\/.*$/gm,''));
  expect(config.env.testnet.ratelimits[0]).toMatchObject({name:'FAUCET_LIMIT',simple:{limit:3,period:60}});
  expect(config.env.mainnet.ratelimits).toBeUndefined();
  expect(config.assets.run_worker_first).toContain('/api/faucet');
});
test('calls the supplied v1 drip once, preserves the client IP and keeps the key at the edge', async () => {
  const send = vi.fn().mockResolvedValue(reply({ok:true,tx_hash:hash}));
  vi.stubGlobal('fetch',send);
  const bindings = env();
  const r = await worker.fetch(request({'X-Faucet-Key':'untrusted','X-Forwarded-For':'forged'}),bindings);
  expect(r.status).toBe(200); expect(await r.json()).toEqual({hash}); expect(r.headers.get('cache-control')).toContain('no-store');
  expect(bindings.FAUCET_LIMIT.limit).toHaveBeenCalledWith({key:'192.0.2.1'});
  expect(send).toHaveBeenCalledTimes(1);
  const [url,options]=send.mock.calls[0]!;
  expect(url).toBe('https://faucet-testnet.polkadex.ee/faucet/v1/drip');
  expect(JSON.parse(options.body)).toEqual({address});
  const headers=new Headers(options.headers);
  expect(headers.get('X-Faucet-Key')).toBe('fixture');
  expect(headers.get('X-Forwarded-For')).toBe('192.0.2.1');
  expect(options).toMatchObject({method:'POST',redirect:'error'});
});
test('refuses invalid callers, missing bindings and rate-limited clients before forwarding', async () => {
  const send = vi.fn(); vi.stubGlobal('fetch',send);
  const b=env(); const main='https://swap.polkadex.ee';
  for (const [req, bindings, status] of [
    [request({},'POST',main),b,404], [request({},'DELETE'),b,405], [request({origin:main}),b,403],
    [request({'X-Faucet-Address':'0x123'}),b,400], [new Request(host+'/api/faucet',{method:'POST',headers:{origin:host}}),b,400],
    [request(),{},503], [request(),{...b,FAUCET_AUTH_HEADER:''},503], [request(),{...b,FAUCET_AUTH_HEADER:'Host'},503],
    [request(),{FAUCET_API:api,FAUCET_API_KEY:'fixture',FAUCET_AUTH_HEADER:'X-Faucet-Key'},503], [request({'CF-Connecting-IP':''}),b,503],
  ] as const) expect((await worker.fetch(req,bindings)).status).toBe(status);
  b.FAUCET_LIMIT.limit.mockResolvedValueOnce({success:false});
  const limited = await worker.fetch(request(),b);
  expect(limited.status).toBe(429); expect(limited.headers.get('retry-after')).toBe('60');
  b.FAUCET_LIMIT.limit.mockRejectedValueOnce(Error('down'));
  expect((await worker.fetch(request(),b)).status).toBe(503);
  expect(send).not.toHaveBeenCalled();
});
test('propagates quota and authorization outcomes, and never retries an uncertain payout',async () => {
  const send=vi.fn(); vi.stubGlobal('fetch',send);
  for(const [response,status,after] of [
    [new Response(null,{status:429,headers:{'retry-after':'120'}}),429,'120'],
    [new Response(null,{status:429}),429,null], [reply({},401),503,null], [reply({},403),503,null],
    [reply({},400),400,null], [reply({},500),502,null], [new Response('invalid'),502,null],
    [reply({}),502,null], [reply({error:'failed'}),502,null], [reply({ok:false}),502,null], [reply({success:false}),502,null],
    [Error('timeout'),502,null],
  ] as const) {
    send.mockReset();
    if (response instanceof Error) send.mockRejectedValueOnce(response); else send.mockResolvedValueOnce(response);
    const r=await worker.fetch(request(),env()); expect(r.status).toBe(status);
    expect(r.headers.get('retry-after')).toBe(after); expect(send).toHaveBeenCalledTimes(1);
  }
  for (const [data,receipt] of [[{ok:true},null],[{txHash:hash},hash],[{tx:hash},hash],[{success:true,tx:'n/a'},null]] as const) {
    send.mockResolvedValueOnce(reply(data)); expect(await (await worker.fetch(request(),env())).json()).toEqual({hash:receipt});
  }
});

test('public status reports only verified pool amounts and quotas from the supplied API', async () => {
  const send = vi.fn(); vi.stubGlobal('fetch',send);
  const data={tusdt_asset:777001,drip:{pdex:10,tusdt:100},limits:{per_address_24h:1,per_ip_24h:20,per_day:200}};
  const read=()=>worker.fetch(request({},'GET'),{FAUCET_API: api});
  send.mockResolvedValueOnce(reply(data));
  expect(await (await read()).json()).toEqual({pdex:10,tusdt:100,assetId:777001,perAddress:1,perIp:20,total:200});
  expect(send.mock.calls[0]![0]).toBe('https://faucet-testnet.polkadex.ee/faucet/v1/status');
  expect(send.mock.calls[0]![1].headers).toBeUndefined();
  for(const bad of [{...data,tusdt_asset:0},{...data,drip:{pdex:-1,tusdt:0}},{}]){
    send.mockResolvedValueOnce(reply(bad)); expect((await read()).status).toBe(503);
  }
  send.mockResolvedValueOnce(reply({},500)); expect((await read()).status).toBe(503);
  send.mockRejectedValueOnce(Error('offline')); expect((await read()).status).toBe(503);
});
