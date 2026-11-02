// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { appRoutes } from '../../src/App.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { EvmBridge } from '../../src/bridge/evm.ts';
import type { BridgeChain, Route } from '../../src/bridge/polkadex.ts';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { fakeSession, flush, manualTimers, memoryStorage, TX_HASH, P } from '../helpers/fakeSession.ts';

const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const ALICE = encodeSs58(new Uint8Array(32).fill(7), hash), ETH = `0x${'11'.repeat(20)}`, CONTRACT = `0x${'22'.repeat(20)}`, COMMITMENT = `0x${'33'.repeat(32)}`;
const route: Route = { asset: 'USDT', assetId: '777001', contract: CONTRACT, localDecimals: 6, evmDecimals: 6, tokenFee: 100000n, collector: 'collector', spec: 394 };
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function mount() {
  const f = fakeSession(), timers = manualTimers(), storage = memoryStorage();
  const chain: BridgeChain = {
    route: vi.fn(async () => route), describe: () => '0x4800', fee: async () => 1000n, head: async () => 10,
    source: async () => ({ state: 'pending' }), delivered: vi.fn(async () => false),
    send: vi.fn(() => ({ cancelWatch() {}, done: Promise.resolve() })),
  };
  vi.spyOn(EvmBridge.prototype, 'checkRoute').mockResolvedValue(CONTRACT);
  vi.spyOn(EvmBridge.prototype, 'quote').mockResolvedValue({ token: CONTRACT, tokenFee: 100000n, value: 0n, allowance: 1000000000n, balance: 1000000000n,
    nativeBalance: 1000000000n, gasFee: 1000n, approvalGasFee: 0n, approval: null, send: { from: ETH, to: CONTRACT, value: '0x0', data: '0xaabb' } });
  const sent = vi.spyOn(EvmBridge.prototype, 'sent').mockResolvedValue(null);
  const send = vi.spyOn(EvmBridge.prototype, 'send').mockResolvedValue(TX_HASH);
  const win = {
    injectedWeb3: { 'polkadot-js': { enable: async () => ({ signer: {}, accounts: { get: async () => [{ address: ALICE, name: 'Alice' }] } }) } },
    ethereum: { request: async ({ method }: { method: string }) => method === 'eth_chainId' ? '0xaa36a7' : [ETH] },
  };
  const router = createMemoryRouter(appRoutes({ net: TESTNET, build: { version: 'test', commit: 'abc', network: 'polkadex-testnet' }, pathGateway: false, configOk: true,
    factories: { connect: async () => ({ ...f.session, bridge: chain }), loadHash: async () => hash, win, storage, ...timers, now: () => 1000, random: () => 0.5, randomId: () => 'abcd1234' } }), { initialEntries: ['/'] });
  render(<RouterProvider router={router} />);
  return { f, timers, storage, chain, router, sent, send };
}
async function ready(m: ReturnType<typeof mount>, user: ReturnType<typeof userEvent.setup>) {
  await act(async () => { await flush(); });
  await act(async () => { m.f.emitHead(10); await flush(); });
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  await user.click(screen.getByRole('button', { name: t('move.connectPolkadex') }));
  await user.click(screen.getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }));
  await act(async () => { await flush(); });
  await user.selectOptions(screen.getByLabelText(t('move.token')), 'USDT');
}
test('move in requires an explicit review, waits for destination delivery, then prefills a separately reviewed swap', async () => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  const dialog = await screen.findByRole('dialog', { name: t('move.reviewTitle') });
  expect(within(dialog).getByText('1.1 tUSDT')).toBeTruthy();
  expect(document.activeElement?.id).toBe('move-review-title');
  await user.click(within(dialog).getByRole('button', { name: t('move.confirm') }));
  await act(async () => { await flush(); }); expect(m.send).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: t('move.continueSwap') })).toBeNull();
  m.sent.mockResolvedValue(COMMITMENT);
  await user.click(screen.getByRole('button', { name: t('move.recheck') })); await act(async () => { await flush(); });
  expect(screen.getByText(t('move.state.delivery'))).toBeTruthy();
  expect(screen.queryByRole('button', { name: t('move.continueSwap') })).toBeNull();
  vi.mocked(m.chain.delivered).mockResolvedValue(true);
  await user.click(screen.getByRole('button', { name: t('move.recheck') })); await act(async () => { await flush(); });
  await user.click(screen.getByRole('button', { name: t('move.continueSwap') }));
  expect((screen.getByLabelText(/You pay/) as HTMLInputElement).value).toBe('1');
  expect(m.f.sent).toHaveLength(0);
  await act(async () => { await m.router.navigate('/activity'); });
  expect(screen.getByText(t('move.state.delivered'))).toBeTruthy();
  expect(screen.getByText(COMMITMENT)).toBeTruthy();
});
test('swap then move requires finalized actual proceeds; an unavailable route stops before the swap', async () => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  await user.selectOptions(screen.getByLabelText(t('move.direction')), 'out');
  await user.click(screen.getByRole('checkbox', { name: t('move.swapFirst', { asset: 'PDEX' }) }));
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'PDEX' })), '10');
  vi.mocked(m.chain.route).mockRejectedValueOnce(new Error('move.notRegistered'));
  await user.click(screen.getByRole('button', { name: t('move.startSwap') }));
  expect(await screen.findByText(t('move.notRegistered'))).toBeTruthy(); expect(m.f.sent).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: t('move.startSwap') }));
  await screen.findByText(t('move.swapThenMove'));
  await act(async () => { m.timers.runAll(); await flush(); });
  await user.click(screen.getByRole('button', { name: t('swap.review') }));
  const dialog = await screen.findByRole('dialog', { name: t('swap.reviewTitle') });
  await user.click(within(dialog).getByRole('button', { name: t('swap.confirm') }));
  await act(async () => { await flush(); }); expect(m.f.sent).toHaveLength(1);
  const h = m.f.sent[0]!.h, blockHash = `0x${'55'.repeat(32)}`;
  await act(async () => {
    h.emit({ type: 'pool', status: 'Ready' });
    h.onIncluded?.({ blockHash, finalized: false, events: [{ event: { section: 'assetConversion', method: 'SwapExecuted', data: [ALICE, ALICE, 10n * P, 1700000n, [['Native', 1], [{ WithId: '777001' }, 2]]] } }] });
    h.emit({ type: 'inBlock', blockHash, outcome: { ok: true } });
  });
  expect((screen.getByRole('button', { name: t('move.continueMove') }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { h.emit({ type: 'finalized', blockHash, outcome: { ok: true } }); });
  await user.click(screen.getByRole('button', { name: t('move.continueMove') }));
  expect((screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })) as HTMLInputElement).value).toBe('1.599999');
  expect(m.chain.send).not.toHaveBeenCalled(); // proceeds less move fee and one base unit retained
});
