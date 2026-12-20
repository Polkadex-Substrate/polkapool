// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TESTNET, MAINNET, type AssetKey } from '../../src/config/networks.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { MoveProgress } from '../../src/features/bridge/MoveRecords.tsx';
import { HelpPage } from '../../src/features/help/HelpPage.tsx';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import type { MoveRecord } from '../../src/features/bridge/controller.ts';
import { hash, moveSetup } from '../helpers/moveSetup.ts';
import { sepoliaToken, usdtGateway } from '../helpers/sepoliaTokens.ts';
import { savedMove } from '../helpers/savedMove.ts';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const button = () => screen.queryByRole('button', { name: 'Add to wallet' }) as HTMLButtonElement | null;
const record = (asset: AssetKey = 'USDT') => {
  const r = savedMove({ state: 'delivered' });
  return { ...r, form: { ...r.form, asset }, route: { ...r.route, asset, contract: SEPOLIA.tokens[asset], evmDecimals: 3 } };
};
function show(f: ReturnType<typeof moveSetup>, r: MoveRecord, unchecked = false, offline = false) {
  const svc = { net: f.net, hash, factories: { now: () => 1000 } } as unknown as AppServicesValue;
  return render(<MemoryRouter><MoveProgress svc={svc} c={offline ? null : f.c} record={r} unchecked={unchecked} /></MemoryRouter>);
}
async function connected() {
  const f = moveSetup();
  await f.c.connect(f.provider);
  f.provider.request.mockClear();
  return f;
}

test.each([['USDT', 'tUSDT', 6], ['PDEX', 'PDEX', 18]] as const)('delivered %s offers only the configured Sepolia contract and wallet options', async (asset, symbol, decimals) => {
  const f = await connected(), address = sepoliaToken[asset];
  show(f, record(asset));
  const copy = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText: copy } });
  const label = screen.getByText(address);
  expect(label.closest('dd')!.querySelector('a')!.href).toBe(SEPOLIA.explorerUrl + '/address/' + address);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy address ' + address })));
  expect(copy).toHaveBeenCalledWith(address);
  expect(f.provider.request).not.toHaveBeenCalled();
  label.textContent = 'untrusted text';
  await act(async () => fireEvent.click(button()!));
  expect(f.provider.request.mock.calls).toEqual([
    [{ method: 'eth_chainId' }],
    [{ method: 'wallet_watchAsset', params: { type: 'ERC20', options: { address, symbol, decimals } } }],
  ]);
  f.c.stop();
});

test('watch tUSDT at the ERC-20 address while the transfer still uses the pinned gateway', async () => {
  const f = await connected();
  expect(record().route.contract).toBe(usdtGateway);
  await f.c.watchSepoliaToken('USDT');
  expect(f.provider.request).toHaveBeenLastCalledWith({
    method: 'wallet_watchAsset',
    params: { type: 'ERC20', options: { address: sepoliaToken.USDT, symbol: 'tUSDT', decimals: 6 } },
  });
  f.c.stop();
});

test.each(['decline', 'unsupported', 'denied'] as const)('a wallet %s leaves the move, button and manual import intact', async kind => {
  const f = await connected(); show(f, record());
  const before = f.c.getSnapshot();
  f.provider.request.mockResolvedValueOnce('0xaa36a7');
  if (kind === 'decline') f.provider.request.mockResolvedValueOnce(false);
  else f.provider.request.mockRejectedValueOnce({ code: kind === 'denied' ? 4001 : 4200 });
  await act(async () => fireEvent.click(button()!));
  expect(f.provider.request).toHaveBeenCalledTimes(2);
  expect(f.c.getSnapshot()).toBe(before);
  expect(screen.getByText(sepoliaToken.USDT)).toBeTruthy();
  expect(button()!.disabled).toBe(false);
  f.c.stop();
});

test('manual import stays available while disconnected or on the wrong chain', async () => {
  const f = moveSetup();
  const view = show(f, record());
  const instructions = 'In Swap, choose Other Networks. Connect your Ethereum wallet on Sepolia. Or copy the contract address to add the token by hand.';
  expect(screen.getByText(instructions)).toBeTruthy();
  expect(button()!.disabled).toBe(true);
  await act(async () => f.c.connect(f.provider));
  expect(button()!.disabled).toBe(false);
  expect(screen.queryByText(instructions)).toBeNull();
  act(() => { (f.events.get('chainChanged')! as (v: string) => void)('0x1'); });
  expect(button()!.disabled).toBe(true);
  expect(screen.getByText(instructions)).toBeTruthy();
  expect(screen.getByText(sepoliaToken.USDT)).toBeTruthy();
  view.unmount(); show(f, record(), false, true);
  expect(button()!.disabled).toBe(true);
  expect(screen.getByText(instructions)).toBeTruthy();
  expect(screen.getByText(sepoliaToken.USDT)).toBeTruthy();
  f.c.stop();
});

test('no watch after a silent chain change, disconnect during a read, or duplicate click', async () => {
  const f = await connected(); show(f, record());
  f.provider.request.mockResolvedValueOnce('0x1');
  await act(async () => fireEvent.click(button()!));
  let done!: (v: string) => void;
  f.provider.request.mockImplementationOnce(() => new Promise<string>(resolve => { done = resolve; }));
  fireEvent.click(button()!); fireEvent.click(button()!);
  expect(button()!.disabled).toBe(true);
  await act(async () => { f.c.disconnectEvm(); done('0xaa36a7'); });
  expect(f.provider.request.mock.calls.map(([a]) => a.method)).toEqual(['eth_chainId', 'eth_chainId']);
  expect(screen.getByText(sepoliaToken.USDT)).toBeTruthy();
  f.c.stop();
});

test('an incoming, unfinished, unchecked, foreign, approval or other-network record cannot offer import', () => {
  const f = moveSetup(), r = record();
  for (const patch of [{ form: { ...r.form, direction: 'in' as const } }, { state: 'delivery' as const }, { state: 'failed' as const },
    { approval: true }, { route: { ...r.route, contract: SEPOLIA.tokens.PDEX } }, { network: 'elsewhere' }]) {
    const v = show(f, { ...r, ...patch }); expect(button()).toBeNull(); v.unmount();
  }
  const unchecked = show(f, r, true);
  expect(button()).toBeNull();
  unchecked.unmount(); const other = moveSetup({ bridge: { chainId: 1 } });
  show(other, r); expect(button()).toBeNull(); other.c.stop(); f.c.stop();
});

test('Help explains manual import only where the Sepolia action exists', () => {
  const q = 'I moved tokens to Ethereum but my wallet does not show them';
  const view = render(<HelpPage net={TESTNET} />);
  const answer = screen.getByText(q).closest('details')!.textContent;
  expect(answer).toContain('Received');
  expect(answer).toContain('Sepolia');
  expect(answer).toContain('Add to wallet');
  expect(answer).toContain('contract address');
  view.rerender(<HelpPage net={MAINNET} />);
  expect(screen.queryByText(q)).toBeNull();
});

test('a stale action cannot request a watch without a provider or after stop', async () => {
  const f = moveSetup();
  await f.c.watchSepoliaToken('PDEX');
  await f.c.connect(f.provider);
  f.provider.request.mockClear();
  f.c.stop();
  await f.c.watchSepoliaToken('USDT');
  expect(f.provider.request).not.toHaveBeenCalled();
});

test('a different configured contract cannot enable the Sepolia action', async () => {
  const tokens = { ...SEPOLIA.tokens, USDT: SEPOLIA.tokens.PDEX };
  const f = moveSetup({ bridge: { tokens } });
  show(f, { ...record(), route: { ...record().route, contract: tokens.USDT } });
  expect(button()).toBeNull();
  await f.c.connect(f.provider);
  f.provider.request.mockClear();
  await f.c.watchSepoliaToken('USDT');
  expect(f.provider.request).not.toHaveBeenCalled();
  f.c.stop();
});

test('active move updates from pending to delivered, and disappears when the account changes', async () => {
  const f = await connected();
  const svc = { net: f.net, hash, factories: { now: () => 1000 } } as unknown as AppServicesValue;
  const snapshot = f.c.getSnapshot();
  const spy = vi.spyOn(f.c, 'getSnapshot').mockReturnValue({ ...snapshot, record: savedMove() });
  const content = () => <MemoryRouter><MoveProgress svc={svc} c={f.c} /></MemoryRouter>;
  const view = render(content());
  expect(button()).toBeNull();
  spy.mockReturnValue({ ...snapshot, record: record() }); view.rerender(content());
  expect(button()!.disabled).toBe(false);
  spy.mockReturnValue({ ...snapshot, account: null, record: null }); view.rerender(content());
  expect(button()).toBeNull(); spy.mockRestore(); f.c.stop();
});
