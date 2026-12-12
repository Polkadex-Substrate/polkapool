// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TESTNET } from '../../src/config/networks.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { EvmBridge } from '../../src/bridge/evm.ts';
import { word, call, addressWord } from '../../src/bridge/abi.ts';
import { MoveProgress } from '../../src/features/bridge/MoveRecords.tsx';
import { TxTracker } from '../../src/features/swap/TxTracker.tsx';
import { PoolTxTracker } from '../../src/features/pool/PoolTxTracker.tsx';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { flush } from '../helpers/fakeSession.ts';
import { ALICE, BOB, ETH, hash, moveSetup } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const unit = 10n ** BigInt(TESTNET.assets.PDEX.decimals);
const money = (value: bigint) => ({
  native: { free: value * unit, reserved: 0n, frozen: 2n * unit },
  usdt: { balance: 15_500_000n, status: 'Liquid' as const },
});
const panel = () => screen.getByRole('region', { name: 'Balances' });
const text = (node: Element) => node.textContent!.replaceAll('\u00a0', ' ');
const open = () => fireEvent.click(document.querySelector('.chip-button')!);
async function app() {
  const m = mountApp(); await settle(m);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); });
  m.f.setBalances(money(9n));
  m.f.setHeld(20n);
  return m;
}

test('opening the connected header reads spendable PDEX, minimum, tUSDT, shares and current worth', async () => {
  const m = await app();
  expect(screen.queryByRole('region', { name: 'Balances' })).toBeNull();
  open();
  expect(panel().textContent).toContain('Reading your balances.');
  await act(flush);
  expect(text(panel())).toContain('7 PDEX');
  expect(text(panel())).toContain('1 PDEX');
  expect(text(panel())).toContain('15.5 tUSDT');
  expect(text(panel())).toContain('Your pool shares20');
  expect(text(panel())).toContain('Worth now');
  const calls = m.f.counts.poolState;
  await act(async () => { m.f.setBalances(money(11n)); m.f.emitHead(11); await flush(); });
  expect(text(panel())).toContain('9 PDEX');
  expect(m.f.counts.poolState).toBeGreaterThan(calls);
  open(); expect(screen.queryByRole('region', { name: 'Balances' })).toBeNull();
});

test('failed refresh keeps dated last good numbers, a new opening never invents a zero', async () => {
  const m = await app(); open(); await act(flush);
  const fail = vi.spyOn(m.services().session!, 'balances').mockRejectedValue(new Error('unavailable'));
  await act(async () => { m.f.emitHead(11); await flush(); });
  expect(text(panel())).toContain('7 PDEX');
  expect(text(panel())).toContain('Last read');
  expect(panel().querySelector('time')!.dateTime).toBe(new Date(1000).toISOString());
  open(); open(); await act(flush);
  expect(text(panel())).toContain('Could not read');
  expect(text(panel())).not.toMatch(/0 PDEX|0 tUSDT|Last read/);
  fail.mockRestore();
});

test('ignore a late older read and a reply after the panel closes', async () => {
  const m = await app();
  let finish!: (v: ReturnType<typeof money>) => void;
  vi.spyOn(m.services().session!, 'balances').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  open();
  await act(async () => { m.f.emitHead(12); await flush(); });
  await act(async () => { finish(money(77n)); await flush(); });
  expect(text(panel())).toContain('7 PDEX');
  expect(text(panel())).not.toContain('75 PDEX');
  const release = m.f.holdPool();
  act(() => m.f.emitHead(13)); open();
  await act(async () => { release(); await flush(); });
  expect(screen.queryByRole('region', { name: 'Balances' })).toBeNull();
});

test('Sepolia uses the configured chain, two pinned contracts and owner without any signer requests', async () => {
  const rpc = vi.fn(async (method: string, params: unknown[]) => {
    if (method === 'eth_chainId') return '0xaa36a7';
    if (method === 'eth_getBalance') return '0x123';
    const request = params[0] as { to: string; data: string };
    expect(request.data).toBe(call('balanceOf(address)', addressWord(ETH)));
    return '0x' + word(request.to === SEPOLIA.tokens.PDEX ? 2n : 3n);
  });
  const evm = new EvmBridge(SEPOLIA, rpc);
  expect(await evm.walletBalances(ETH)).toEqual({ pdex: 2n, usdt: 3n, gas: 0x123n });
  const addresses = rpc.mock.calls.filter(([method]) => method === 'eth_call').map(([, args]) => (args[0] as { to: string }).to);
  expect(addresses.sort()).toEqual([SEPOLIA.tokens.PDEX, SEPOLIA.tokens.USDT].sort());
  expect(rpc).toHaveBeenCalledWith('eth_getBalance', [ETH, 'latest']);
  expect(rpc).toHaveBeenCalledTimes(4);
  rpc.mockResolvedValueOnce('0x1');
  await expect(evm.walletBalances(ETH)).rejects.toThrow('move.wrongNetwork');
  const invalid = new EvmBridge(SEPOLIA, async method => method === 'eth_chainId' ? '0xaa36a7' : method === 'eth_call' ? '0x' + word(0n) : null);
  await expect(invalid.walletBalances(ETH)).rejects.toThrow();
});

test('a connected Ethereum account on Move gets token and gas links with Sepolia precision', async () => {
  const m = await app();
  fireEvent.click(screen.getByRole('button', { name: 'Across networks' }));
  await screen.findByRole('button', { name: 'Connect Ethereum wallet' });
  const read = vi.spyOn(EvmBridge.prototype, 'walletBalances').mockResolvedValue({ pdex: 3n * 10n ** 18n, usdt: 1_250_000n, gas: 5n * 10n ** 17n });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Connect Ethereum wallet' })); await flush(); });
  open(); await act(flush);
  expect(read).toHaveBeenCalledWith(ETH);
  expect(text(panel())).toContain('3 PDEX'); expect(text(panel())).toContain('1.25 tUSDT'); expect(text(panel())).toContain('0.5 ETH');
  const links = within(panel()).getAllByRole('link').map(l => l.getAttribute('href'));
  expect(links).toEqual(expect.arrayContaining([SEPOLIA.explorerUrl + '/address/' + ETH, ...Object.values(SEPOLIA.tokens).map(a => SEPOLIA.explorerUrl + '/token/' + a + '?a=' + ETH)]));
  await act(async () => { m.services().move!.disconnectEvm(); await flush(); });
  expect(within(panel()).queryAllByRole('link')).toHaveLength(0);
});

test.each(['swap','add','remove'])('%s reads fresh balances only after finalization and for the same account', async kind => {
  const f = moveSetup();
  const read = vi.spyOn(f.deps.session, 'balances').mockResolvedValue(money(13n));
  const svc = { net: TESTNET, session: f.deps.session, factories: { now: () => 1000 } } as unknown as AppServicesValue;
  const view = (name: string, account = ALICE) => {
    const snap = { account, preflight: { max: null }, remove: { maxShares: null }, form: {}, tx: {
      state: { name }, from: 'PDEX', to: 'USDT', plan: { kind }, record: { account: ALICE, id: 'a', supportCode: 'A', legs: [{}], amounts: {} },
    } } as never;
    return kind === 'swap' ? <TxTracker svc={svc} snap={snap} onAgain={() => {}} /> : <PoolTxTracker svc={svc} snap={snap} onAgain={() => {}} />;
  };
  const result = render(view('inBlock')); expect(read).not.toHaveBeenCalled();
  result.rerender(view('finalized')); await act(flush);
  const line = screen.getByText(/Now in your wallet/);
  expect(text(line)).toContain('13 PDEX'); expect(text(line)).toContain('15.5 tUSDT');
  expect(line.closest('[aria-live="polite"]')).toBeTruthy();
  expect(read).toHaveBeenCalledExactlyOnceWith(ALICE);
  result.rerender(view('finalized', BOB));
  expect(screen.queryByText(/Now in your wallet/)).toBeNull();
  f.c.stop();
});

test.each(['in','out'] as const)('a delivered %s move reads the destination once, never while waiting', async direction => {
  const f = moveSetup(); await f.c.connect(f.provider);
  const read = vi.spyOn(f.deps.session, 'balances').mockResolvedValue(money(12n));
  const eth = vi.spyOn(f.evm,'walletBalances').mockResolvedValue({ pdex: 6n * 10n ** 18n, usdt: 8_000_000n, gas: 1n });
  const svc = { net: TESTNET, session: f.deps.session, hash, factories: { now: () => 1000 } } as unknown as AppServicesValue;
  const snapshot = f.c.getSnapshot();
  const r = savedMove({ form: { ...savedMove().form, direction }, recipient: direction === 'out' ? ETH : ALICE });
  const spy = vi.spyOn(f.c,'getSnapshot').mockReturnValue({ ...snapshot, record:r });
  const row = () => <MemoryRouter><MoveProgress svc={svc} c={f.c} /></MemoryRouter>;
  const v = render(row()); expect(read).not.toHaveBeenCalled(); expect(eth).not.toHaveBeenCalled();
  spy.mockReturnValue({ ...snapshot, record:{...r,state:'delivered'} }); v.rerender(row()); await act(flush);
  const line = screen.getByText(/Now in your wallet/);
  expect(text(line)).toContain(direction === 'out' ? '6 PDEX, 8 tUSDT' : '12 PDEX, 15.5 tUSDT');
  expect(line.closest('[aria-live="polite"]')).toBeTruthy();
  expect([read.mock.calls.length,eth.mock.calls.length]).toEqual(direction==='out'?[0,1]:[1,0]);
  spy.mockRestore(); f.c.stop();
});
