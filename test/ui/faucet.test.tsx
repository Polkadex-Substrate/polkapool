// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { pageLoaders } from '../../src/ui/pageLoaders.ts';
import { TESTNET } from '../../src/config/networks.ts';

const address='eskp2V5rTkRXGpBBV35ue1Dzbtu8QG2riA3FsfycBLfbwxd89';
const hash='0x'+'ab'.repeat(32);
const mount = async () => {
  const {default: Page} = await pageLoaders.faucet();
  return render(<Page net={TESTNET} build={{version:'1',commit:'abc',network:TESTNET.id}} />);
};
const stats = { assetId:777001, pdex:10, tusdt:100, perAddress:1, perIp:20, total:200 };
function mockApi(send: (url: string, options: RequestInit) => Promise<Response>, status: () => Promise<Response> = async () => Response.json(stats)) {
  vi.stubGlobal('fetch', (url: string, options?: RequestInit) => options?.method === 'POST' ? send(url,options) : status());
}
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
test('validates the destination, claims both tokens once and displays the receipt', async () => {
  let finish!: (response: Response)=>void;
  const send=vi.fn(()=>new Promise<Response>(resolve=>{finish=resolve;})); mockApi(send);
  await mount();
  const input=screen.getByLabelText('Public Polkadex address');
  const button=screen.getByRole('button',{name:'Request test tokens'});
  const form=button.closest('form')!;
  fireEvent.change(input,{target:{value:'incorrect'}}); fireEvent.submit(form);
  expect(screen.getByRole('alert').textContent).toMatch(/valid Polkadex/); expect(send).not.toHaveBeenCalled();
  fireEvent.change(input,{target:{value:' '+address+' '}});
  fireEvent.submit(form); fireEvent.submit(form);
  expect(send).toHaveBeenCalledTimes(1); expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(send).toHaveBeenCalledWith('/api/faucet',expect.objectContaining({method:'POST',headers:{'X-Faucet-Address':address}}));
  finish(Response.json({hash})); await screen.findByText(hash);
  expect(screen.getByRole('status').textContent).toContain(address);
  fireEvent.change(input,{target:{value:'other'}}); expect(screen.queryByText(hash)).toBeNull();
});
test.each([
  [() => new Response(null,{status:429,headers:{'Retry-After':'60'}}), /60 seconds/],
  [() => new Response(null,{status:429}), /limit/],
  [() => new Response(null,{status:503}), /unavailable/],
  [() => new Response(null,{status:502}), /check your wallet/i],
  [() => Response.json({hash:'wrong'}), /check your wallet/i],
  [() => {throw Error('network');}, /check your wallet/i],
])('shows the outcome honestly', async (response,message) => {
  mockApi(vi.fn(async()=>response())); await mount();
  fireEvent.change(screen.getByLabelText('Public Polkadex address'),{target:{value:address}});
  fireEvent.click(screen.getByRole('button',{name:'Request test tokens'}));
  await waitFor(()=>expect(screen.getByRole('alert').textContent).toMatch(message));
});

test('shows live amounts and quotas before a claim, and stays usable when status is offline', async () => {
  mockApi(vi.fn()); await mount();
  expect(await screen.findByText(/10 test PDEX and 100 tUSDT/)).toBeTruthy();
  expect(screen.getByText(/1 per address, 20 per IP address, and 200 in total/)).toBeTruthy();
  cleanup();
  mockApi(vi.fn(), async()=>new Response(null,{status:503})); await mount();
  expect(await screen.findByText(/current amounts and limits are unavailable/)).toBeTruthy();
});
test('leaving the form during a status read ignores its late result', async () => {
  let finish!: (r: Response)=>void;
  mockApi(vi.fn(), ()=>new Promise(resolve=>{finish=resolve;}));
  const page=await mount(); page.unmount(); await act(async()=>finish(Response.json(stats)));
  expect(screen.queryByText(/10 test PDEX/)).toBeNull();
});
test.each([400,200])('shows invalid address feedback or an accepted receipt without a hash',async status=>{
  mockApi(vi.fn(async()=>Response.json({hash:null},{status}))); await mount();
  fireEvent.change(screen.getByLabelText('Public Polkadex address'),{target:{value:address}});
  fireEvent.click(screen.getByRole('button',{name:'Request test tokens'}));
  if(status===400) expect(await screen.findByRole('alert')).toHaveProperty('textContent',expect.stringMatching(/valid Polkadex/));
  else expect(await screen.findByRole('status')).toHaveProperty('textContent',expect.stringContaining(address));
});

test('a different faucet asset disables the pool claim form', async () => {
  mockApi(vi.fn(),async()=>Response.json({...stats,assetId:6})); await mount();
  expect(await screen.findByText(/different token/)).toBeTruthy();
  expect(screen.getByRole('button',{name:'Request test tokens'})).toHaveProperty('disabled',true);
});
