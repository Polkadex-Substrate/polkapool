// @vitest-environment happy-dom
import { captureStage } from '../helpers/payoutPreview.ts';
import { described, guided, guidedLine, guidedTitle } from '../helpers/guided.ts';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../src/copy/en.ts';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { COMMITMENT, hash } from '../helpers/moveSetup.ts';
import { flush } from '../helpers/fakeSession.ts';
import { connectPolkadex, mountApp, settle } from '../helpers/mountApp.tsx';
import { EvmBridge } from '../../src/bridge/evm.ts';
import { StatusClient } from '../../src/chain/statusClient.ts';
import { findDirection } from '../helpers/direction.ts';

beforeEach(() => { vi.spyOn(EvmBridge.prototype, 'nonce').mockResolvedValue(null); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const PASTED = encodeSs58(new Uint8Array(32).fill(9), hash);
const tracker = () => within(screen.getByRole('list', { name: t('route.tracker') })).getAllByRole('listitem').map((li) => li.textContent);
const names = { chain: 'Sepolia', network: 'Polkadex testnet', local: 'PDEX', remote: 'tUSDT' };
const leg = (key: string, state: string) => `${t(key as never, names)} ${t(`route.state.${state}` as never)}`;

test('the Swap screen names both routes; without the move capability they are disabled with the existing reason', async () => {
  const m = mountApp({ capable: false }); await settle(m);
  for (const route of ['buy', 'sell'] as const) {
    expect(guided(route).disabled).toBe(true);
    expect(described(guided(route))).toEqual([guidedLine[route], t('move.upgradeNote')]);
  }
  expect(screen.getByLabelText(/You pay/)).toBeTruthy();
});

test('guided choices follow their flags and need a configured bridge', async () => {
  const m = mountApp({ net: { ...TESTNET, features: { ...TESTNET.features, routeBuy: false } } }); await settle(m);
  expect(guided('buy').disabled).toBe(true); expect(guided('sell').disabled).toBe(false);
  cleanup();
  const n = mountApp({ net: { ...TESTNET, bridge: null, features: { ...TESTNET.features, moveIn: false, moveOut: false } } }); await settle(n);
  expect(screen.queryByRole('group', { name: 'What do you want to do?' })).toBeNull(); expect(screen.queryByRole('button', { name: t('move.across') })).toBeNull();
});

test('Buy runs the staged journey with one tracker: move in, then a separately reviewed swap', async () => {
  const m = mountApp(), user = userEvent.setup(); await settle(m);
  await user.click(guided('buy'));
  // The Move screen is a lazy chunk: wait for it rather than for a warm module cache.
  expect(await screen.findByRole('heading', { name: guidedTitle.buy })).toBeTruthy();
  expect(screen.getByText('Move tUSDT from Sepolia to Polkadex testnet. Then swap it for PDEX. You approve each step on its own. You get a quote when you review the swap. The price can still change.')).toBeTruthy();
  expect(screen.queryByText(t('move.separate'))).toBeNull();
  expect(screen.getByText('If the swap cannot start, your tokens stay in your wallet on Polkadex.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Send the other way/ })).toBeNull(); expect(screen.queryByLabelText(/^To (Sepolia|Polkadex testnet)$/)).toBeNull();
  expect(tracker()).toEqual([leg('route.leg.moveIn', 'active'), leg('route.leg.swapIn', 'todo')]);
  await connectPolkadex(user);
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: t('move.confirm') }));
  await act(async () => { await flush(); }); expect(m.send).toHaveBeenCalledOnce();
  m.sent.mockResolvedValue(COMMITMENT); vi.mocked(m.chain.delivered).mockResolvedValue(true);
  await user.click(screen.getByRole('button', { name: t('move.recheck') })); await act(async () => { await flush(); });
  // Delivered: a finished move offers no further check (audit UI-13).
  expect(screen.queryByRole('button', { name: t('move.recheck') })).toBeNull();
  expect(tracker()).toEqual([leg('route.leg.moveIn', 'done'), leg('route.leg.swapIn', 'active')]);
  expect(screen.queryByText(/You approve the move|Move tUSDT from Sepolia to Polkadex testnet\. Then/)).toBeNull();
  await user.click(screen.getByRole('button', { name: t('move.continueSwap') }));
  expect(screen.getByText(t('move.arrivedForSwap'))).toBeTruthy();
  expect(screen.getByText('Approve the swap on its own. The price can still change.')).toBeTruthy();
  expect(screen.queryByText(/You approve the move|Move tUSDT from Sepolia to Polkadex testnet\. Then/)).toBeNull();
  expect((screen.getByLabelText(/You pay/) as HTMLInputElement).value).toBe('1');
  await act(async () => { m.timers.runAll(); await flush(); });
  await user.click(screen.getByRole('button', { name: t('swap.review') }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: t('swap.confirm') }));
  await act(async () => { await flush(); });
  expect(screen.queryByText(t('route.buyApproval'))).toBeNull();
  expect(screen.queryByText(t('move.arrivedForSwap'))).toBeNull();
  const h = m.f.sent[0]!.h;
  await act(async () => { h.onSentBlock?.(10); h.onTxHash?.(`0x${'ab'.repeat(32)}`); h.emit({ type: 'finalized', blockHash: '0x01', outcome: { ok: true } }); await flush(); });
  expect(tracker()).toEqual([leg('route.leg.moveIn', 'done'), leg('route.leg.swapIn', 'done')]);
  expect(screen.queryByText(t('route.buyApproval'))).toBeNull();
  expect(screen.queryByText(t('move.arrivedForSwap'))).toBeNull();
  // Back at the form a new Buy can start, so its explanation and its recovery note are there again.
  await user.click(screen.getByRole('button', { name: t('move.back') }));
  expect(screen.getByRole('button', { name: t('move.review') })).toBeTruthy();
  expect(screen.getByText(t('route.buyIntro', names))).toBeTruthy();
  expect(screen.getByText(t('route.buyRecovery'))).toBeTruthy();
  await user.click(screen.getByRole('button', { name: t('move.local') }));
  expect(guided('buy').checked).toBe(false);
});

test('returning from local Swap keeps a pending Buy tracker and never queues Sell for later', async () => {
  const m = mountApp(), user = userEvent.setup(); await settle(m);
  const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
  await user.click(guided('buy'));
  await connectPolkadex(user);
  await user.click(button(t('move.connectEthereum')));
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.click(button(t('move.review')));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: t('move.confirm') }));
  await act(async () => { await flush(); });
  const move = m.services().move!, id = move.getSnapshot().record!.id;
  expect(move.pending()).toBe(true);
  const sell = guided('sell');
  expect(sell.disabled).toBe(true);
  expect(described(sell)).toEqual([guidedLine.sell, t('route.current')]);
  await user.click(sell);
  await user.click(button(t('move.local')));
  await user.click(button(t('move.across')));
  expect(guided('buy').checked).toBe(true);
  expect(screen.getByRole('heading', { name: guidedTitle.buy })).toBeTruthy();
  expect(tracker()).toEqual([leg('route.leg.moveIn', 'active'), leg('route.leg.swapIn', 'todo')]);
  expect(move.getSnapshot().record!.id).toBe(id);
  m.sent.mockResolvedValue(COMMITMENT); vi.mocked(m.chain.delivered).mockResolvedValue(true);
  await user.click(button(t('move.recheck'))); await act(async () => { await flush(); });
  expect(guided('sell').disabled).toBe(false);
  expect(move.getSnapshot().workspace.route).toBe('buy');
  expect(tracker()).toEqual([leg('route.leg.moveIn', 'done'), leg('route.leg.swapIn', 'active')]);
  expect(m.send).toHaveBeenCalledOnce();
});

test('Sell on testnet stages the swap and the move with two approvals', async () => {
  const m = mountApp(), user = userEvent.setup(); await settle(m);
  await user.click(guided('sell'));
  expect(await screen.findByText('Swap PDEX for tUSDT on Polkadex testnet. Then move the tUSDT to Sepolia.')).toBeTruthy();
  expect(await screen.findByRole('button', { name: t('move.startSwap') })).toBeTruthy();
  expect(tracker()).toEqual([leg('route.leg.swapOut', 'active'), leg('route.leg.moveOut', 'todo')]);
  expect(screen.getByLabelText(t('move.amount', { asset: 'PDEX' }))).toBeTruthy();
});

test('Sell with one approval shows a batch and then a separate delivery step', async () => {
  const user = userEvent.setup();
  const sellNet = { ...TESTNET, features: { ...TESTNET.features, sellAsOneApproval: true } };
  const n = mountApp({ net: sellNet, chain: { describeSell: () => '0x01', sellFee: async () => 1n, sendSell: vi.fn(() => ({ cancelWatch() {}, done: Promise.resolve() })) } });
  await settle(n);
  await user.click(guided('sell'));
  expect(await screen.findByRole('button', { name: t('move.sell.review') })).toBeTruthy();
  expect(tracker()).toEqual([leg('route.leg.sellOne', 'active'), 'Wait for the funds to reach Sepolia Next']);
});

test('J7: with no Polkadex wallet, Buy accepts a pasted address after an explicit "this is my address"', async () => {
  const m = mountApp({ polkadexWallet: false }), user = userEvent.setup(); await settle(m);
  await user.click(guided('buy'));
  expect(screen.getByText(t('move.pasteHint'))).toBeTruthy();
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.type(screen.getByLabelText(t('move.pasteRecipient')), 'es123');
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  expect(await screen.findByText(t('move.pastedInvalid'))).toBeTruthy();
  await user.clear(screen.getByLabelText(t('move.pasteRecipient'))); await user.type(screen.getByLabelText(t('move.pasteRecipient')), PASTED);
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText(PASTED)).toBeTruthy(); expect(within(dialog).getByText(t('move.pastedLabel'))).toBeTruthy();
  const confirm = within(dialog).getByRole('button', { name: t('move.confirm') }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  await user.click(within(dialog).getByRole('checkbox', { name: 'This is my Polkadex address. If I send tokens to the wrong address, I cannot get them back.' }));
  expect(confirm.disabled).toBe(false);
  await user.click(confirm); await act(async () => { await flush(); });
  expect(m.send).toHaveBeenCalledOnce();
  expect(screen.getByText(PASTED)).toBeTruthy();
});

test('a route paused by its own switch is disabled and points to Status; the other route and the Move tab stay open (M9 review M4)', async () => {
  // The route switch is the signed status file's (or a flag's); the Swap screen reads it without the controller.
  vi.spyOn(StatusClient.prototype, 'allows').mockImplementation((op) => op !== 'routeBuy');
  const m = mountApp(); await settle(m);
  expect(guided('buy').disabled).toBe(true);
  expect(guided('sell').disabled).toBe(false);
  expect((screen.getByRole('button', { name: t('move.across') }) as HTMLButtonElement).disabled).toBe(false);
  const status = screen.getByRole('link', { name: t('move.statusLink') });
  expect(status.getAttribute('href')).toBe('/status');
  expect(status.closest('details')).toBeNull();
});

// #225. The route and each of its steps are controlled independently.
const stepCases = [
  ['swap', false, false, true, true],
  ['moveIn', false, true, false, true],
  ['moveOut', true, false, true, false],
  ['routeBuy', false, true, true, true],
  ['routeSell', true, false, true, true],
] as const;
for (const origin of ['build', 'status'] as const) {
  test.each(stepCases)(`a closed ${origin} %s switch blocks only dependent routes`, async (feature, buy, sell, incoming, outgoing) => {
    if (origin === 'status') vi.spyOn(StatusClient.prototype, 'allows').mockImplementation(op => op !== feature);
    const net = origin === 'status' ? TESTNET : { ...TESTNET, features: { ...TESTNET.features, [feature]: false } };
    const m = mountApp({ net }); await settle(m);
    const { moveGate } = m.services();
    expect([moveGate.allowsRoute('in'), moveGate.allowsRoute('out')]).toEqual([buy, sell]);
    expect([moveGate.allows('in'), moveGate.allows('out')]).toEqual([incoming, outgoing]);
    const user = userEvent.setup();
    for (const [route, open] of [['buy', buy], ['sell', sell]] as const) {
      expect(guided(route).disabled).toBe(!open);
      if (!open) await user.click(guided(route));
    }
    expect(m.services().move).toBeNull();
    expect(m.send).not.toHaveBeenCalled();
    expect(m.chain.send).not.toHaveBeenCalled();
  });
}

test('a missing swap runtime capability disables both combined journeys while preserving direct moves', async () => {
  const m = mountApp({ capabilities: { swap: { ok: false, reason: 'missing' } } }); await settle(m);
  const issue = screen.getByText(t('swap.unavailable.main')).closest<HTMLElement>('[role="status"]')!;
  expect(within(issue).getByText('See Status.')).toBeTruthy();
  expect((screen.getByRole('button', { name: t('swap.review') }) as HTMLButtonElement).disabled).toBe(true);
  captureStage('swapUnavailable');
  const { moveGate } = m.services();
  for (const direction of ['in', 'out'] as const) {
    expect(moveGate.allowsRoute(direction)).toBe(false);
    expect(moveGate.allows(direction)).toBe(true);
  }
  expect(screen.getByRole('link', { name: t('move.statusLink') }).getAttribute('href')).toBe('/status');
});

test('a route already selected reads a new pause on either leg through the same controller', async () => {
  let paused = '';
  vi.spyOn(StatusClient.prototype, 'allows').mockImplementation(op => op !== paused);
  const m = mountApp(); await settle(m);
  await userEvent.setup().click(guided('buy'));
  await screen.findByRole('heading', { name: guidedTitle.buy });
  const move = m.services().move!;
  expect(move.allowsRoute('in')).toBe(true);
  for (paused of ['swap', 'moveIn', 'routeBuy']) expect(move.allowsRoute('in')).toBe(false);
  paused = '';
  expect(move.allowsRoute('in')).toBe(true);
  expect(m.services().move).toBe(move);
  expect(m.send).not.toHaveBeenCalled();
});

test.each([
  { capable: false },
  { capabilities: { signing: { ok: false as const, reason: 'runtime.approvalsUnavailable' } } },
])('the controller gate also refuses unavailable runtime support %#', async options => {
  const m = mountApp(options); await settle(m);
  expect(m.services().moveGate.allowsRoute('in')).toBe(false);
  expect(m.services().moveGate.allowsRoute('out')).toBe(false);
});

test.each([
  ['moveIn', 'buy', 'You cannot send tokens in this direction right now.'],
  ['moveOut', 'sell', 'You cannot send tokens in this direction right now.'],
  ['routeBuy', 'buy', 'You cannot pair this move with this swap right now.'],
  ['routeSell', 'sell', 'You cannot pair this move with this swap right now.'],
  ['swap', 'buy', 'You cannot swap on Polkadex right now.'],
] as const)('a closed %s step is explained on the affected choice', async (feature, route, reason) => {
  vi.spyOn(StatusClient.prototype, 'allows').mockImplementation(op => op !== feature);
  const m = mountApp(); await settle(m);
  const button = guided(route);
  expect(button.hasAttribute('disabled')).toBe(true);
  expect(described(button)).toEqual([guidedLine[route], `Closed. ${reason}`]);
  // The reason stands in the choice itself: a control that is off cannot take focus to read it out.
  expect(button.closest('label')!.textContent).toContain(`Closed. ${reason}`);
  const other = route === 'buy' ? 'sell' : 'buy';
  if (feature !== 'swap') {
    expect(described(guided(other))).toEqual([guidedLine[other]]);
    expect(guided(other).closest('label')!.textContent).not.toContain('Closed.');
  }
});

test('no approvals on Polkadex: both choices say that, also when a pair is closed too', async () => {
  vi.spyOn(StatusClient.prototype, 'allows').mockImplementation(op => op !== 'moveIn');
  const m = mountApp({ capabilities: { signing: { ok: false, reason: 'runtime.approvalsUnavailable' } } }); await settle(m);
  for (const route of ['buy', 'sell'] as const) {
    expect(guided(route).disabled).toBe(true);
    expect(described(guided(route))).toEqual([guidedLine[route], 'Closed. You cannot approve on Polkadex right now.']);
  }
});

test('a held choice shows the shared message once, in place of the hint, and no closed reason', async () => {
  vi.spyOn(StatusClient.prototype, 'allows').mockImplementation(op => op !== 'routeBuy');
  const m = mountApp(), user = userEvent.setup(); await settle(m);
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  await findDirection();
  vi.spyOn(m.services().move!, 'canChooseRoute').mockReturnValue(false);
  await user.click(screen.getByRole('button', { name: t('move.local') }));
  const choices = screen.getByRole('group', { name: 'What do you want to do?' });
  expect(within(choices).getAllByText(t('route.current'))).toHaveLength(1);
  expect(within(choices).queryByText(t('route.linked'))).toBeNull();
  expect(choices.hasAttribute('aria-describedby')).toBe(false);
  expect(choices.textContent).not.toContain('Closed.');
  for (const route of ['buy', 'sell'] as const) expect(described(guided(route))).toEqual([guidedLine[route], t('route.current')]);
});

test('a pause after render prevents starting a stale route by keyboard', async () => {
  let paused = false;
  vi.spyOn(StatusClient.prototype, 'allows').mockImplementation(op => !paused || op !== 'routeBuy');
  const m = mountApp(); await settle(m);
  const buy = guided('buy');
  expect(buy.disabled).toBe(false);
  buy.focus(); paused = true;
  await userEvent.setup().keyboard(' ');
  expect(buy.checked).toBe(false);
  expect(buy.disabled).toBe(true);
  expect(m.services().move).toBeNull();
  expect(m.send).not.toHaveBeenCalled();
  expect(m.chain.send).not.toHaveBeenCalled();
});

test('a journey held after render keeps the current local form on activation', async () => {
  const m = mountApp(), user = userEvent.setup(); await settle(m);
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  await findDirection();
  const local = screen.getByRole('button', { name: t('move.local') });
  await user.click(local);
  const buy = guided('buy');
  expect(buy.disabled).toBe(false);
  vi.spyOn(m.services().move!, 'canChooseRoute').mockImplementation(route => route !== 'buy');
  await user.click(buy);
  expect(local.getAttribute('aria-pressed')).toBe('true');
  expect(buy.disabled).toBe(true);
  expect(described(buy)).toEqual([guidedLine.buy, t('route.current')]);
  expect(m.services().move!.getSnapshot().workspace.route).toBeNull();
  expect(m.send).not.toHaveBeenCalled();
  expect(m.chain.send).not.toHaveBeenCalled();
});

test('one choice starts its route, and switching clears the previous amount without sending', async () => {
  const m = mountApp(), user = userEvent.setup(); await settle(m);
  const choices = screen.getByRole('group', { name: 'What do you want to do?' });
  expect(described(choices)).toEqual(['If you switch, the app clears the amount you typed.']);
  expect(within(choices).getAllByRole('radio')).toEqual([guided('buy'), guided('sell')]);
  for (const route of ['buy', 'sell'] as const) {
    expect(described(guided(route))).toEqual([guidedLine[route]]);
    expect(guided(route).closest('label')!.textContent).toContain(guidedLine[route]);
  }
  expect(screen.queryByRole('button', { name: /^Buy PDEX/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Sell PDEX/ })).toBeNull();
  expect(screen.getAllByRole('radio').every(input => !(input as HTMLInputElement).checked)).toBe(true);
  await user.click(screen.getByText(guidedLine.buy));
  await screen.findByRole('heading', { name: guidedTitle.buy });
  expect(guided('buy').checked).toBe(true);
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '15');
  await user.click(guided('sell'));
  expect(guided('sell').checked).toBe(true);
  expect(guided('buy').checked).toBe(false);
  expect(m.services().move!.getSnapshot()).toMatchObject({
    form: { text: '', direction: 'out', asset: 'USDT' }, workspace: { route: 'sell', swapFirst: true },
  });
  expect(m.send).not.toHaveBeenCalled();
  expect(m.chain.send).not.toHaveBeenCalled();
});

test('the picker uses configured display names without changing route identity', async () => {
  const net = { ...TESTNET, label: 'Local chain', bridge: { ...TESTNET.bridge!, chainName: 'Remote chain' },
    assets: { ...TESTNET.assets, USDT: { ...TESTNET.assets.USDT!, symbol: 'USD' } } };
  const m = mountApp({ net }); await settle(m);
  expect(described(guided('buy'))).toEqual(['Pay USD on Remote chain. Get PDEX on Local chain.']);
  expect(described(guided('sell'))).toEqual(['Pay PDEX on Local chain. Get USD on Remote chain.']);
  await userEvent.setup().click(guided('buy'));
  expect(guided('buy').checked).toBe(true);
  await screen.findByRole('heading', { name: 'Buy PDEX with USD on Remote chain' });
  expect(screen.getByText('Move USD from Remote chain to Local chain. Then swap it for PDEX. You approve each step on its own. You get a quote when you review the swap. The price can still change.')).toBeTruthy();
  expect(tracker()).toEqual(['Move USD from Remote chain to Local chain Now', 'Swap USD for PDEX on Local chain Next']);
  expect(m.services().move!.getSnapshot().form.asset).toBe('USDT');
  await userEvent.setup().click(guided('sell'));
  await screen.findByRole('heading', { name: 'Sell PDEX for USD on Remote chain' });
  expect(screen.getByText('Swap PDEX for USD on Local chain. Then move the USD to Remote chain.')).toBeTruthy();
  expect(tracker()).toEqual(['Swap PDEX for USD on Local chain Now', 'Move USD to Remote chain Next']);
});

test.each([
  ['reconnecting', 'Connect to Polkadex testnet before you move tokens.'],
  ['offline', 'Connect to Polkadex testnet before you move tokens.'],
  ['connecting', 'We are connecting to Polkadex testnet.'],
  ['wrong-network', 'This is the wrong network. We need Polkadex testnet.'],
] as const)('disabled Move and guided routes explain %s and restore the upgrade reason only once connected', async (state, expected) => {
  const m = mountApp({ capable: false }); await settle(m);
  const across = screen.getByRole('button', { name: t('move.across') }) as HTMLButtonElement;
  const controls = [across, guided('buy'), guided('sell')];
  const reasons = () => controls.map(control => {
    expect(control.disabled).toBe(true);
    return described(control).at(-1);
  });
  await act(async () => { m.f.setState(state); await flush(); });
  expect.soft(reasons()).toEqual(controls.map(() => expected));
  await act(async () => { m.f.setState('connected'); await flush(); });
  expect(reasons()).toEqual(controls.map(() => t('move.upgradeNote')));
  expect(m.chain.route).not.toHaveBeenCalled();
  expect(m.chain.send).not.toHaveBeenCalled();
});

test('in the running app Status says all is open only once the pool was read, and stops saying it when the connection goes', async () => {
  const m = mountApp({ path: '/status' });
  await act(async () => { await flush(); });
  const line = () => document.querySelector('.status-now')!.textContent;
  expect(line()).toBe(t('status.now.checking'));
  await settle(m); await settle(m);
  expect(line()).toBe(t('status.now.open'));
  await act(async () => { m.f.setState('offline'); await flush(); });
  expect(line()).toBe(t('status.now.offline'));
});
