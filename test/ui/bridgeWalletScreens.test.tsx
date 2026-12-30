// @vitest-environment happy-dom
// The Move screen's Ethereum wallet (M4): EIP-6963 picker with several
// wallets each signing with its own provider, the switch prompt, a wallet
// that moves to another network mid-flow, Disconnect, and the phone message
// when the app browser has no Ethereum wallet (J7).

import { MoveController } from '../../src/features/bridge/controller.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { appRoutes } from '../../src/App.tsx';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { t } from '../../src/copy/en.ts';
import { EvmBridge } from '../../src/bridge/evm.ts';
import type { BridgeChain, Route } from '../../src/bridge/polkadex.ts';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { ANNOUNCE } from '../../src/wallets/eip6963.ts';
import { fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';

const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const ALICE = encodeSs58(new Uint8Array(32).fill(7), hash), ETH = `0x${'11'.repeat(20)}`, ETH2 = `0x${'12'.repeat(20)}`, CONTRACT: string = SEPOLIA.tokens.USDT;
const route: Route = { asset: 'USDT', assetId: '777001', contract: CONTRACT, localDecimals: 6, evmDecimals: 6, tokenFee: 100000n, collector: encodeSs58(new Uint8Array(32).fill(8), hash), spec: 394 };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148';
const SVG = 'data:image/svg+xml;base64,PHN2Zy8+';
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

function evmProvider(account: string, start = '0xaa36a7') {
  let chain = start;
  const handlers = new Map<string, (x: unknown) => void>();
  const p = {
    request: vi.fn(async ({ method }: { method: string; params?: unknown[] }) => {
      if (method === 'eth_chainId') return chain;
      if (method === 'wallet_switchEthereumChain') { chain = '0xaa36a7'; return null; }
      return [account];
    }),
    on: (n: string, cb: (x: unknown) => void) => { handlers.set(n, cb); },
    removeListener: (n: string) => { handlers.delete(n); },
    move: (c: string) => { chain = c; handlers.get('chainChanged')?.(c); },
    handlers,
  };
  return p;
}

function mount(o: { announce?: Array<{ uuid: string; name: string; rdns: string; icon?: string; provider: unknown }>; late?: boolean; ethereum?: unknown; ua?: string } = {}) {
  const f = fakeSession(), timers = manualTimers(), storage = memoryStorage();
  const chain: BridgeChain = {
    ready: () => true, route: vi.fn(async () => route), describe: () => '0x4800', fee: async () => 1000n, head: async () => 10,
    source: async () => ({ state: 'pending' }), delivered: vi.fn(async () => false), send: vi.fn(() => ({ cancelWatch() {}, done: Promise.resolve() })),
  };
  vi.spyOn(EvmBridge.prototype, 'checkRoute').mockResolvedValue(CONTRACT);
  vi.spyOn(EvmBridge.prototype, 'sent').mockResolvedValue(null);
  const listeners = new Set<(e: unknown) => void>();
  const requested: string[] = [];
  const win = {
    injectedWeb3: { 'polkadot-js': { enable: async () => ({ signer: {}, accounts: { get: async () => [{ address: ALICE, name: 'Alice' }] } }) } },
    ...(o.ethereum ? { ethereum: o.ethereum } : {}),
    ...(o.ua ? { navigator: { userAgent: o.ua, maxTouchPoints: 5 } } : {}),
    addEventListener: (type: string, fn: (e: unknown) => void) => { if (type === ANNOUNCE) listeners.add(fn); },
    removeEventListener: (type: string, fn: (e: unknown) => void) => { if (type === ANNOUNCE) listeners.delete(fn); },
    dispatchEvent: (e: { type: string }) => {
      requested.push(e.type);
      const announce = () => { for (const a of o.announce ?? []) for (const fn of listeners) fn({ detail: { info: { uuid: a.uuid, name: a.name, rdns: a.rdns, icon: a.icon ?? '' }, provider: a.provider } }); };
      if (o.late) void Promise.resolve().then(announce); else announce(); // some wallets answer a moment after the request
      return true;
    },
  };
  const routes = appRoutes({ net: TESTNET, build: { version: 'test', commit: 'abc', network: 'polkadex-testnet' }, pathGateway: false, configOk: true,
    factories: { connect: async () => ({ ...f.session, bridge: chain }), loadHash: async () => hash, win, storage, ...timers, now: () => 1000, random: () => 0.5, randomId: () => 'abcd1234',
      makeEvent: (type: string) => ({ type }) } });
  const router = createMemoryRouter(routes, { initialEntries: ['/'] });
  render(<RouterProvider router={router} />);
  return { f, listeners, requested };
}
async function openMove(m: ReturnType<typeof mount>, user: ReturnType<typeof userEvent.setup>) {
  await act(async () => { await flush(); });
  await act(async () => { m.f.emitHead(10); await flush(); });
  await user.click(screen.getByRole('button', { name: t('move.across') }));
}

function moveCard() {
  return within(document.querySelector('.move-card')!);
}

test('two announced wallets: a picker with their names and icons; the chosen one is asked, the other is not', async () => {
  const mm = evmProvider(ETH), rabby = evmProvider(ETH2);
  const m = mount({ announce: [{ uuid: 'r', name: 'Rabby', rdns: 'io.rabby', provider: rabby, icon: SVG }, { uuid: 'm', name: 'MetaMask', rdns: 'io.metamask', provider: mm }],
    ethereum: evmProvider('0xdead') });
  const user = userEvent.setup(); await openMove(m, user);
  await waitFor(() => expect(m.requested).toContain('eip6963:requestProvider')); // the store starts in an effect
  expect(screen.getByText(t('move.chainPrompt', { chain: 'Sepolia' }))).toBeTruthy();
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  const picker = screen.getByRole('group', { name: t('move.chooseEthereum') });
  const list = within(picker).getByRole('listbox', { name: t('move.chooseEthereum') });
  const names = within(list).getAllByRole('option').map((b) => b.textContent);
  expect(names).toEqual(['MetaMask', 'Rabby']);
  expect(within(picker).getByRole('button', { name: t('wallet.close') })).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(within(list).getAllByRole('option')[0])); // focus moves to the list in an effect
  await user.keyboard('{ArrowDown}'); expect(document.activeElement).toBe(within(list).getAllByRole('option')[1]);
  await user.keyboard('{ArrowDown}'); expect(document.activeElement).toBe(within(list).getAllByRole('option')[0]); // wraps
  expect(picker.querySelectorAll('img')).toHaveLength(1);
  await user.click(within(picker).getByRole('option', { name: 'Rabby' })); await act(async () => { await flush(); });
  expect(rabby.request).toHaveBeenCalledWith({ method: 'eth_requestAccounts' });
  expect(mm.request).not.toHaveBeenCalled();
  expect(screen.getByText(ETH2)).toBeTruthy();
  expect(screen.queryByRole('group', { name: t('move.chooseEthereum') })).toBeNull();
  const relink = moveCard().getByRole('button', { name: t('wallet.connectWallet') });
  relink.focus();
  await user.keyboard('{Enter}');
  await screen.findByRole('listbox', { name: t('move.chooseEthereum') });
  await user.keyboard('{Escape}');
  expect(document.activeElement).toBe(relink);
  expect(screen.getByText(ETH2)).toBeTruthy();
  expect(mm.request).not.toHaveBeenCalled();
  // The picker can also be closed without choosing.
  await user.click(moveCard().getByRole('button', { name: t('wallet.connectWallet') }));
  await user.click(within(screen.getByRole('group', { name: t('move.chooseEthereum') })).getByRole('button', { name: t('wallet.close') }));
  expect(screen.queryByRole('group', { name: t('move.chooseEthereum') })).toBeNull();
});

test('wallets that announce a moment after the request win over window.ethereum: the picker opens, the legacy wallet is not used', async () => {
  const mm = evmProvider(ETH), rabby = evmProvider(ETH2), legacy = evmProvider('0xdead');
  const m = mount({ late: true, announce: [{ uuid: 'r', name: 'Rabby', rdns: 'io.rabby', provider: rabby }, { uuid: 'm', name: 'MetaMask', rdns: 'io.metamask', provider: mm }], ethereum: legacy });
  const user = userEvent.setup(); await openMove(m, user);
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  const list = await screen.findByRole('listbox', { name: t('move.chooseEthereum') });
  expect(within(list).getAllByRole('option').map((b) => b.textContent)).toEqual(['MetaMask', 'Rabby']);
  expect(legacy.request).not.toHaveBeenCalledWith({ method: 'eth_requestAccounts' });
});

test('a wallet on another network mid-flow: the switch button puts it back; Disconnect forgets it', async () => {
  const mm = evmProvider(ETH);
  const m = mount({ announce: [{ uuid: 'm', name: 'MetaMask', rdns: 'io.metamask', provider: mm }] });
  const user = userEvent.setup(); await openMove(m, user);
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') })); await act(async () => { await flush(); });
  expect(moveCard().getByRole('button', { name: t('wallet.connectWallet') })).toBeTruthy();
  await act(async () => { mm.move('0x1'); await flush(); });
  expect(screen.getByText(t('move.wrongNetwork', { chain: 'Sepolia' }))).toBeTruthy();
  await user.click(screen.getByRole('button', { name: t('move.switchChain', { chain: 'Sepolia' }) })); await act(async () => { await flush(); });
  expect(mm.request).toHaveBeenCalledWith({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0xaa36a7' }] });
  expect(screen.queryByRole('button', { name: t('move.switchChain', { chain: 'Sepolia' }) })).toBeNull();
  await user.click(screen.getByRole('button', { name: t('move.disconnectEthereum') }));
  expect(screen.getByRole('button', { name: t('move.connectEthereum') })).toBeTruthy();
  expect(mm.handlers.size).toBe(0);
});

test('an unnamed legacy wallet is shown as a browser wallet; a declined switch names the network', async () => {
  const connect = vi.spyOn(MoveController.prototype, 'connect');
  const legacy = evmProvider(ETH, '0x1');
  legacy.request.mockImplementation(async ({ method }) => {
    if (method === 'eth_chainId') return '0x1';
    if (method === 'wallet_switchEthereumChain') throw { code: 4001 };
    return [ETH];
  });
  const other = evmProvider(ETH2);
  const m = mount({ ethereum: legacy });
  const user = userEvent.setup(); await openMove(m, user);
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') })); await act(async () => { await flush(); });
  expect(screen.getByText(t('move.switchRejected', { chain: 'Sepolia' }))).toBeTruthy();
  expect(connect).toHaveBeenCalledWith(legacy, 'Wallet in this browser');
  // Once both providers announce, the picker uses their own names.
  m.listeners.forEach((fn) => fn({ detail: { info: { uuid: 'o', name: 'Other', rdns: 'x.other', icon: '' }, provider: other } }));
  m.listeners.forEach((fn) => fn({ detail: { info: { uuid: 'l', name: 'Legacy', rdns: 'x.legacy', icon: '' }, provider: legacy } }));
  await act(async () => { await flush(); });
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  const picker = within(screen.getByRole('group', { name: t('move.chooseEthereum') }));
  expect(picker.getByRole('option', { name: 'Other' })).toBeTruthy();
  expect(picker.getByRole('option', { name: 'Legacy' })).toBeTruthy();
});

test.each(['in', 'out'])('on a phone without an Ethereum wallet, explain where to connect for a move %s', async direction => {
  const m = mount({ ua: IPHONE });
  const user = userEvent.setup(); await openMove(m, user);
  await user.selectOptions(await screen.findByLabelText(t('move.direction')), direction);
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  expect(screen.getByText(t('move.noEvmWallet'))).toBeTruthy();
  expect(screen.getByText('This browser has no Ethereum wallet. Open this page in the browser inside your Ethereum wallet app. Or use a computer.')).toBeTruthy();
});

test('on a computer with no Ethereum wallet, no phone advice is shown', async () => {
  const m = mount();
  const user = userEvent.setup(); await openMove(m, user);
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  expect(screen.getByText(t('move.noEvmWallet'))).toBeTruthy();
  expect(screen.queryByText(t('move.noEvmWalletPhone'))).toBeNull();
});

test.each(['Escape', 'Close'])('%s dismisses Ethereum wallet choices and restores the connection trigger without provider requests', async (action) => {
  const a = evmProvider(ETH), b = evmProvider(ETH2);
  const m = mount({ announce: [
    { uuid: 'a', name: 'Alpha', rdns: 'app.alpha', provider: a },
    { uuid: 'b', name: 'Beta', rdns: 'app.beta', provider: b },
  ] });
  const user = userEvent.setup(); await openMove(m, user);
  const trigger = screen.getByRole('button', { name: t('move.connectEthereum') });
  await user.click(trigger); const picker = await screen.findByRole('group', { name: t('move.chooseEthereum') });
  await user.keyboard('{ArrowDown}');
  if (action === 'Escape') await user.keyboard('{Escape}');
  else await user.click(within(picker).getByRole('button', { name: t('wallet.close') }));
  expect(screen.queryByRole('group', { name: t('move.chooseEthereum') })).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(a.request).not.toHaveBeenCalled(); expect(b.request).not.toHaveBeenCalled(); expect(m.f.sent).toHaveLength(0);
  await user.keyboard('{Enter}'); const reopened = await screen.findByRole('group', { name: t('move.chooseEthereum') });
  expect(document.activeElement).toBe(within(reopened).getByRole('option', { name: 'Alpha' }));
});

test('the Ethereum connection trigger exposes its expanded chooser relationship', async () => {
  const m = mount({ announce: [
    { uuid: 'a', name: 'Alpha', rdns: 'app.alpha', provider: evmProvider(ETH) },
    { uuid: 'b', name: 'Beta', rdns: 'app.beta', provider: evmProvider(ETH2) },
  ] });
  const user = userEvent.setup(); await openMove(m, user);
  const trigger = screen.getByRole('button', { name: t('move.connectEthereum') });
  expect(trigger.getAttribute('aria-expanded')).toBe('false'); await user.click(trigger);
  const picker = await screen.findByRole('group', { name: t('move.chooseEthereum') });
  expect(trigger.getAttribute('aria-expanded')).toBe('true'); expect(trigger.getAttribute('aria-controls')).toBe(picker.id);
  await user.keyboard('{Escape}'); expect(trigger.getAttribute('aria-expanded')).toBe('false');
});

test('leaving Other Networks cancels deferred discovery before it can request an Ethereum account', async () => {
  const provider = evmProvider(ETH), m = mount({ ethereum: provider });
  const user = userEvent.setup(); await openMove(m, user); vi.useFakeTimers();
  fireEvent.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  fireEvent.click(screen.getByRole('button', { name: t('move.local') }));
  await act(async () => { await vi.runAllTimersAsync(); });
  expect(provider.request).not.toHaveBeenCalled(); expect(m.f.sent).toHaveLength(0);
});

test('rapid connection clicks perform one discovery request and allow a fresh request after cancellation', async () => {
  const provider = evmProvider(ETH), m = mount({ ethereum: provider });
  const user = userEvent.setup(); await openMove(m, user); vi.useFakeTimers();
  const before = m.requested.length, trigger = screen.getByRole('button', { name: t('move.connectEthereum') });
  fireEvent.click(trigger); fireEvent.click(trigger); fireEvent.click(trigger);
  expect(m.requested.length - before).toBe(1);
  fireEvent.click(screen.getByRole('button', { name: t('move.local') }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('move.across') })); await vi.runAllTimersAsync(); });
  fireEvent.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  await act(async () => { await vi.runAllTimersAsync(); });
  expect(provider.request.mock.calls.filter(([arg]) => arg.method === 'eth_requestAccounts')).toHaveLength(1);
});

test('leaving a multiple-wallet discovery clears its pending timer', async () => {
  const a = evmProvider(ETH), b = evmProvider(ETH2);
  const m = mount({ announce: [{ uuid: 'a', name: 'Alpha', rdns: 'app.alpha', provider: a }, { uuid: 'b', name: 'Beta', rdns: 'app.beta', provider: b }] });
  const user = userEvent.setup(); await openMove(m, user); vi.useFakeTimers();
  fireEvent.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  expect(vi.getTimerCount()).toBe(1);
  fireEvent.click(screen.getByRole('button', { name: t('move.local') }));
  expect(vi.getTimerCount()).toBe(0);
  expect(a.request).not.toHaveBeenCalled(); expect(b.request).not.toHaveBeenCalled();
});

test.each(['forward', 'backward', 'pointer'] as const)('%s departure dismisses Ethereum choices without selecting a provider or stealing focus', async (kind) => {
  const a = evmProvider(ETH), b = evmProvider(ETH2);
  const m = mount({ announce: [{ uuid: 'a', name: 'Alpha', rdns: 'app.alpha', provider: a }, { uuid: 'b', name: 'Beta', rdns: 'app.beta', provider: b }] });
  const user = userEvent.setup(); await openMove(m, user);
  const trigger = screen.getByRole('button', { name: t('move.connectEthereum') }); await user.click(trigger);
  const picker = await screen.findByRole('group', { name: t('move.chooseEthereum') });
  if (kind === 'forward') {
    within(picker).getByRole('button', { name: t('wallet.close') }).focus(); await user.tab();
  } else if (kind === 'backward') {
    await user.tab({ shift: true }); expect(document.activeElement).toBe(trigger);
    expect(screen.queryByRole('group', { name: t('move.chooseEthereum') })).not.toBeNull();
    await user.tab({ shift: true });
  } else await user.click(screen.getByPlaceholderText('0.00'));
  const destination = document.activeElement;
  expect(destination).not.toBe(document.body); expect(destination).not.toBe(trigger); expect(picker.contains(destination)).toBe(false);
  expect(screen.queryByRole('group', { name: t('move.chooseEthereum') })).toBeNull();
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(a.request).not.toHaveBeenCalled(); expect(b.request).not.toHaveBeenCalled(); expect(m.f.sent).toHaveLength(0);
  await user.click(trigger); const reopened = await screen.findByRole('group', { name: t('move.chooseEthereum') });
  expect(document.activeElement).toBe(within(reopened).getByRole('option', { name: 'Alpha' }));
});

test('a later Ethereum wallet announcement preserves the navigated choice without requesting accounts', async () => {
  const a = evmProvider(ETH), b = evmProvider(ETH2), c = evmProvider(ETH);
  const m = mount({ announce: [{ uuid: 'a', name: 'Alpha', rdns: 'app.alpha', provider: a }, { uuid: 'b', name: 'Beta', rdns: 'app.beta', provider: b }] });
  const user = userEvent.setup(); await openMove(m, user);
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  const picker = await screen.findByRole('group', { name: t('move.chooseEthereum') }); await user.keyboard('{ArrowDown}');
  const beta = within(picker).getByRole('option', { name: 'Beta' }); expect(document.activeElement).toBe(beta);
  act(() => { m.listeners.forEach((fn) => fn({ detail: { info: { uuid: 'c', name: 'Gamma', rdns: 'app.gamma', icon: '' }, provider: c } })); });
  expect(within(picker).getByRole('option', { name: 'Gamma' })).toBeTruthy();
  expect(document.activeElement).toBe(beta); expect(beta.tabIndex).toBe(0);
  expect(within(picker).getAllByRole('option').filter((option) => option.tabIndex === 0)).toEqual([beta]);
  expect(a.request).not.toHaveBeenCalled(); expect(b.request).not.toHaveBeenCalled(); expect(c.request).not.toHaveBeenCalled();
});

test('composition Escape keeps Ethereum choices open without requesting a wallet', async () => {
  const a = evmProvider(ETH), b = evmProvider(ETH2);
  const m = mount({ announce: [{ uuid: 'a', name: 'Alpha', rdns: 'app.alpha', provider: a }, { uuid: 'b', name: 'Beta', rdns: 'app.beta', provider: b }] });
  const user = userEvent.setup(); await openMove(m, user); const trigger = screen.getByRole('button', { name: t('move.connectEthereum') }); await user.click(trigger);
  const panel = await screen.findByRole('group', { name: t('move.chooseEthereum') }); const option = within(panel).getByRole('option', { name: 'Alpha' });
  const event = new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true }); fireEvent(option, event);
  expect(event.defaultPrevented).toBe(false); expect(screen.queryByRole('group', { name: t('move.chooseEthereum') })).toBe(panel);
  expect(document.activeElement).toBe(option); expect(a.request).not.toHaveBeenCalled(); expect(b.request).not.toHaveBeenCalled();
  await user.keyboard('{Escape}'); expect(screen.queryByRole('group', { name: t('move.chooseEthereum') })).toBeNull(); expect(document.activeElement).toBe(trigger);
});

test('direct transfer sends the Ethereum picker back to the main action without asking either provider', async () => {
  const mm = evmProvider(ETH), rabby = evmProvider(ETH2);
  const m = mount({ announce: [{ uuid: 'r', name: 'Rabby', rdns: 'io.rabby', provider: rabby }, { uuid: 'm', name: 'MetaMask', rdns: 'io.metamask', provider: mm }] });
  const user = userEvent.setup(); await openMove(m, user);
  fireEvent.change(await screen.findByLabelText(t('move.pasteRecipient')), { target: { value: ALICE } });
  await user.type(screen.getByLabelText(/^Amount of/), '1');
  const action = screen.getByRole('button', { name: 'Connect Ethereum to send' });
  await user.click(action);
  const picker = await screen.findByRole('listbox', { name: t('move.chooseEthereum') });
  expect(picker.contains(document.activeElement)).toBe(true);
  await user.keyboard('{Escape}');
  expect(document.activeElement === action).toBe(true);
  expect(mm.request).not.toHaveBeenCalled(); expect(rabby.request).not.toHaveBeenCalled();
});

test('editing a direct amount invalidates a pending Ethereum wallet choice', async () => {
  const mm = evmProvider(ETH), rabby = evmProvider(ETH2);
  const m = mount({ announce: [{ uuid: 'r', name: 'Rabby', rdns: 'io.rabby', provider: rabby }, { uuid: 'm', name: 'MetaMask', rdns: 'io.metamask', provider: mm }] });
  const user = userEvent.setup(); await openMove(m, user);
  fireEvent.change(await screen.findByLabelText(t('move.pasteRecipient')), { target: { value: ALICE } });
  const amount = screen.getByLabelText(/^Amount of/);
  await user.type(amount, '1');
  const action = screen.getByRole('button', { name: 'Connect Ethereum to send' });
  await user.click(action);
  const picker = await screen.findByRole('listbox', { name: t('move.chooseEthereum') });
  expect(action.getAttribute('aria-controls')).toBe(picker.parentElement!.id);
  expect(action.getAttribute('aria-expanded')).toBe('true');
  fireEvent.change(amount, { target: { value: '0' } });
  await user.click(within(picker).getByRole('option', { name: 'MetaMask' }));
  expect(mm.request).not.toHaveBeenCalled(); expect(rabby.request).not.toHaveBeenCalled();
});

test.each(['before', 'during'] as const)('a wrong sender chain %s wallet selection blocks the destination prompt', async when => {
  const mm = evmProvider(ETH), m = mount({ ethereum: mm });
  const user = userEvent.setup(); await openMove(m, user);
  await user.click(await screen.findByRole('button', { name: t('move.connectEthereum') }));
  await moveCard().findByRole('button', { name: t('wallet.connectWallet') });
  await user.type(screen.getByLabelText(/^Amount of/), '1');
  if (when === 'before') act(() => mm.move('0x1'));
  await user.click(screen.getByRole('button', { name: 'Connect Polkadex to receive' }));
  if (when === 'during') {
    const access = await screen.findByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) });
    act(() => mm.move('0x1'));
    await user.click(access);
  }
  expect(document.querySelector('.wallet-panel')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(moveCard().getByRole('button', { name: t('wallet.connectWallet') })).toBeTruthy();
  expect(screen.getByText(t('move.wrongNetwork', { chain: 'Sepolia' }))).toBeTruthy();
});

test('tabbing from the Ethereum list back to the direct action closes the picker and permits reopening', async () => {
  const m = mount({ announce: [{ uuid: 'r', name: 'Rabby', rdns: 'io.rabby', provider: evmProvider(ETH) }, { uuid: 'm', name: 'MetaMask', rdns: 'io.metamask', provider: evmProvider(ETH2) }] });
  const user = userEvent.setup(); await openMove(m, user);
  fireEvent.change(await screen.findByLabelText(t('move.pasteRecipient')), { target: { value: ALICE } });
  await user.type(screen.getByLabelText(/^Amount of/), '1');
  const action = screen.getByRole('button', { name: 'Connect Ethereum to send' });
  await user.click(action);
  const list = await screen.findByRole('listbox');
  await user.tab(); await user.tab();
  expect(document.activeElement === action).toBe(true);
  expect(list.isConnected).toBe(false);
  await user.keyboard('{Enter}');
  expect((await screen.findByRole('listbox')).contains(document.activeElement)).toBe(true);
});

test('runtime change during discovery cannot open stale Ethereum options', async () => {
  const m = mount({ announce: [{ uuid: 'r', name: 'Rabby', rdns: 'io.rabby', provider: evmProvider(ETH) }, { uuid: 'm', name: 'MetaMask', rdns: 'io.metamask', provider: evmProvider(ETH2) }] });
  const user = userEvent.setup(); await openMove(m, user);
  fireEvent.change(await screen.findByLabelText(t('move.pasteRecipient')), { target: { value: ALICE } });
  await user.type(screen.getByLabelText(/^Amount of/), '1');
  const action = screen.getByRole('button', { name: 'Connect Ethereum to send' });
  const before = m.requested.length;
  vi.useFakeTimers();
  await act(async () => { fireEvent.click(action); });
  expect(m.requested.length).toBe(before + 1);
  act(() => m.f.upgrade());
  await act(async () => { await vi.runAllTimersAsync(); });
  expect(screen.queryByRole('listbox')).toBeNull();
});

test('a connected contract cannot be the outgoing destination when requesting a sender', async () => {
  const m = mount({ ethereum: evmProvider(CONTRACT) });
  const user = userEvent.setup(); await openMove(m, user);
  await user.selectOptions(await screen.findByLabelText(t('move.direction')), 'out');
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  await moveCard().findByRole('button', { name: t('wallet.connectWallet') });
  await user.type(screen.getByLabelText(/^Amount of/), '1');
  await user.click(screen.getByRole('button', { name: 'Connect Polkadex to send' }));
  expect(await screen.findByText(t('move.evmRecipientContract'))).toBeTruthy();
  expect(document.querySelector('.wallet-panel')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('a manual switch with no accounts removes the old address and offers to reconnect', async () => {
  const provider = evmProvider(ETH);
  const m = mount({ ethereum: provider });
  const user = userEvent.setup();
  await openMove(m, user);
  const connect = () => screen.findByRole('button', { name: t('move.connectEthereum') });
  await user.click(await connect());
  expect(await screen.findByText(ETH)).toBeTruthy();
  await act(async () => { provider.move('0x1'); await flush(); });
  const request = provider.request.getMockImplementation()!;
  provider.request.mockImplementation(async args => args.method === 'eth_accounts' ? [] : request(args));
  await user.click(screen.getByRole('button', { name: t('move.switchChain', { chain: 'Sepolia' }) }));
  expect(await screen.findByText(t('move.evmDisconnected'))).toBeTruthy();
  expect(screen.queryByText(ETH)).toBeNull();
  expect(moveCard().queryByRole('button', { name: t('wallet.connectWallet') })).toBeNull();
  expect(screen.queryByRole('button', { name: t('move.disconnectEthereum') })).toBeNull();
  provider.request.mockImplementation(request);
  await user.click(await connect());
  expect(await screen.findByText(ETH)).toBeTruthy();
  expect(screen.queryByText(t('move.evmDisconnected'))).toBeNull();
});

test.each(['connect', 'switch'] as const)('the Move button names the wallet while we wait to %s, then resets on rejection and retry', async step => {
  const provider = evmProvider(ETH), m = mount({ ethereum: provider });
  const user = userEvent.setup();
  await openMove(m, user);
  const connect = t('move.connectEthereum');
  const start = await screen.findByRole('button', { name: connect });
  if (step === 'switch') {
    await user.click(start);
    await screen.findByText(ETH);
    await act(async () => { provider.move('0x1'); await flush(); });
  }
  const method = step === 'connect' ? 'eth_requestAccounts' : 'wallet_switchEthereumChain';
  const action = step === 'connect' ? connect : t('move.switchChain', { chain: 'Sepolia' });
  const trigger = () => screen.getByRole('button', { name: action }) as HTMLButtonElement;
  const request = provider.request.getMockImplementation()!;
  let reject!: () => void;
  const held = new Promise<never>((_, fail) => { reject = () => fail({ code: 4001 }); });
  provider.request.mockImplementation(args => args.method === method ? held : request(args));
  const calls = () => provider.request.mock.calls.filter(([args]) => args.method === method);
  trigger().focus();
  await user.keyboard('{Enter}');
  await waitFor(() => expect(calls()).toHaveLength(1));
  const wait = 'Waiting for your Ethereum wallet';
  try {
    expect(trigger().disabled).toBe(true);
    fireEvent.click(trigger());
    expect(calls()).toHaveLength(1);
    const primary = trigger().closest('form')!.querySelector<HTMLButtonElement>('button[type=submit]')!;
    expect(primary.disabled).toBe(true);
    expect.soft(primary.textContent).toBe(wait);
  } finally {
    await act(async () => { reject(); await flush(); });
  }
  const error = step === 'connect' ? 'The wallet did not connect or approve this step.' : t('move.switchRejected', { chain: 'Sepolia' });
  await screen.findByText(error);
  expect(screen.queryByText(wait)).toBeNull();
  expect(trigger().disabled).toBe(false);
  provider.request.mockImplementation(request);
  await user.click(trigger());
  await waitFor(() => expect(calls()).toHaveLength(2));
  expect(await screen.findByText(ETH)).toBeTruthy();
  expect(screen.queryByText(wait)).toBeNull();
  expect(screen.queryByText(error)).toBeNull();
  expect(screen.queryByRole('button', { name: action })).toBeNull();
  expect(m.f.sent).toHaveLength(0);
});


test('Move token pickers update the hidden form controls for both sides', async () => {
  const m = mount();
  const user = userEvent.setup();
  await openMove(m, user);
  const fromPicker = screen.getByRole('button', { name: /PDEX Polkadex testnet, From Sepolia/ });
  expect(fromPicker.textContent).toContain('PDEX Polkadex testnet');
  await user.click(fromPicker);
  await user.click(screen.getByRole('option', { name: /tUSDT Polkadex testnet/ }));
  const from = screen.getByRole('combobox', { name: 'From Sepolia' }) as HTMLSelectElement;
  expect(from.value).toBe('USDT');
  // Exercise the same visible picker again in the opposite direction so the
  // first Move token field's onChange path is covered independently of its initial value.
  await user.click(screen.getByRole('button', { name: /tUSDT Polkadex testnet, From Sepolia/ }));
  await user.click(screen.getByRole('option', { name: /PDEX Polkadex testnet/ }));
  expect(from.value).toBe('PDEX');

  const toPicker = screen.getByRole('button', { name: /PDEX Polkadex testnet, To Polkadex testnet/ });
  await user.click(toPicker);
  await user.click(screen.getByRole('option', { name: /tUSDT Polkadex testnet/ }));
  const to = screen.getByRole('combobox', { name: 'To Polkadex testnet' }) as HTMLSelectElement;
  expect(to.value).toBe('USDT');
});


test('Move token picker maps a swap-first source selection to the opposite asset', async () => {
  const m = mount();
  const user = userEvent.setup();
  await openMove(m, user);
  await user.selectOptions(screen.getByLabelText(t('move.direction')), 'out');
  const swapFirst = (asset: string) => t('move.swapFirst', { asset });
  await user.click(screen.getByRole('checkbox', { name: swapFirst('tUSDT') }));
  const picker = screen.getByRole('button', { name: /tUSDT Polkadex testnet, From Polkadex testnet/ });
  await user.click(picker);
  await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: /PDEX Polkadex testnet/ }));
  const from = screen.getByRole('combobox', { name: 'From Polkadex testnet' }) as HTMLSelectElement;
  const to = screen.getByRole('combobox', { name: 'To Sepolia' }) as HTMLSelectElement;
  expect(from.value).toBe('PDEX');
  expect(to.value).toBe('USDT');
});
