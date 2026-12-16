// @vitest-environment happy-dom
// The faucet page calls the testnet faucet host directly (DECISIONS 278,
// issue 158): {base}/status for the amounts and limits, {base}/drip with the
// address. Only fetch is faked.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { pageLoaders } from '../../src/ui/pageLoaders.ts';
import { TESTNET, type PolkadexNetworkConfig } from '../../src/config/networks.ts';

const address='eskp2V5rTkRXGpBBV35ue1Dzbtu8QG2riA3FsfycBLfbwxd89';
const hash='0x'+'ab'.repeat(32);
const base='https://faucet-testnet.polkadex.ee/faucet/v1';
const mount = async (net: PolkadexNetworkConfig = TESTNET) => {
  const {default: Page} = await pageLoaders.faucet();
  return render(<Page net={net} build={{version:'1',commit:'abc',network:TESTNET.id}} />);
};
const live = { faucet:'esx', pdex:2000.0, tusdt:2000.0, tusdt_asset:777001, drip:{pdex:10,tusdt:100},
  limits:{per_address_24h:1,per_ip_24h:20,per_day:200}, drips_last_24h:0, low:false };
const calls: Array<[string, RequestInit | undefined]> = [];
function mockApi(send: (url: string, options: RequestInit) => Promise<Response>, status: () => Promise<Response> = async () => Response.json(live)) {
  calls.length = 0;
  vi.stubGlobal('fetch', (url: string, options?: RequestInit) => { calls.push([url, options]); return options?.method === 'POST' ? send(url,options) : status(); });
}
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
test('validates the destination, claims both tokens once from the faucet host and displays the receipt', async () => {
  let finish!: (response: Response)=>void;
  const send=vi.fn((_url: string, _options: RequestInit)=>new Promise<Response>(resolve=>{finish=resolve;})); mockApi(send);
  await mount();
  expect(screen.getByText('Request test PDEX and tUSDT together for your Polkadex test wallet. PDEX also pays swap fees.')).toBeTruthy();
  const input=screen.getByLabelText('Public Polkadex address');
  const button=screen.getByRole('button',{name:'Request test tokens'});
  const form=button.closest('form')!;
  fireEvent.change(input,{target:{value:'incorrect'}}); fireEvent.submit(form);
  expect(screen.getByRole('alert').textContent).toMatch(/valid Polkadex/); expect(send).not.toHaveBeenCalled();
  fireEvent.change(input,{target:{value:' '+address+' '}});
  fireEvent.submit(form); fireEvent.submit(form);
  expect(send).toHaveBeenCalledTimes(1); expect((button as HTMLButtonElement).disabled).toBe(true);
  const [url, options] = send.mock.calls[0]!;
  expect(url).toBe(base+'/drip');
  expect(options).toMatchObject({method:'POST',mode:'cors',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json'}});
  expect(JSON.parse(String(options.body))).toEqual({address});
  expect(calls.map(c=>c[0])).toEqual([base+'/status', base+'/drip']);
  expect(calls.some(([u])=>u.includes('/api/faucet'))).toBe(false);
  finish(Response.json({ok:true,tx_hash:hash})); await screen.findByText(hash);
  expect(screen.getByRole('status').textContent).toContain(address);
  fireEvent.change(input,{target:{value:'other'}}); expect(screen.queryByText(hash)).toBeNull();
});
test.each([
  [() => new Response(null,{status:429,headers:{'Retry-After':'60'}}), /60 seconds/],
  [() => new Response(null,{status:429}), /limit/],
  [() => new Response(null,{status:503}), /check your wallet/i],
  [() => new Response(null,{status:502}), /check your wallet/i],
  [() => new Response(null,{status:403}), /check your wallet/i],
  [() => Response.json({tx_hash:'wrong'}), /check your wallet/i],
  [() => Response.json({ok:false,error:'empty'}), /check your wallet/i],
  [() => {throw new TypeError('Failed to fetch');}, /check your wallet/i],
])('shows the outcome honestly', async (response,message) => {
  mockApi(vi.fn(async()=>response())); await mount();
  fireEvent.change(screen.getByLabelText('Public Polkadex address'),{target:{value:address}});
  fireEvent.click(screen.getByRole('button',{name:'Request test tokens'}));
  await waitFor(()=>expect(screen.getByRole('alert').textContent).toMatch(message));
});

test('shows live amounts and quotas from the faucet host before a claim, and stays usable when status is offline', async () => {
  mockApi(vi.fn()); await mount();
  expect(await screen.findByText(/10 test PDEX and 100 tUSDT/)).toBeTruthy();
  expect(screen.getByText(/1 per address, 20 per IP address, and 200 in total/)).toBeTruthy();
  expect(calls).toHaveLength(1);
  expect(calls[0]![0]).toBe(base+'/status');
  expect(calls[0]![1]).toMatchObject({method:'GET',mode:'cors',credentials:'omit',cache:'no-store'});
  cleanup();
  mockApi(vi.fn(), async()=>new Response(null,{status:503})); await mount();
  expect((await screen.findByText(/current amounts and limits are unavailable/)).classList.contains('text-warning')).toBe(true);
  expect(screen.getByRole('button',{name:'Request test tokens'})).toHaveProperty('disabled',false);
  cleanup();
  mockApi(vi.fn(), async()=>Response.json({...live,drip:{pdex:10}})); await mount();
  expect((await screen.findByText(/current amounts and limits are unavailable/)).classList.contains('text-warning')).toBe(true);
});
test('leaving the form during a status read ignores its late result', async () => {
  let finish!: (r: Response)=>void;
  mockApi(vi.fn(), ()=>new Promise(resolve=>{finish=resolve;}));
  const page=await mount(); page.unmount(); await act(async()=>finish(Response.json(live)));
  expect(screen.queryByText(/10 test PDEX/)).toBeNull();
});
test.each([400,200])('shows invalid address feedback or an accepted receipt without a hash',async status=>{
  mockApi(vi.fn(async()=>Response.json(status===200?{ok:true}:{error:'bad address'},{status}))); await mount();
  fireEvent.change(screen.getByLabelText('Public Polkadex address'),{target:{value:address}});
  fireEvent.click(screen.getByRole('button',{name:'Request test tokens'}));
  if(status===400) expect(await screen.findByRole('alert')).toHaveProperty('textContent',expect.stringMatching(/valid Polkadex/));
  else {
    expect(await screen.findByRole('status')).toHaveProperty('textContent',expect.stringContaining(address));
    expect(screen.queryByText('Transaction reference')).toBeNull();
  }
});

test('a different faucet asset disables the pool claim form', async () => {
  mockApi(vi.fn(),async()=>Response.json({...live,tusdt_asset:6})); await mount();
  expect(await screen.findByText(/different token/)).toBeTruthy();
  expect(screen.getByRole('button',{name:'Request test tokens'})).toHaveProperty('disabled',true);
});

test('a network with no faucet base calls nothing and says the faucet is unavailable', async () => {
  const send=vi.fn(); mockApi(send);
  await mount({...TESTNET, faucetUrl: null, assets: {...TESTNET.assets, USDT: null}});
  expect(screen.queryByText(/Request test PDEX and USDT together/)).toBeTruthy();
  expect(screen.getByText(/faucet is unavailable/).classList.contains('text-danger')).toBe(true);
  const button=screen.getByRole('button',{name:'Request test tokens'});
  expect(button).toHaveProperty('disabled',true);
  fireEvent.change(screen.getByLabelText('Public Polkadex address'),{target:{value:address}});
  fireEvent.submit(button.closest('form')!);
  await act(async()=>{});
  expect(calls).toEqual([]); expect(send).not.toHaveBeenCalled();
});
