// @vitest-environment node
import { createListener } from '../../scripts/faucet/http.ts';
import { createServer, request } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { encodeAddress } from '@polkadot/util-crypto';
import { createFaucet, type PrepareGrant } from '../../scripts/faucet/service.ts';
import { grantCall, prepareGrant } from '../../scripts/faucet/chain.ts';
import { TESTNET } from '../../src/config/networks.ts';

const host = 'https://faucet-testnet.polkadex.ee';
const account = (n: number, prefix = 88) => encodeAddress(new Uint8Array(32).fill(n), prefix);
const hash = '0x' + 'ab'.repeat(32);
function setup(db = new DatabaseSync(':memory:'), prepare: PrepareGrant = vi.fn(async () => ({hash, send: vi.fn()}))) {
  let now = 1000;
  const handle = createFaucet(db, prepare, () => now);
  const get = (path = '/') => handle(new Request(host + path), '192.0.2.1');
  const post = (address: string, ip = '192.0.2.1', origin = host) =>
    handle(new Request(host + '/claim', {method: 'POST', headers: {origin}, body: new URLSearchParams({address})}), ip);
  return {db, get, post, prepare, nextDay: () => { now += 86_400_000; }};
}
describe('testnet faucet', () => {
  it('offers both pool assets and requires only a public address', async () => {
    const s = setup(); const page = await s.get(); expect(page.status).toBe(200);
    // A no-referrer policy makes browsers send Origin: null on a form POST.
    expect(page.headers.get('referrer-policy')).toBe('same-origin');
    expect(await page.text()).toMatch(/10 test PDEX.*10 tUSDT/s);
    expect(s.prepare).not.toHaveBeenCalled();
  });
  it('checks origin, checksum and prefix before reserving or signing', async () => {
    const s = setup();
    expect((await s.post(account(1), undefined, 'https://example.org')).status).toBe(403);
    for (const invalid of ['0x123', account(1, 42), account(1).slice(0,-1)+'0']) expect((await s.post(invalid)).status).toBe(400);
    expect(s.prepare).not.toHaveBeenCalled();
  });
  it('posts once, redirects to a reloadable receipt and deduplicates across restarts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'faucet-restart-'));
    const file = join(dir, 'claims.sqlite');
    let db = new DatabaseSync(file);
    try {
      const first = setup(db);
      const response = await first.post(account(1));
      expect(response.status).toBe(303);
      const location = response.headers.get('location')!;
      db.close();

      db = new DatabaseSync(file);
      const restored = setup(db);
      expect(await (await restored.get(location)).text()).toContain(hash);
      expect((await restored.post(account(1), '192.0.2.2')).headers.get('location')).toBe(location);
      expect(restored.prepare).not.toHaveBeenCalled();
      restored.nextDay();
      expect((await restored.post(account(1))).headers.get('location')).not.toBe(location);
    } finally {
      db.close();
      rmSync(dir, {recursive: true, force: true});
    }
  });
  it('serializes the signer and allows a retry only when preparation failed before broadcast', async () => {
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    const prepare = vi.fn(async () => { await wait; throw Error('offline'); });
    const s = setup(undefined, prepare);
    const first = s.post(account(1));
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledTimes(1));
    expect((await s.post(account(2))).status).toBe(503);
    release(); expect((await first).status).toBe(503);
    await s.post(account(1)); expect(prepare).toHaveBeenCalledTimes(2);
  });
  it('retains the signed hash if submission may have reached the node', async () => {
    const send = vi.fn(async () => { throw Error('socket closed'); });
    const s = setup(undefined, async () => ({ hash, send }));
    const r = await s.post(account(1)); const location = r.headers.get('location')!;
    const page = await (await s.get(location)).text(); expect(page).toContain(hash); expect(page).toMatch(/unconfirmed/i);
    await s.post(account(1)); expect(send).toHaveBeenCalledTimes(1);
  });
  it('limits each IP to three grants and all users to 100 in a rolling day', async () => {
    const s = setup();
    for (let i = 1; i <= 3; i++) expect((await s.post(account(i))).status).toBe(303);
    expect((await s.post(account(4))).status).toBe(429);
    for (let i = 4; i <= 100; i++) expect((await s.post(account(i),'192.0.2.'+i)).status).toBe(303);
    expect((await s.post(account(101),'192.0.2.101')).status).toBe(429);
  });
  it('requires the testnet genesis and builds one atomic batch with the native and pool asset amounts', () => {
    const native = vi.fn(() => 'native'), asset = vi.fn(() => 'asset'), batch = vi.fn(() => 'batch');
    const api = { genesisHash: {toHex: () => TESTNET.genesisHash}, tx: {balances:{transferKeepAlive:native}, assets:{transferKeepAlive:asset}, utility:{batchAll:batch}} };
    expect(grantCall(api as never, account(7))).toBe('batch');
    expect(native).toHaveBeenCalledWith(account(7), 10_000_000_000_000n);
    expect(asset).toHaveBeenCalledWith('777001',account(7),10_000_000n);
    expect(batch).toHaveBeenCalledWith(['native','asset']);
    api.genesisHash.toHex = () => '0xwrong';
    expect(() => grantCall(api as never, account(7))).toThrow(/testnet/i);
    expect(batch).toHaveBeenCalledTimes(1);
  });
});


it('serves the public form through the tunnel and rejects oversized or untrusted requests before signing', async () => {
  const s = setup();
  const server = createServer(createListener(createFaucet(s.db,s.prepare)));
  server.listen(0, '127.0.0.1');
  await once(server,'listening');
  const url = 'http://127.0.0.1:'+ (server.address() as AddressInfo).port;
  const httpRequest = async (path: string, method = 'GET', body = '', extra = {}) => {
    // The HTTP client must send the original Host just as cloudflared does.
    return new Promise<number>((resolve,reject) => {
      const req = request(url+path,{method,headers:{host:new URL(host).host,origin:host,'content-type':'application/x-www-form-urlencoded',...extra}}, res => {res.resume();resolve(res.statusCode!);});
      req.on('error',reject); req.end(body);
    });
  };
  try {
    expect(await httpRequest('/')).toBe(200);
    expect(await httpRequest('/','GET','',{host:'swap.polkadex.ee'})).toBe(404);
    expect(await httpRequest('/claim','POST','address='+account(1))).toBe(403);
    expect(await httpRequest('/claim','POST','a'.repeat(1100),{'cf-connecting-ip':'192.0.2.2'})).toBe(413);
    expect(s.prepare).not.toHaveBeenCalled();
    expect(await httpRequest('/claim','POST','address='+account(1),{'cf-connecting-ip':'192.0.2.2'})).toBe(303);
  } finally { await new Promise<void>(resolve=>server.close(()=>resolve())); }
});


describe('faucet funding account', () => {
  function funding() {
    const amount = (n: bigint) => ({toBigInt: () => n});
    const submit = vi.fn(async () => ({toHex: () => hash}));
    const signAsync = vi.fn();
    const tx = {signAsync, paymentInfo: async () => ({partialFee: amount(100n)}), hash: {toHex: () => hash}, toHex: () => '0xsigned'};
    const api = {
      genesisHash: {toHex: () => TESTNET.genesisHash},
      query: {
        system: {account: async () => ({data: {free: 11_000_000_000_100n, reserved: 0n, frozen: 0n}})},
        assets: {account: async () => ({unwrap: () => ({balance: 10_000_001n, status: 'Liquid'})})},
      },
      tx: {utility:{batchAll: () => tx}, balances:{transferKeepAlive: vi.fn()}, assets:{transferKeepAlive: vi.fn()}},
      rpc: {author:{submitExtrinsic: submit}},
    };
    const chain = {api: () => api, state: () => 'connected', capabilities: () => ({signing:{ok:true}})};
    const prepare = () => prepareGrant(chain as never, {address: account(3)} as never, account(4));
    return {api, chain, prepare, submit, signAsync};
  }
  it('reserves network fees, the native deposit and the asset minimum before signing', async () => {
    const f = funding();
    f.api.query.system.account = async () => ({data: {free: 11_000_000_000_099n, reserved: 0n, frozen: 0n}});
    await expect(f.prepare()).rejects.toThrow();
    const g = funding();
    g.api.query.assets.account = async () => ({unwrap: () => ({balance:10_000_000n, status:'Liquid'})});
    await expect(g.prepare()).rejects.toThrow();
    expect(f.signAsync).not.toHaveBeenCalled(); expect(g.signAsync).not.toHaveBeenCalled();
  });
  it('signs before returning the hash, then submits only if the same testnet session is healthy', async () => {
    const f = funding(); const grant = await f.prepare();
    expect(f.signAsync).toHaveBeenCalledTimes(1); expect(grant.hash).toBe(hash);
    expect(f.submit).not.toHaveBeenCalled();
    f.chain.state = () => 'offline';
    await expect(grant.send()).rejects.toThrow(); expect(f.submit).not.toHaveBeenCalled();
    const g = funding(); await (await g.prepare()).send();
    expect(g.submit).toHaveBeenCalledWith('0xsigned');
  });
});
