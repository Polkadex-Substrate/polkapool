// @vitest-environment happy-dom
import { captureStage } from '../helpers/payoutPreview.ts';
import { shortAddress } from '../../src/features/swap/format.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { appRoutes } from '../../src/App.tsx';
import { type PolkadexNetworkConfig } from '../../src/config/networks.ts';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { t } from '../../src/copy/en.ts';
import { waitForActivityPage } from '../helpers/activityPage.ts';
import { EvmBridge } from '../../src/bridge/evm.ts';
import type { BridgeChain, Route } from '../../src/bridge/polkadex.ts';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { fakeSession, flush, manualTimers, memoryStorage, TX_HASH, P } from '../helpers/fakeSession.ts';
import { loaders } from '../../src/features/bridge/loaders.ts';
import { useAppServices, type AppServicesValue } from '../../src/ui/AppServices.tsx';
import { directionButton, pickDirection } from '../helpers/direction.ts';

const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const ALICE = encodeSs58(new Uint8Array(32).fill(7), hash), ETH = `0x${'11'.repeat(20)}`, CONTRACT: string = SEPOLIA.tokens.USDT, COMMITMENT = `0x${'33'.repeat(32)}`;
const route: Route = { asset: 'USDT', assetId: '777001', contract: CONTRACT, localDecimals: 6, evmDecimals: 6, tokenFee: 100000n, collector: encodeSs58(new Uint8Array(32).fill(8), hash), spec: 394 };
// The Move screen and controller are lazy chunks; load them once up front so a
// cold transform never lands inside a test's wait (the app's import() then
// resolves from the module cache).
beforeAll(async () => { await Promise.all([loaders.screen(), loaders.controller()]); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
test('missing Ethereum injection and unsaved history are visible on the move screen', async () => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  m.services().factories.win = null; await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  expect(screen.getByText(t('move.noEvmWallet'))).toBeTruthy();
  vi.spyOn(m.storage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  await pickDirection(user, 'out');
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1'); await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), ETH);
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  await user.click(within(screen.getByRole('dialog')).getByRole('checkbox', { name: t('move.confirmEvmAddressCheck', { chain: 'Sepolia' }) }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: t('move.confirm') }));
  expect(await screen.findByText(t('move.notSaved'))).toBeTruthy(); expect(m.chain.send).toHaveBeenCalledOnce();
});
test('a restored failed swap requires an explicit return to setup, a new review and a new approval', async () => {
  const storage = memoryStorage(); storage.setItem('polkapool:v1:polkadex-testnet:journey', JSON.stringify({ network: TESTNET.genesisHash,
    checkpoint: { id: 'local1', account: ALICE, from: 'PDEX', to: 'USDT', callHex: '0x2e00', hash: TX_HASH, firstBlock: 10 }, form: { direction: 'out', asset: 'USDT', text: '10', recipient: ETH } }));
  const m = mount(storage), user = userEvent.setup(); await act(async () => { await flush(); });
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); }); await user.click(screen.getByRole('button', { name: t('move.across') }));
  expect(screen.queryByRole('button', { name: 'Retry failed swap' })).toBeNull(); m.localSwap.mockResolvedValue({ state: 'failed' });
  await user.click(screen.getByRole('button', { name: t('move.checkSwap') }));
  await user.click(screen.getByRole('button', { name: 'Retry failed swap' }));
  expect(screen.getByRole('button', { name: t('move.startSwap') })).toBeTruthy(); expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled();
});
test('a restored swap proven absent offers a fresh swap without sending anything', async () => {
  const storage = memoryStorage();
  storage.setItem('polkapool:v1:polkadex-testnet:journey', JSON.stringify({
    network: TESTNET.genesisHash,
    checkpoint: { id: 'local1', account: ALICE, from: 'PDEX', to: 'USDT', callHex: '0x2e00', hash: TX_HASH, firstBlock: 10 },
    form: { direction: 'out', asset: 'USDT', text: '10', recipient: ETH },
  }));
  // The Move controller can still be loading when the mode click returns.
  const modules = await loaders.controller();
  let release!: () => void;
  const pending = new Promise<typeof modules>(resolve => { release = () => resolve(modules); });
  vi.spyOn(loaders, 'controller').mockReturnValue(pending);
  const m = mount(storage), user = userEvent.setup();
  await act(async () => { await flush(); });
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); });
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  expect(screen.getByText(t('move.loading'))).toBeTruthy();
  release();
  await user.click(await screen.findByRole('button', { name: t('move.checkSwap') }));
  expect(m.localSwap).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(t('move.swapNotIncluded'))).toBeNull();
  m.localSwap.mockResolvedValue({ state: 'expired' });
  await user.click(screen.getByRole('button', { name: t('move.checkSwap') }));
  expect((await screen.findByText(t('move.swapNotIncluded'))).getAttribute('role')).toBe('alert');
  expect(screen.queryByRole('button', { name: t('move.checkSwap') })).toBeNull();
  expect(m.f.sent).toHaveLength(0);
  expect(m.chain.send).not.toHaveBeenCalled();
  captureStage('swapExpired');
});
test('a saved swap without a transaction hash offers read-only recovery from the wallet record', async () => {
  const storage = memoryStorage(); storage.setItem('polkapool:v1:polkadex-testnet:journey', JSON.stringify({ network: TESTNET.genesisHash,
    checkpoint: { id: 'local1', account: ALICE, from: 'PDEX', to: 'USDT', callHex: '0x2e00', hash: null, firstBlock: 10 }, form: { direction: 'out', asset: 'USDT', text: '10', recipient: ETH } }));
  const m = mount(storage), user = userEvent.setup(); await act(async () => { await flush(); });
  await user.click(within(screen.getByRole('banner')).getByRole('button', { name: t('wallet.connectWallet') }));
  await user.click(screen.getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) })); await act(async () => { await flush(); });
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  m.localSwap.mockResolvedValue({ state: 'complete', received: 1700000n });
  const field = screen.getByLabelText(t('move.recoverHash'));
  await user.type(field, 'invalid');
  await user.click(screen.getByRole('button', { name: t('move.recover') }));
  expect(document.activeElement).toBe(field);
  expect(document.querySelector('p.issue-block')!.textContent).toBe('Use the full reference. Start with 0x. Then add 64 more characters. Use only 0 to 9 or a to f.');
  expect(field.getAttribute('aria-invalid')).toBe('true'); expect(m.localSwap).not.toHaveBeenCalled();
  await user.clear(field); expect(document.querySelector('p.issue-block')).toBeNull();
  // The reference is saved and checked only once a block of the window holds it (audit UI-2).
  m.chain.locate = vi.fn(async () => true);
  await user.type(screen.getByLabelText(t('move.recoverHash')), TX_HASH); await user.keyboard('{Enter}');
  await waitFor(() => expect(m.localSwap).toHaveBeenCalledWith(TX_HASH, 10, '0x2e00', ALICE, 'PDEX', 'USDT'));
  expect(m.chain.locate).toHaveBeenCalledWith(TX_HASH, 10, '0x2e00', ALICE); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.f.sent).toHaveLength(0);
});
function mount(storage = memoryStorage(), capable = true, net: Readonly<PolkadexNetworkConfig> = TESTNET) {
  const f = fakeSession(), timers = manualTimers();
  const localSwap = vi.fn<NonNullable<BridgeChain['localSwap']>>(async () => ({ state: 'pending' }));
  const chain: BridgeChain = {
    ...{ localSwap },
    ready: () => capable, route: vi.fn(async () => route), describe: () => '0x4800', fee: async () => 1000n, head: async () => 10,
    source: async () => ({ state: 'pending' }), delivered: vi.fn(async () => false),
    send: vi.fn(() => ({ cancelWatch() {}, done: Promise.resolve() })),
  };
  vi.spyOn(EvmBridge.prototype, 'nonce').mockResolvedValue(null);
  vi.spyOn(EvmBridge.prototype, 'checkRoute').mockResolvedValue(CONTRACT);
  vi.spyOn(EvmBridge.prototype, 'quote').mockResolvedValue({ token: CONTRACT, tokenFee: 100000n, value: 0n, allowance: 1000000000n, balance: 1000000000n,
    nativeBalance: 1000000000n, gasFee: 1000n, approvalGasFee: 0n, approval: null, send: { from: ETH, to: CONTRACT, value: '0x0', data: '0xaabb' } });
  const sent = vi.spyOn(EvmBridge.prototype, 'sent').mockResolvedValue(null);
  const send = vi.spyOn(EvmBridge.prototype, 'send').mockResolvedValue(TX_HASH);
  const win = {
    injectedWeb3: { 'polkadot-js': { enable: async () => ({ signer: {}, accounts: { get: async () => [{ address: ALICE, name: 'Alice' }] } }) } },
    ethereum: { request: async ({ method }: { method: string }) => method === 'eth_chainId' ? '0xaa36a7' : [ETH] },
  };
  let svc!: AppServicesValue;
  function Capture() { svc = useAppServices()!; return null; }
  const routes = appRoutes({ net, build: { version: 'test', commit: 'abc', network: 'polkadex-testnet' }, pathGateway: false, configOk: true,
    factories: { connect: async () => ({ ...f.session, bridge: chain }), loadHash: async () => hash, win, storage, ...timers, now: () => 1000, random: () => 0.5, randomId: () => 'abcd1234' } });
  const index = routes[0]!.children![0]!; index.element = <><Capture />{index.element}</>;
  const router = createMemoryRouter(routes, { initialEntries: ['/'] });
  render(<RouterProvider router={router} />);
  return { f, timers, storage, chain, router, sent, send, localSwap, services: () => svc };
}
async function ready(m: ReturnType<typeof mount>, user: ReturnType<typeof userEvent.setup>) {
  await act(async () => { await flush(); });
  await act(async () => { m.f.emitHead(10); await flush(); });
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  await user.click(await screen.findByRole('button', { name: t('move.connectPolkadex') }));
  await user.click(screen.getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }));
  await act(async () => { await flush(); });
  await user.selectOptions(screen.getByLabelText(/^To (Sepolia|Polkadex testnet)$/), 'USDT');
}
test('UI-22 Move: Enter does what "Set up a swap" does, the same function the click calls', async () => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  await pickDirection(user, 'out');
  await user.click(screen.getByRole('checkbox', { name: t('move.swapFirst', { asset: 'PDEX' }) }));
  const button = screen.getByRole('button', { name: 'Set up a swap' });
  expect(button.getAttribute('type')).toBe('submit');
  vi.spyOn(m.services().move!, 'checkRoute').mockRejectedValue('offline');
  fireEvent.submit(button.closest('form')!);
  expect(await screen.findByText(t('move.routeUnchecked'), { selector: '[role=alert]' })).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull(); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
  captureStage('route');
});
test.each([
  ['paused', 'move.paused'],
  ['upgrade', 'move.releaseRequired'],
  ['rpc', 'move.rpc'],
  ['mismatch', 'move.routeMismatch'],
  ['unavailable', 'move.unavailable'],
] as const)('Move network refusal for %s stops before the swap', async (state, key) => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  await pickDirection(user, 'out');
  await user.click(screen.getByRole('checkbox', { name: t('move.swapFirst', { asset: 'PDEX' }) }));
  vi.mocked(m.chain.route).mockRejectedValueOnce(new Error(key));
  await user.click(screen.getByRole('button', { name: t('move.startSwap') }));
  expect(await screen.findByText(t(key), { selector: '[role=alert]' })).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(m.f.sent).toHaveLength(0);
  expect(m.chain.send).not.toHaveBeenCalled();
  expect(m.send).not.toHaveBeenCalled();
  captureStage(state);
});
// Review S5 L5 (design 5.2): the submit handler guards itself, so a second submit while the first
// check runs does nothing even if the fieldset ever stops blocking Enter.
test('UI-22 Move: a second submit while Set up a swap is checking starts nothing', async () => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  await pickDirection(user, 'out');
  await user.click(screen.getByRole('checkbox', { name: t('move.swapFirst', { asset: 'PDEX' }) }));
  const form = screen.getByRole('button', { name: t('move.startSwap') }).closest('form')!;
  const check = vi.spyOn(m.services().move!, 'checkRoute').mockImplementation(() => new Promise(() => {}));
  fireEvent.submit(form);
  const waiting = await screen.findByRole('button', { name: 'We are checking the networks' });
  expect((waiting as HTMLButtonElement).disabled).toBe(true);
  fireEvent.submit(form); fireEvent.submit(form);
  expect(check).toHaveBeenCalledTimes(1);
});
test.each(['paused', 'pending', 'nonError'] as const)('starting a staged swap handles %s without a new signing request', async (mode) => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  await pickDirection(user, 'out');
  await user.click(screen.getByRole('checkbox', { name: t('move.swapFirst', { asset: 'PDEX' }) }));
  const { move, swap } = m.services();
  if (mode === 'paused') vi.spyOn(move!, 'checkRoute').mockImplementation(async () => { vi.spyOn(move!, 'allowsRoute').mockReturnValue(false); return route; });
  if (mode === 'nonError') vi.spyOn(move!, 'checkRoute').mockRejectedValue('offline');
  if (mode === 'pending') await act(async () => { swap!.setText('10'); m.timers.runAll(); await flush(); swap!.openReview(); await swap!.confirm(); });
  await user.click(screen.getByRole('button', { name: t('move.startSwap') }));
  expect(await screen.findByText(t(mode === 'paused' ? 'move.paused' : mode === 'pending' ? 'move.swapPending' : 'move.routeUnchecked'))).toBeTruthy();
  expect(m.f.sent).toHaveLength(mode === 'pending' ? 1 : 0); expect(m.chain.send).not.toHaveBeenCalled();
  if (mode === 'pending') {
    captureStage('swapPending');
    await act(async () => { m.f.sent[0]!.h.emit({ type: 'walletRejected' }); });
    await user.click(screen.getByRole('button', { name: t('move.startSwap') })); expect(await screen.findByText(t('move.swapThenMove'))).toBeTruthy();
  }
});
test.each(['small', 'changed', 'nonError', 'collector', 'native'] as const)('continuing a restored swap checks %s before offering a transfer', async (mode) => {
  const asset = mode === 'native' ? 'PDEX' : 'USDT', from = asset === 'PDEX' ? 'USDT' : 'PDEX', storage = memoryStorage();
  storage.setItem('polkapool:v1:polkadex-testnet:journey', JSON.stringify({ network: TESTNET.genesisHash,
    checkpoint: { id: 'local1', account: ALICE, from, to: asset, callHex: '0x2e00', hash: TX_HASH, firstBlock: 10 }, form: { direction: 'out', asset, text: '10', recipient: ETH } }));
  const m = mount(storage), user = userEvent.setup(); await act(async () => { await flush(); }); await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); });
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  m.localSwap.mockResolvedValue({ state: 'complete', received: mode === 'small' ? 1n : mode === 'native' ? 2n * P : 1700000n });
  await user.click(screen.getByRole('button', { name: t('move.checkSwap') }));
  const move = m.services().move!;
  vi.spyOn(move, 'checkRoute').mockImplementation(async () => {
    if (mode === 'nonError') throw 'offline';
    if (mode === 'changed') move.setAccount(null);
    return { ...route, asset, localDecimals: asset === 'PDEX' ? 12 : 6, collector: mode === 'collector' ? ALICE : route.collector };
  });
  await user.click(screen.getByRole('button', { name: t('move.continueMove') }));
  if (mode === 'collector' || mode === 'native') expect((screen.getByLabelText(t('move.amount', { asset: mode === 'native' ? 'PDEX' : 'tUSDT' })) as HTMLInputElement).value).toBe(mode === 'native' ? '1.9999999' : '1.699999');
  else expect(await screen.findByText(t(mode === 'small' ? 'move.smallProceeds' : mode === 'changed' ? 'move.accountChanged' : 'move.routeUnchecked'))).toBeTruthy();
  expect(m.chain.send).not.toHaveBeenCalled(); expect(m.f.sent).toHaveLength(0);
});
test('Ethereum approval shows its separate permission and allowance reset, and can be cancelled', async () => {
  const m = mount(), user = userEvent.setup(); await ready(m, user); await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  const quote = await EvmBridge.prototype.quote({} as Route, ETH, ETH, 1n);
  vi.mocked(EvmBridge.prototype.quote).mockResolvedValue({ ...quote, approval: { ...quote.send, data: '0xaaaa' }, allowance: 1n });
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1'); await user.click(screen.getByRole('button', { name: t('move.review') }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Check the spend limit' }));
  expect(dialog.getByText(t('move.resetApproval'))).toBeTruthy();
  expect(dialog.queryByText(t('move.approvalNote'))).toBeNull();
  expect(dialog.queryByRole('button', { name: t('move.approve') })).toBeNull();
  const reset = dialog.getByRole('button', { name: 'Set the limit to zero' });
  vi.mocked(m.chain.route).mockResolvedValue({ ...route, tokenFee: 200000n });
  await user.click(reset); expect(within(screen.getByRole('dialog')).getByText(t('move.changed'))).toBeTruthy();
  await user.click(screen.getByRole('button', { name: t('wallet.close') })); expect(screen.queryByRole('dialog')).toBeNull(); expect(m.send).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: t('move.local') })); expect(screen.getByLabelText(/You pay/)).toBeTruthy();
});
test('a network with a delivery window states it in the review, with the expiry and refund notes', async () => {
  const m = mount(memoryStorage(), true, { ...TESTNET, bridge: { ...TESTNET.bridge!, timeoutSeconds: 86400 } }), user = userEvent.setup(); await ready(m, user);
  const summary = document.querySelector('.move-card .quote-summary')!;
  expect(summary).toBeTruthy(); expect(summary.textContent).toContain(t('move.expiryValue', { hours: '24' }));
  expect(summary.textContent).toContain(t('move.expiryNote'));
  expect(summary.textContent).not.toContain(t('move.expiryNoteNone'));
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  const dialog = await screen.findByRole('dialog', { name: t('move.reviewTitle') });
  expect(within(dialog).getByText(t('move.expiryValue', { hours: '24' }))).toBeTruthy(); expect(within(dialog).getByText(t('move.expiryNote'))).toBeTruthy();
  expect(within(dialog).getByText(t('move.reviewNote'))).toBeTruthy();
});
test('an unknown Move outcome keeps the warning against sending again', async () => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  m.send.mockRejectedValueOnce(new Error('move.unknown'));
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  const dialog = await screen.findByRole('dialog', { name: t('move.reviewTitle') });
  await user.click(within(dialog).getByRole('button', { name: t('move.confirm') }));
  expect(await screen.findByText(t('move.unknown'), { selector: '[role=alert]' })).toBeTruthy();
  expect(screen.getByText(t('move.state.unknown')).textContent).toContain('Do not send again');
  expect(screen.queryByText(t('move.notSent'))).toBeNull();
  expect(m.send).toHaveBeenCalledTimes(1);
  expect(m.chain.send).not.toHaveBeenCalled();
  captureStage('unknown');
});
test('a pending Move explains wallet rejection without losing the unknown-outcome warning', async () => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  let approve!: (hash: typeof TX_HASH) => void;
  m.send.mockImplementationOnce(() => new Promise(resolve => { approve = resolve; }));
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  const dialog = await screen.findByRole('dialog', { name: t('move.reviewTitle') });
  expect(screen.queryByText(/reject the request in your wallet/i)).toBeNull();
  await user.click(within(dialog).getByRole('button', { name: t('move.confirm') }));
  await act(async () => { await flush(); });
  expect(screen.getByText(t('move.state.unknown')).textContent).toContain('Do not send again');
  expect(screen.getByText('If your wallet still needs your approval, you can cancel. Reject the request in your wallet. Nothing is sent until you approve.')).toBeTruthy();
  await act(async () => { approve(TX_HASH); await flush(); });
  expect(screen.queryByText(/reject the request in your wallet/i)).toBeNull();
  const disconnect = screen.getByRole('button', { name: t('move.disconnectEthereum') });
  expect(disconnect.closest('fieldset[disabled]')).toBeNull();
  expect(directionButton().getAttribute('aria-disabled')).toBe('true');
  expect(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })).closest('fieldset[disabled]')).toBeTruthy();
  await user.click(disconnect);
  expect(screen.getByRole('button', { name: t('move.connectEthereum') })).toBeTruthy();
  expect(screen.queryByRole('button', { name: t('move.review') })).toBeNull();
  expect(m.send).toHaveBeenCalledTimes(1);
});

test('a wallet that runs out of Ether under an open review is told which token it needs (#549)', async () => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  const dialog = await screen.findByRole('dialog', { name: t('move.reviewTitle') });
  vi.mocked(EvmBridge.prototype.quote).mockRejectedValue(new Error('move.noFeeToken'));
  await user.click(within(dialog).getByRole('button', { name: t('move.confirm') }));
  await act(async () => { await flush(); });
  expect(screen.getByRole('alert').textContent).toBe('You need some ETH in your wallet to pay the network fee.');
  expect(m.send).not.toHaveBeenCalled();
});

test.each(['invalid', 'nativeFeeUnavailable'] as const)('Move action alert before review: %s', async (reason) => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  if (reason === 'invalid') {
    await pickDirection(user, 'out');
    // Correct length, bad mixed-case checksum.
    await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), '0x52908400098527886e0F7030069857D2E4169EE7');
  } else {
    await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
    vi.mocked(EvmBridge.prototype.quote).mockRejectedValue(new Error('move.nativeFeeUnavailable'));
  }
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.keyboard('{Enter}');
  expect((await screen.findByText(t(`move.${reason}`))).getAttribute('role')).toBe('alert');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
  captureStage(reason);
});

test.each(['failed', 'notSent'] as const)('Move action alert after review: %s', async (reason) => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  await pickDirection(user, 'out');
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), ETH);
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  const dialog = within(await screen.findByRole('dialog'));
  await user.click(dialog.getByRole('checkbox', { name: t('move.confirmEvmAddressCheck', { chain: 'Sepolia' }) }));
  await user.click(dialog.getByRole('button', { name: t('move.confirm') }));
  expect(m.chain.send).toHaveBeenCalledOnce();
  const handlers = vi.mocked(m.chain.send).mock.calls[0]![3];
  act(() => {
    if (reason === 'notSent') handlers.onWalletRequest!();
    handlers.emit({ type: 'thrown', failure: { code: 'rpc.Other' } });
  });
  expect((await screen.findByText(t(`move.${reason}`))).getAttribute('role')).toBe('alert');
  expect(screen.getByText(t(`move.state.${reason}`))).toBeTruthy();
  expect(m.services().move!.getSnapshot().record?.hash).toBeNull();
  captureStage(reason);
});

// #108: fees are paid in PDEX only, so USDT alone cannot be swapped or moved. It is said before the USDT leaves Ethereum.
test.each([
  ['a new wallet', 0n, '1.1 PDEX'], ['a wallet at its minimum', 10n ** 12n, '0.1 PDEX'], ['a wallet with enough', 11n * 10n ** 11n, null],
] as const)('move in warns when the receiving wallet has no PDEX for fees: %s', async (_name, free, need) => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  m.f.setBalances({ native: { free, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'none' } });
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  const dialog = await screen.findByRole('dialog', { name: t('move.reviewTitle') });
  const text = `This wallet needs PDEX to use the tUSDT. Add at least ${need} to it. Each swap or move has a small fee, paid in PDEX, and 1 PDEX must stay in the wallet.`;
  if (need) expect(within(dialog).getByText(text).className).toBe('note note-warn');
  else expect(dialog.textContent).not.toContain('This wallet needs PDEX');
  // A warning, not a block: the PDEX can be added later.
  expect((within(dialog).getByRole('button', { name: t('move.confirm') }) as HTMLButtonElement).disabled).toBe(false);
});

test('move in requires an explicit review, waits for destination delivery, then prefills a separately reviewed swap', async () => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  const dialog = await screen.findByRole('dialog', { name: t('move.reviewTitle') });
  expect(within(dialog).getByText('1.1 tUSDT')).toBeTruthy();
  // Testnet sends with timeout 0: no deadline, nothing about an expired refund.
  expect(within(dialog).getByText(t('move.expiryNone'))).toBeTruthy(); expect(within(dialog).getByText(t('move.expiryNoteNone'))).toBeTruthy();
  expect(within(dialog).getByText(t('move.expiryNoteNone')).className).toBe('note note-warn'); // amber caution (#260 review)
  expect(within(dialog).getByText(t('move.reviewNoteNoDeadline'))).toBeTruthy(); expect(dialog.textContent).not.toMatch(/expire[sd]? move|hours/);
  await waitFor(() => expect(document.activeElement?.id).toBe('move-review-title'));
  await user.click(within(dialog).getByRole('button', { name: t('move.confirm') }));
  await act(async () => { await flush(); }); expect(m.send).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: t('move.continueSwap') })).toBeNull();
  m.sent.mockResolvedValue(COMMITMENT);
  await user.click(screen.getByRole('button', { name: t('move.recheck') })); await act(async () => { await flush(); });
  expect(screen.getByText(t('move.state.delivery'))).toBeTruthy();
  expect(screen.queryByRole('button', { name: t('move.continueSwap') })).toBeNull();
  vi.mocked(m.chain.delivered).mockResolvedValue(true);
  await user.click(screen.getByRole('button', { name: t('move.recheck') })); await act(async () => { await flush(); });
  vi.spyOn(m.services().move!, 'allowsRoute').mockReturnValueOnce(false);
  expect(screen.getByRole('button', { name: t('move.continueSwap') }).classList.contains('btn-cta')).toBe(true);
  captureStage('arrived');
  expect(screen.getByRole('button', { name: t('move.review') }).classList.contains('btn-secondary')).toBe(true);
  await user.click(screen.getByRole('button', { name: t('move.continueSwap') }));
  expect(screen.getByText('This step is paused for now.')).toBeTruthy();
  screen.getByRole('button', { name: 'Tokens arrived. Set up a swap' }).focus();
  await user.keyboard('{Enter}');
  expect(screen.getByText('Your tokens are on Polkadex. Keep enough PDEX for the next network fee and the wallet minimum. Review a fresh swap price below.')).toBeTruthy();
  expect((screen.getByLabelText(/You pay/) as HTMLInputElement).value).toBe('1');
  captureStage('in');
  expect(m.f.sent).toHaveLength(0);
  await act(async () => { m.timers.runAll(); await flush(); });
  await user.click(screen.getByRole('button', { name: t('swap.review') }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: t('swap.confirm') }));
  await act(async () => { await flush(); });
  const h = m.f.sent[0]!.h;
  await act(async () => { h.onSentBlock?.(10); h.emit({ type: 'pool', status: 'Ready' }); });
  await user.click(screen.getByRole('button', { name: t('move.back') }));
  await act(async () => { h.onTxHash?.(TX_HASH); h.emit({ type: 'finalized', blockHash: TX_HASH, outcome: { ok: true } }); });
  expect(screen.queryByRole('button', { name: t('move.continueSwap') })).toBeNull();
  await act(async () => { await m.router.navigate('/activity'); });
  expect(await screen.findByText('Received. The receiving network has confirmed that the transfer went through.')).toBeTruthy();
  expect(screen.getByText(COMMITMENT)).toBeTruthy();
  cleanup(); vi.restoreAllMocks();
  const resumed = mount(m.storage); await act(async () => { await flush(); });
  await user.click(within(screen.getByRole('banner')).getByRole('button', { name: t('wallet.connectWallet') }));
  await user.click(screen.getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }));
  await act(async () => { await flush(); }); await user.click(screen.getByRole('button', { name: t('move.across') }));
  expect((screen.getByRole('button', { name: t('move.checkSwap') }) as HTMLButtonElement).disabled).toBe(false);
  expect(screen.queryByRole('button', { name: t('swap.review') })).toBeNull();
  expect(resumed.f.sent).toHaveLength(0);
});
test('Activity exports moves with local history and imports them for read-only source rechecking', async () => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: t('move.confirm') }));
  await act(async () => { await flush(); await m.router.navigate('/activity'); });
  await waitForActivityPage();
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  let blob!: Blob;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blob = b as Blob; return 'blob:test'; });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const button = screen.getByRole('button', { name: t('activity.export') });
  expect((button as HTMLButtonElement).disabled).toBe(false);
  await user.click(button); expect(download).toHaveBeenCalledOnce();
  const text = await blob.text(), backup = JSON.parse(text);
  expect(backup.v).toBe(2); expect(backup.moves[0].hash).toBe(TX_HASH); expect(backup.activity).toEqual([]);
  cleanup(); vi.restoreAllMocks();
  const restored = mount(); await ready(restored, user);
  await act(async () => { await restored.router.navigate('/activity'); });
  await user.upload(await screen.findByLabelText(t('activity.import')), new File([text], 'activity.json', { type: 'application/json' }));
  await act(async () => { await flush(); });
  // An imported move is not presented as current until it has been read (audit UI-3).
  expect(screen.getByText(TX_HASH)).toBeTruthy(); expect(screen.getByText(t('move.state.unchecked'))).toBeTruthy();
  expect(restored.send).not.toHaveBeenCalled(); expect(restored.chain.send).not.toHaveBeenCalled();
});
test('swap then move requires finalized actual proceeds; an unavailable route stops before the swap', async () => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  await pickDirection(user, 'out');
  await user.click(screen.getByRole('checkbox', { name: t('move.swapFirst', { asset: 'PDEX' }) }));
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'PDEX' })), '10');
  vi.mocked(m.chain.route).mockRejectedValueOnce(new Error('move.notRegistered'));
  await user.click(screen.getByRole('button', { name: t('move.startSwap') }));
  expect(await screen.findByText(t('move.notRegistered', { chain: 'Sepolia' }))).toBeTruthy(); expect(m.f.sent).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: t('move.startSwap') }));
  await screen.findByText('Review the swap first. Wait until it is fully confirmed. We use what you got, less any move fee and wallet minimum. You approve the move on its own.');
  captureStage('out');
  await act(async () => { m.timers.runAll(); await flush(); });
  await user.click(screen.getByRole('button', { name: t('swap.review') }));
  const dialog = await screen.findByRole('dialog', { name: t('swap.reviewTitle') });
  await user.click(within(dialog).getByRole('button', { name: t('swap.confirm') }));
  await act(async () => { await flush(); }); expect(m.f.sent).toHaveLength(1);
  const h = m.f.sent[0]!.h, blockHash = `0x${'55'.repeat(32)}`;
  await act(async () => {
    h.onSentBlock?.(10); h.onTxHash?.(TX_HASH);
    h.emit({ type: 'pool', status: 'Ready' });
    const aliceId = { toU8a: () => new Uint8Array(32).fill(7) }; // ALICE's AccountId32, as the api gives it
    h.onIncluded?.({ blockHash, finalized: false, events: [{ event: { section: 'assetConversion', method: 'SwapExecuted', data: [aliceId, aliceId, 10n * P, 1700000n, [['Native', 1], [{ WithId: '777001' }, 2]]] } }] });
    h.emit({ type: 'inBlock', blockHash, outcome: { ok: true } });
  });
  expect((screen.getByRole('button', { name: 'Set up a move' }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { h.emit({ type: 'finalized', blockHash, outcome: { ok: true } }); });
  await act(async () => { await m.router.navigate('/activity'); });
  expect(await screen.findByRole('heading', { name: t('nav.activity') })).toBeTruthy();
  await act(async () => { await m.router.navigate('/'); });
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  expect((screen.getByRole('button', { name: t('move.continueMove') }) as HTMLButtonElement).disabled).toBe(false);
  captureStage('complete');
  screen.getByRole('button', { name: 'Swap complete. Set up a move' }).focus();
  await user.keyboard('{Enter}');
  expect((screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })) as HTMLInputElement).value).toBe('1.599999');
  expect(m.chain.send).not.toHaveBeenCalled(); // proceeds less move fee and one base unit retained
  const storage = m.storage;
  cleanup(); vi.restoreAllMocks();
  const resumed = mount(storage);
  await act(async () => { await flush(); });
  await act(async () => { resumed.f.emitHead(11); await flush(); });
  await user.click(within(screen.getByRole('banner')).getByRole('button', { name: t('wallet.connectWallet') }));
  await user.click(screen.getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }));
  await act(async () => { await flush(); });
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  expect(screen.queryByRole('button', { name: t('swap.review') })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Check this swap' }));
  expect(resumed.localSwap).toHaveBeenCalledWith(TX_HASH, 10, m.f.sent[0]!.callHex, ALICE, 'PDEX', 'USDT');
  expect(screen.queryByRole('button', { name: t('move.review') })).toBeNull();
  resumed.localSwap.mockResolvedValue({ state: 'complete', received: 1700000n });
  await user.click(screen.getByRole('button', { name: 'Check this swap' }));
  await user.click(screen.getByRole('button', { name: t('move.continueMove') }));
  expect((screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })) as HTMLInputElement).value).toBe('1.599999');
  expect(resumed.f.sent).toHaveLength(0); expect(resumed.chain.send).not.toHaveBeenCalled();
  await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), ETH);
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('checkbox', { name: t('move.confirmEvmAddressCheck', { chain: 'Sepolia' }) }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: t('move.confirm') }));
  expect(resumed.chain.send).toHaveBeenCalledOnce();
  expect(storage.getItem('polkapool:v1:polkadex-testnet:journey')).toBe('');
});
test('without the release fee settings the Across tab is disabled with an upgrade note and no move can start', async () => {
  const m = mount(memoryStorage(), false), user = userEvent.setup();
  await act(async () => { await flush(); }); await act(async () => { m.f.emitHead(10); await flush(); });
  const across = screen.getByRole('button', { name: t('move.across') }) as HTMLButtonElement;
  expect(across.disabled).toBe(true); expect(screen.getByText(t('move.upgradeNote'))).toBeTruthy();
  expect(across.getAttribute('aria-describedby')).toBe(screen.getByText(t('move.upgradeNote')).id);
  await user.click(across); expect(screen.queryByRole('heading', { name: t('move.title') })).toBeNull();
  expect(screen.getByLabelText(/You pay/)).toBeTruthy(); expect(m.chain.route).not.toHaveBeenCalled();
});
test('setting up a swap prefills only the spendable part of an arrival', async () => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: t('move.confirm') }));
  await act(async () => { await flush(); }); m.sent.mockResolvedValue(COMMITMENT); vi.mocked(m.chain.delivered).mockResolvedValue(true);
  await user.click(screen.getByRole('button', { name: t('move.recheck') })); await act(async () => { await flush(); });
  const move = m.services().move!;
  act(() => move.setAccount(null));
  expect((screen.getByRole('button', { name: t('move.continueSwap') }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole('button', { name: 'Connect Polkadex to receive' }).classList.contains('btn-cta')).toBe(true);
  act(() => move.setAccount({ address: ALICE, signer: {} }));
  const gate = vi.spyOn(move, 'allowsRoute').mockImplementation(direction => direction !== 'in');
  act(() => move.clearError());
  const review = screen.getByRole('button', { name: t('move.review') }) as HTMLButtonElement;
  expect(review.disabled).toBe(false);
  expect(review.classList.contains('btn-cta')).toBe(true);
  gate.mockRestore();
  act(() => move.clearError());
  expect(review.classList.contains('btn-secondary')).toBe(true);
  // Delivered: a finished move offers no further check (audit UI-13).
  expect(screen.queryByRole('button', { name: t('move.recheck') })).toBeNull();
  const native = { free: 1000n * P, reserved: 0n, frozen: 0n };
  m.f.setBalances({ native, usdt: { balance: 1n, status: 'Liquid' } }); await act(async () => { m.f.emitHead(11); await flush(); });
  await user.click(screen.getByRole('button', { name: t('move.continueSwap') }));
  expect(screen.getByText(t('move.smallProceeds'))).toBeTruthy(); expect(screen.queryByLabelText(/You pay/)).toBeNull();
  m.f.setBalances({ native, usdt: { balance: 1_000_000n, status: 'Liquid' } }); await act(async () => { m.f.emitHead(12); await flush(); });
  await user.click(screen.getByRole('button', { name: t('move.continueSwap') }));
  expect((screen.getByLabelText(/You pay/) as HTMLInputElement).value).toBe('0.999999'); expect(m.f.sent).toHaveLength(0);
});


test.each(['id', 'account', 'absent', 'known', 'same', 'busy'] as const)('swap recovery draft follows checkpoint identity: %s', async (change) => {
  const storage = memoryStorage(); storage.setItem('polkapool:v1:polkadex-testnet:journey', JSON.stringify({ network: TESTNET.genesisHash,
    checkpoint: { id: 'local1', account: ALICE, from: 'PDEX', to: 'USDT', callHex: '0x2e00', hash: null, firstBlock: 10 }, form: { direction: 'out', asset: 'USDT', text: '10', recipient: ETH } }));
  const m = mount(storage), user = userEvent.setup(); await act(async () => { await flush(); });
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); });
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  const c = m.services().move!, before = c.getSnapshot(); let snapshot = before;
  vi.spyOn(c, 'getSnapshot').mockImplementation(() => snapshot);
  const recover = vi.spyOn(c, 'recoverSwapHash').mockResolvedValue(null);
  const field = screen.getByLabelText(t('move.recoverHash')) as HTMLInputElement;
  field.focus(); fireEvent.change(field, { target: { value: TX_HASH } });
  const checkpoint = before.checkpoint!;
  snapshot = { ...before, busy: change === 'busy', checkpoint: change === 'absent' ? null : { ...checkpoint,
    ...(change === 'id' ? { id: 'local2' } : {}),
    ...(change === 'account' ? { account: encodeSs58(new Uint8Array(32).fill(8), hash) } : {}),
    ...(change === 'known' ? { hash: TX_HASH } : {}),
  } };
  act(() => c.setWorkspace({}));
  if (change === 'absent' || change === 'known') {
    expect(screen.queryByLabelText(t('move.recoverHash'))).toBeNull();
    snapshot = { ...before }; act(() => c.setWorkspace({}));
  }
  const current = screen.getByLabelText(t('move.recoverHash')) as HTMLInputElement;
  expect(current.value).toBe(change === 'same' || change === 'busy' ? TX_HASH : '');
  if (change === 'same') { expect(current).toBe(field); expect(document.activeElement).toBe(field); }
  expect(recover).not.toHaveBeenCalled(); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.f.sent).toHaveLength(0);
  if (change === 'account' || change === 'busy') {
    expect((screen.getByRole('button', { name: t('move.recover') }) as HTMLButtonElement).disabled).toBe(true);
    current.focus(); await user.keyboard('{Enter}'); expect(recover).not.toHaveBeenCalled();
    const form = current.closest('form'); expect(form).not.toBeNull();
    expect(fireEvent.submit(form!)).toBe(false); expect(recover).not.toHaveBeenCalled();
  }
  else {
    const fresh = `0x${'cd'.repeat(32)}`; fireEvent.change(current, { target: { value: fresh } });
    await user.click(screen.getByRole('button', { name: t('move.recover') })); expect(recover).toHaveBeenCalledExactlyOnceWith(fresh);
  }
});
test.each([['with a reference', TX_HASH], ['without a reference', null]] as const)('a saved swap of another account says so once, above the restored group, %s (fidelity S4)', async (_name, hash0) => {
  const OTHER_ACCOUNT = encodeSs58(new Uint8Array(32).fill(9), hash), storage = memoryStorage(); storage.setItem('polkapool:v1:polkadex-testnet:journey', JSON.stringify({ network: TESTNET.genesisHash,
    checkpoint: { id: 'local1', account: OTHER_ACCOUNT, from: 'PDEX', to: 'USDT', callHex: '0x2e00', hash: hash0, firstBlock: 10 }, form: { direction: 'out', asset: 'USDT', text: '10', recipient: ETH } }));
  const m = mount(storage), user = userEvent.setup(); await act(async () => { await flush(); });
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); });
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  const note = screen.getAllByText(t('move.recovery.otherAccount', { address: shortAddress(OTHER_ACCOUNT) }));
  expect(note).toHaveLength(1); expect(note[0]!.closest('[role]')).toBeNull();
  expect(note[0]!.compareDocumentPosition(screen.getByText(t('move.restoreSwap'))) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
test('a typed-in swap reference can be changed until the swap result is known (audit UI-2)', async () => {
  const OTHER = `0x${'66'.repeat(32)}`, storage = memoryStorage(); storage.setItem('polkapool:v1:polkadex-testnet:journey', JSON.stringify({ network: TESTNET.genesisHash,
    checkpoint: { id: 'local1', account: ALICE, from: 'PDEX', to: 'USDT', callHex: '0x2e00', hash: TX_HASH, firstBlock: 10, entered: true }, form: { direction: 'out', asset: 'USDT', text: '10', recipient: ETH } }));
  const m = mount(storage), user = userEvent.setup(); await act(async () => { await flush(); });
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); });
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  expect(screen.queryByLabelText(t('move.recoverHash'))).toBeNull();
  await user.click(screen.getByRole('button', { name: t('move.changeReference') }));
  const field = screen.getByLabelText(t('move.recoverHash')) as HTMLInputElement; expect(document.activeElement).toBe(field);
  m.chain.locate = vi.fn(async () => false);
  await user.type(field, OTHER); await user.click(screen.getByRole('button', { name: t('move.recover') }));
  expect(await screen.findByText(t('move.referenceNotFound'))).toBeTruthy(); expect(field.value).toBe(OTHER);
  expect(m.chain.locate).toHaveBeenCalledWith(OTHER, 10, '0x2e00', ALICE); expect(JSON.parse(storage.getItem('polkapool:v1:polkadex-testnet:journey')!).checkpoint.hash).toBe(TX_HASH);
  m.localSwap.mockResolvedValue({ state: 'complete', received: 1700000n });
  await user.click(screen.getByRole('button', { name: t('move.checkSwap') }));
  await waitFor(() => expect(screen.queryByRole('button', { name: t('move.changeReference') })).toBeNull());
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled();
});
test('a staged swap cancelled in the wallet shows the swap form again after "Swap again", never a check of a swap that was not sent (audit UI-1)', async () => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  await pickDirection(user, 'out');
  await user.click(screen.getByRole('checkbox', { name: t('move.swapFirst', { asset: 'PDEX' }) }));
  await user.click(screen.getByRole('button', { name: t('move.startSwap') }));
  const { move, swap } = m.services();
  await act(async () => { swap!.setText('10'); m.timers.runAll(); await flush(); });
  await user.click(screen.getByRole('button', { name: t('swap.review') }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: t('swap.confirm') }));
  await act(async () => { await flush(); });
  expect(move!.getSnapshot().checkpoint).toMatchObject({ hash: null });
  await act(async () => { m.f.sent[0]!.h.emit({ type: 'walletRejected' }); await flush(); });
  expect(move!.getSnapshot().checkpoint).toBeNull();
  // UI-24: with the swap card (and its tracker) under the Move card there is still exactly one h1.
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: t('swap.again') }));
  expect(document.getElementById('swap-pay')).not.toBeNull(); expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  expect(screen.queryByText(t('move.restoreSwap'))).toBeNull(); expect(screen.queryByLabelText(t('move.recoverHash'))).toBeNull();
  expect(m.f.sent).toHaveLength(1); expect(m.chain.send).not.toHaveBeenCalled();
});
test('a restored swap with no reference can be set aside as never sent, and the swap form comes back (audit UI-1)', async () => {
  const storage = memoryStorage(); storage.setItem('polkapool:v1:polkadex-testnet:journey', JSON.stringify({ network: TESTNET.genesisHash,
    checkpoint: { id: 'local1', account: ALICE, from: 'PDEX', to: 'USDT', callHex: '0x2e00', hash: null, firstBlock: 10 }, form: { direction: 'out', asset: 'USDT', text: '10', recipient: ETH } }));
  const m = mount(storage), user = userEvent.setup(); await act(async () => { await flush(); });
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); });
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  expect(screen.getByText('Check this swap before you go on. This check will not send a new transaction.')).toBeTruthy();
  expect(screen.getByLabelText(t('move.recoverHash'))).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Check this swap' }).matches(':disabled')).toBe(true);
  expect(screen.getByText('Check your wallet first. If it approved this swap, enter the swap reference below. If you are not sure, do not start again. If it did not approve the swap, it was never sent. You can then start again.')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: t('move.neverSent') }));
  expect(screen.queryByText(t('move.restoreSwap'))).toBeNull(); expect(document.getElementById('swap-pay')).not.toBeNull();
  expect(storage.getItem('polkapool:v1:polkadex-testnet:journey')).toBe('');
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.localSwap).not.toHaveBeenCalled();
});

test.each(['Back', 'Close', 'Escape', 'moved'] as const)('Move review dismissal after a slow read, %s', async how => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  const amount = screen.getByLabelText(t('move.amount', { asset: 'tUSDT' }));
  await user.type(amount, '1');
  const controller = m.services().move!;
  const read = controller.readQuote.bind(controller);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(controller, 'readQuote').mockImplementationOnce(async () => { await pending; return read(); });
  await user.keyboard('{Enter}');
  expect(controller.getSnapshot().busy).toBe(true);
  // Chromium drops focus when the pending read disables the fieldset. happy-dom keeps it.
  amount.blur();
  expect(document.activeElement).toBe(document.body);
  await act(async () => { release(); await flush(); });
  const dialog = await screen.findByRole('dialog', { name: t('move.reviewTitle') });
  const other = screen.getByRole('button', { name: t('move.local') });
  if (how === 'moved') other.focus();
  if (how === 'Back' || how === 'Close') {
    await user.click(within(dialog).getByRole('button', { name: t(how === 'Back' ? 'swap.cancel' : 'wallet.close') }));
  } else await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement === (how === 'moved' ? other : amount)).toBe(true);
  expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

test.each([false, true])('dismiss Move during the last read, user moved focus: %s', async moved => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  const amount = screen.getByLabelText(t('move.amount', { asset: 'tUSDT' }));
  await user.type(amount, '1');
  const c = m.services().move!;
  const read = c.readQuote.bind(c);
  vi.spyOn(c, 'readQuote').mockImplementationOnce(() => { amount.blur(); return read(); });
  await user.keyboard('{Enter}');
  const dialog = await screen.findByRole('dialog', { name: t('move.reviewTitle') });
  let release!: () => void;
  const head = vi.spyOn(m.chain, 'head').mockImplementationOnce(() => new Promise<number>(resolve => { release = () => resolve(10); }));
  await user.click(within(dialog).getByRole('button', { name: t('move.confirm') }));
  await waitFor(() => expect(head).toHaveBeenCalledOnce());
  // Mirror the disabled fieldset on the input. happy-dom checks only its own attribute.
  expect(amount.closest('fieldset')!.disabled).toBe(true);
  amount.setAttribute('disabled', '');
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(c.getSnapshot().busy).toBe(true);
  const other = screen.getByRole('button', { name: t('move.local') });
  if (moved) other.focus();
  amount.removeAttribute('disabled');
  await act(async () => { release(); await flush(); });
  expect(c.getSnapshot().busy).toBe(false);
  expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
  expect(document.activeElement === (moved ? other : amount)).toBe(true);
});

test('UI-22 Move: Enter in the amount field does what Review move does, in one form with typed buttons', async () => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  const amount = screen.getByLabelText(t('move.amount', { asset: 'tUSDT' }));
  expect(amount.closest('form')).not.toBeNull(); expect(amount.closest('form')!.getAttribute('novalidate')).not.toBeNull();
  const form = amount.closest('form')!;
  expect([...form.querySelectorAll('button:not([type])')].map((b) => b.outerHTML)).toEqual([]);
  expect(screen.getByRole('button', { name: t('move.review') }).getAttribute('type')).toBe('submit');
  expect([...form.querySelectorAll('button[type=submit]')]).toHaveLength(1);
  await user.type(amount, '1{Enter}');
  const dialog = await screen.findByRole('dialog', { name: t('move.reviewTitle') });
  await waitFor(() => expect(document.activeElement?.id).toBe('move-review-title'));
  expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
  // Same head and actions as the other review sheets: icon Close in the head, Back then the primary in sheet-actions.
  const close = dialog.querySelector('.sheet-head button.icon-button')!;
  expect(close.getAttribute('aria-label')).toBe(t('wallet.close')); expect(close.getAttribute('type')).toBe('button');
  const actions = dialog.querySelector('.sheet-actions')!;
  expect([...actions.querySelectorAll('button')].map((b) => b.textContent)).toEqual([t('swap.cancel'), t('move.confirm')]);
  expect(actions.querySelectorAll('button.btn-ghost')).toHaveLength(1); expect(actions.querySelector('button.btn-cta')).not.toBeNull();
  expect([...dialog.querySelectorAll('button:not([type])')]).toEqual([]);
  for (const how of ['Escape', 'Close', 'Back'] as const) {
    const open = screen.getByRole('dialog');
    if (how === 'Escape') await user.keyboard('{Escape}'); else if (how === 'Close') await user.click(within(open).getByRole('button', { name: t('wallet.close') })); else await user.click(within(open).getByRole('button', { name: t('swap.cancel') }));
    expect(screen.queryByRole('dialog')).toBeNull(); expect(document.activeElement).toBe(amount);
    expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
    if (how !== 'Back') { amount.focus(); await user.keyboard('{Enter}'); await screen.findByRole('dialog', { name: t('move.reviewTitle') }); }
  }
});

test('UI-24: switching between the two modes shows "Loading the Move screen" at most once', async () => {
  const m = mount(), user = userEvent.setup(); await act(async () => { await flush(); }); await act(async () => { m.f.emitHead(10); await flush(); });
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  await screen.findByRole('button', { name: t('move.connectPolkadex') });
  await user.click(screen.getByRole('button', { name: t('move.local') }));
  fireEvent.click(screen.getByRole('button', { name: t('move.across') }));
  expect(screen.queryByText(t('move.loading'))).toBeNull(); expect(screen.getByRole('button', { name: t('move.connectPolkadex') })).toBeTruthy();
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
});

test.each([
  ['permission', 'Fixture EVM', '0.0000000000000024 ETH'],
  ['incoming', 'Fixture EVM', '0.0000000000000012 ETH'],
  ['outgoing', 'Polkadex testnet', '0.000000001 PDEX'],
] as const)('the %s review names the sending network beside its native fee', async (step, network, expected) => {
  const m = mount(memoryStorage(), true, { ...TESTNET, bridge: { ...SEPOLIA, chainName: 'Fixture EVM', relayerFee: 3000n } });
  const user = userEvent.setup();
  await ready(m, user);
  if (step === 'outgoing') {
    await pickDirection(user, 'out');
    await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Fixture EVM' })), ETH);
  } else {
    await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
    const quote = await EvmBridge.prototype.quote({} as Route, ETH, ETH, 1n);
    vi.mocked(EvmBridge.prototype.quote).mockResolvedValue({
      ...quote, value: 4000n, send: { ...quote.send, value: '0xfa0' },
      ...(step === 'permission' ? { approval: quote.send, approvalGasFee: 2000n, allowance: 0n } : {}),
    });
  }
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  const dialog = await screen.findByRole('dialog', { name: t(step === 'permission' ? 'move.approvalTitle' : 'move.reviewTitle') });
  if (step === 'permission') {
    expect(within(dialog).getByText(t('move.approvalNote'))).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Set the spend limit' })).toBeTruthy();
    expect(within(dialog).queryByText(t('move.resetApproval'))).toBeNull();
  }
  const value = (name: string) => within(dialog).getByText(name, { selector: 'dt' }).nextElementSibling?.textContent;
  expect(value('Amount to move')).toBe('1 tUSDT');
  expect(value('Move fee')).toBe('0.1 tUSDT');
  expect(value('Amount plus move fee')).toBe('1.1 tUSDT');
  expect(value('Fee to deliver the funds')).toBe(step === 'outgoing' ? '0.000000003 PDEX' : '0.000000000000004 ETH');
  expect(value('Tokens you get when they arrive')).toBe('1 tUSDT');
  const label = within(dialog).getByText('Network fee on ' + network, { selector: 'dt' });
  // Ethereum prices move between the review and the wallet, so the review shows the same amount as the card and the balance
  // check (20% extra) and says that the wallet can ask for more (#502). A Polkadex fee is exact.
  const note = 'An estimate with 20% extra. Your wallet may ask for more.';
  expect(label.nextElementSibling?.textContent).toBe(step === 'outgoing' ? expected : `${expected} ${note}`);
  expect(within(dialog).queryByText(t('swap.networkFeeLabel'))).toBeNull();
  expect(m.send).not.toHaveBeenCalled();
  expect(m.chain.send).not.toHaveBeenCalled();
});

test('the Move review explains the network check and blocks a second press before the wallet opens', async () => {
  const m = mount(), user = userEvent.setup(); await ready(m, user);
  await pickDirection(user, 'out');
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), ETH);
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  const sheet = within(await screen.findByRole('dialog'));
  await user.click(sheet.getByRole('checkbox', { name: t('move.confirmEvmAddressCheck', { chain: 'Sepolia' }) }));
  let reject!: (error: Error) => void;
  const read = vi.mocked(m.chain.route).mockClear().mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  await user.click(sheet.getByRole('button', { name: t('move.confirm') }));
  const waiting = await sheet.findByRole('button', { name: 'We are checking the networks' });
  expect((waiting as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(waiting);
  expect(read).toHaveBeenCalledOnce();
  await act(async () => { reject(new Error('move.rpc')); await flush(); });
  expect(sheet.getByRole('alert').textContent).toBe(t('move.rpc'));
  expect(sheet.getByRole('button', { name: t('move.confirm') })).toBeTruthy();
  expect(m.chain.send).not.toHaveBeenCalled();
  expect(m.send).not.toHaveBeenCalled();
});

test.each(['balance', 'offline'] as const)('Move rechecks %s at confirmation and lets the user review again after fixing it', async problem => {
  const m = mount(), user = userEvent.setup();
  await ready(m, user);
  await pickDirection(user, 'out');
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), ETH);
  const review = () => screen.getByRole('button', { name: t('move.review') });
  await user.click(review());
  const sheet = within(await screen.findByRole('dialog'));
  await user.click(sheet.getByRole('checkbox'));
  const change = async (blocked: boolean) => act(async () => {
    if (problem === 'offline') m.f.setState(blocked ? 'reconnecting' : 'connected');
    else m.f.setBalances({
      native: { free: 1000n * P, reserved: 0n, frozen: 0n },
      usdt: { balance: blocked ? 1_000_000n : 50_000_000n, status: 'Liquid' },
    });
    await flush();
  });
  await change(true);
  const confirm = () => sheet.getByRole('button', { name: t('move.confirm') });
  confirm().focus();
  await user.keyboard('{Enter}');
  const warning = problem === 'offline'
    ? 'Connect to Polkadex testnet before you move tokens.'
    : 'You need enough for the amount you send. Allow for the move fee, the fee to deliver the funds and the network fee. Keep the wallet minimum too.';
  expect.soft((await sheet.findByRole('alert')).textContent).toBe(warning);
  expect(m.chain.send).not.toHaveBeenCalled();
  expect(m.send).not.toHaveBeenCalled();
  await user.keyboard('{Escape}');
  await change(false);
  await user.click(review());
  const retry = within(await screen.findByRole('dialog'));
  expect(retry.queryByRole('alert')).toBeNull();
  expect((retry.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  expect((retry.getByRole('button', { name: t('move.confirm') }) as HTMLButtonElement).disabled).toBe(true);
  expect(m.chain.send).not.toHaveBeenCalled();
  expect(m.send).not.toHaveBeenCalled();
});

test('Move explains a delivery fee shortfall even when the token and network fees are covered', async () => {
  const net = { ...TESTNET, bridge: { ...TESTNET.bridge!, relayerFee: P } };
  const m = mount(memoryStorage(), true, net), user = userEvent.setup();
  await ready(m, user);
  await pickDirection(user, 'out');
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), ETH);
  // The buffered network fee is 1200 base units. Vary only the delivery funds by one unit.
  const setFunds = (delivery: bigint) => m.f.setBalances({
    native: { free: net.assets.PDEX.minBalance + 1200n + delivery, reserved: 0n, frozen: 0n },
    usdt: { balance: 50_000_000n, status: 'Liquid' },
  });
  const review = screen.getByRole('button', { name: t('move.review') });
  setFunds(P - 1n);
  await user.click(review);
  expect.soft((await screen.findByRole('alert')).textContent).toContain('fee to deliver the funds');
  expect(screen.queryByRole('dialog')).toBeNull();
  setFunds(P);
  await user.click(review);
  const sheet = within(await screen.findByRole('dialog'));
  expect(sheet.getByText(t('move.deliveryFee')).nextElementSibling?.textContent).toBe('1 PDEX');
  expect(sheet.queryByRole('alert')).toBeNull();
  expect(m.chain.send).not.toHaveBeenCalled();
  expect(m.send).not.toHaveBeenCalled();
});
