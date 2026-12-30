// @vitest-environment happy-dom
// The M4 picker against a real WalletController and fake extensions: grouped
// by extension, the connected account marked, an empty extension explained,
// accounts set to another network counted (#154), the "not listed" refresh,
// persistent disconnect, Nova named as Nova, and the phone guidance (J7) when
// no Polkadex wallet is in the browser.

import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { WalletButton, WalletConnectOptions, WalletMenuProvider, useWalletSnapshot, extensionName } from '../../src/ui/WalletMenu.tsx';
import { WalletController } from '../../src/wallets/walletController.ts';
import type { InjectedAccountLike, InjectedWindowLike } from '../../src/wallets/injected.ts';
import { t } from '../../src/copy/en.ts';
import { shortAddress } from '../../src/features/swap/format.ts';
import { TESTNET } from '../../src/config/networks.ts';
import * as networks from '../../src/config/networks.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const A = encodeSs58(new Uint8Array(32).fill(1), hash), B = encodeSs58(new Uint8Array(32).fill(2), hash);
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148';

function ext(accounts: InjectedAccountLike[]) {
  return { enable: async () => ({ signer: {}, accounts: { get: async () => accounts } }) };
}
/** An extension whose account list can change while the app is open (the user changes an account's network). */
function changing(accounts: InjectedAccountLike[]) {
  const subs: Array<(a: InjectedAccountLike[]) => void> = [];
  const e = { enable: async () => ({ signer: {}, accounts: { get: async () => accounts, subscribe: (cb: (a: InjectedAccountLike[]) => void) => { subs.push(cb); return () => {}; } } }) };
  return { e, push: (a: InjectedAccountLike[]) => subs.forEach((cb) => cb(a)) };
}
function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
}
function mount(win: InjectedWindowLike & Record<string, unknown>, storage = memory(), genesisHash: string | null = null) {
  const wallet = new WalletController({ win, storage, hash, genesisHash, setTimeout: () => 0 });
  render(<WalletMenuProvider><WalletButton wallet={wallet} /></WalletMenuProvider>);
  return { wallet, storage };
}

test('groups by extension, connects one, marks the connected account and switches within the group', async () => {
  const user = userEvent.setup();
  const { wallet } = mount({ injectedWeb3: { 'polkadot-js': ext([{ address: A, name: 'Alice' }, { address: B, name: 'Bob' }]), talisman: ext([]) } });
  await user.click(screen.getByRole('button', { name: t('wallet.connectWallet') }));
  const pjs = screen.getByRole('region', { name: 'polkadot.js' }), tal = screen.getByRole('region', { name: 'Talisman' });
  expect(within(tal).getByRole('button', { name: t('wallet.connectWith', { name: 'Talisman' }) })).toBeTruthy();
  await user.click(within(pjs).getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }));
  await act(async () => { await Promise.resolve(); });
  expect(within(pjs).getAllByRole('option')).toHaveLength(2); // two accounts, nobody picked yet
  await user.click(within(pjs).getByRole('option', { name: /Bob/ }));
  expect(wallet.getSnapshot().selected?.address).toBe(B);
  expect(screen.queryByRole('group')).toBeNull(); // picking closes the menu
  await user.click(screen.getByRole('button', { name: shortAddress(B) }));
  expect(screen.getByText(t('wallet.currentAs', { address: shortAddress(B), name: 'polkadot.js' }))).toBeTruthy();
  const bob = screen.getByRole('option', { name: /Bob/ });
  expect(bob.getAttribute('aria-selected')).toBe('true');
  expect(within(bob).getByText(t('wallet.connected'))).toBeTruthy();
  // Talisman shares nothing: explained in its group, not as a red error.
  await user.click(screen.getByRole('button', { name: t('wallet.connectWith', { name: 'Talisman' }) }));
  expect(await screen.findByText(t('wallet.groupEmpty', { name: 'Talisman' }))).toBeTruthy();
  expect(screen.queryByText(t('wallet.error.noAccounts'))).toBeNull();
  // Not listed: refresh asks again.
  const refresh = vi.spyOn(wallet, 'refresh');
  await user.click(screen.getByRole('button', { name: t('wallet.refresh') }));
  expect(refresh).toHaveBeenCalledOnce();
});

// #154: an account set to Polkadex mainnet in the extension is still left out on another network, and the picker
// says how many and why instead of "shares no accounts with this site".
const MAINNET = '0x3920bcb4960a1eef5580cd5367ff3f430eef052774f78468852f7b9cb39f8a3c';
const C = encodeSs58(new Uint8Array(32).fill(3), hash);
async function connectGroup(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.click(screen.getByRole('button', { name: t('wallet.connectWallet') }));
  await user.click(screen.getByRole('button', { name: t('wallet.connectWith', { name: label }) }));
  await act(async () => { await Promise.resolve(); });
  return screen.getByRole('region', { name: label });
}

test('polkadot.js shares only accounts set to another network: the picker says how many, why and where to allow them (#154)', async () => {
  const user = userEvent.setup();
  const { wallet } = mount({ injectedWeb3: { 'polkadot-js': ext([{ address: A, name: 'Alice', genesisHash: MAINNET }, { address: B, genesisHash: MAINNET }]) } }, memory(), TESTNET.genesisHash);
  const pjs = await connectGroup(user, 'polkadot.js');
  expect(within(pjs).getByText('polkadot.js shares 2 accounts set to Polkadex mainnet, so they are not listed. Open polkadot.js, click the three dots by each account and pick Allow use on any chain.')).toBeTruthy();
  expect(within(pjs).queryByText(t('wallet.groupEmpty', { name: 'polkadot.js' }))).toBeNull();
  expect(within(pjs).queryByRole('option')).toBeNull(); // still left out: nothing set to another network can be picked
  expect(wallet.getSnapshot().accounts).toEqual([]);
  expect(screen.queryByText(t('wallet.notListed'))).toBeNull();
  expect(screen.getByRole('button', { name: t('wallet.refresh') })).toBeTruthy();
});

test('beside the accounts it lists, the picker counts the one set to another network, and lists it once it is allowed on any chain (#154)', async () => {
  const user = userEvent.setup();
  const pjs = changing([{ address: A, name: 'Alice' }, { address: B, name: 'Bob' }, { address: C, name: 'Carol', genesisHash: MAINNET }]);
  mount({ injectedWeb3: { 'polkadot-js': pjs.e } }, memory(), TESTNET.genesisHash);
  const group = await connectGroup(user, 'polkadot.js');
  expect(within(group).getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringContaining('Alice'), expect.stringContaining('Bob')]);
  expect(within(group).getByText('polkadot.js shares one account set to Polkadex mainnet, so it is not listed. Open polkadot.js, click the three dots by the account and pick Allow use on any chain.')).toBeTruthy();
  expect(screen.getByText(t('wallet.notListed'))).toBeTruthy();
  act(() => { pjs.push([{ address: A, name: 'Alice' }, { address: B, name: 'Bob' }, { address: C, name: 'Carol' }]); });
  expect(within(group).getAllByRole('option')).toHaveLength(3);
  expect(within(group).queryByText(/set to Polkadex mainnet/)).toBeNull();
});

test('another wallet gets the count and the reason, without the polkadot.js steps (#154)', async () => {
  const user = userEvent.setup();
  mount({ injectedWeb3: { 'some-wallet': ext([{ address: A, genesisHash: MAINNET }]) } }, memory(), TESTNET.genesisHash);
  const group = await connectGroup(user, 'some-wallet');
  expect(within(group).getByText('some-wallet shares one account set to Polkadex mainnet, so it is not listed.')).toBeTruthy();
  expect(within(group).queryByText(/three dots/)).toBeNull();
});

test('disconnect from the menu persists: the next controller does not reconnect by itself', async () => {
  const user = userEvent.setup();
  const win = { injectedWeb3: { 'polkadot-js': ext([{ address: A, name: 'Alice' }]) } };
  const { wallet, storage } = mount(win);
  await act(async () => { await wallet.connect('polkadot-js'); });
  await user.click(screen.getByRole('button', { name: shortAddress(A) }));
  await user.click(screen.getByRole('button', { name: t('wallet.disconnect') }));
  expect(wallet.getSnapshot().selected).toBeNull();
  const later: Array<() => void> = [];
  const next = new WalletController({ win, storage, hash, genesisHash: null, setTimeout: (fn) => { later.push(fn); return 0; } });
  next.start(); later.forEach((f) => f()); await act(async () => { await Promise.resolve(); });
  expect(next.getSnapshot().status).toBe('idle');
});

test('a remembered account that its extension no longer shares is called out', async () => {
  const storage = memory();
  const first = new WalletController({ win: { injectedWeb3: { k: ext([{ address: A }]) } }, storage, hash, genesisHash: null, setTimeout: () => 0 });
  await first.connect('k');
  const w = new WalletController({ win: { injectedWeb3: { k: ext([{ address: B }, { address: encodeSs58(new Uint8Array(32).fill(3), hash) }]) } }, storage, hash, genesisHash: null, setTimeout: () => 0 });
  await w.connect('k');
  render(<WalletConnectOptions wallet={w} snapshot={w.getSnapshot()} />);
  expect(screen.getByText(t('wallet.missingAccount'))).toBeTruthy();
});

test('inside Nova Wallet the polkadot-js accounts are labelled Nova Wallet', async () => {
  const user = userEvent.setup();
  mount({ injectedWeb3: { 'polkadot-js': ext([{ address: A }]) }, walletExtension: { isNovaWallet: true }, navigator: { userAgent: IPHONE, maxTouchPoints: 5 } });
  await user.click(screen.getByRole('button', { name: t('wallet.connectWallet') }));
  expect(screen.getByRole('region', { name: 'Nova Wallet' })).toBeTruthy();
  expect(screen.getByRole('button', { name: t('wallet.connectWith', { name: 'Nova Wallet' }) })).toBeTruthy();
  expect(extensionName('polkadot-js', { mobile: true, inApp: 'nova', nova: true })).toBe('Nova Wallet');
});

test.each([
  ['plain phone browser', {}, 'wallet.mobile.openInApp'],
  ['Ethereum-only app browser', { ethereum: { request: async () => null } }, 'wallet.mobile.evmOnly'],
] as const)('%s: phone guidance with a copy-link button instead of install advice', async (_n, extra, copy) => {
  const user = userEvent.setup();
  mount({ navigator: { userAgent: IPHONE, maxTouchPoints: 5 }, ...extra });
  await user.click(screen.getByRole('button', { name: t('wallet.connectWallet') }));
  expect(screen.getByText(t(copy))).toBeTruthy();
  expect(screen.queryByText(t('wallet.get'))).toBeNull();
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
  await user.click(screen.getByRole('button', { name: t('wallet.copyLink') }));
  expect(write).toHaveBeenCalledWith(window.location.href);
  expect(await screen.findByText(t('wallet.copied'))).toBeTruthy();
});

test('a clipboard that refuses leaves no false "copied" message', async () => {
  const user = userEvent.setup();
  mount({ navigator: { userAgent: IPHONE, maxTouchPoints: 5 } });
  await user.click(screen.getByRole('button', { name: t('wallet.connectWallet') }));
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
  await user.click(screen.getByRole('button', { name: t('wallet.copyLink') }));
  await act(async () => { await Promise.resolve(); });
  expect(screen.queryByText(t('wallet.copied'))).toBeNull();
});

test('desktop leads with the toolbar and reserves refresh for a new install', async () => {
  const user = userEvent.setup();
  mount({});
  await user.click(screen.getByRole('button', { name: t('wallet.connectWallet') }));
  expect(screen.getByText('Open your wallet from the browser toolbar and allow this site.')).toBeTruthy();
  expect(screen.getByText(/polkadot.js, SubWallet or Talisman/)).toBeTruthy();
  expect(screen.getByText('Just installed it?')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Refresh page' }).classList.contains('link-button')).toBe(true);
});

test('the accounts are a listbox: focus lands on the connected account when the menu opens, arrows move between accounts', async () => {
  const user = userEvent.setup();
  const { wallet } = mount({ injectedWeb3: { 'polkadot-js': ext([{ address: A, name: 'Alice' }, { address: B, name: 'Bob' }]) } });
  await act(async () => { await wallet.connect('polkadot-js'); });
  act(() => { wallet.select(B, 'polkadot-js'); });
  await user.click(screen.getByRole('button', { name: shortAddress(B) }));
  const list = screen.getByRole('listbox', { name: 'polkadot.js' });
  const [alice, bob] = within(list).getAllByRole('option');
  await waitFor(() => expect(document.activeElement).toBe(bob)); // the connected one, not the Close button
  expect(bob!.getAttribute('aria-selected')).toBe('true');
  expect(alice!.getAttribute('aria-selected')).toBe('false');
  expect([alice!.tabIndex, bob!.tabIndex]).toEqual([-1, 0]); // one tab stop
  await user.keyboard('{ArrowUp}'); expect(document.activeElement).toBe(alice);
  expect([alice!.tabIndex, bob!.tabIndex]).toEqual([0, -1]);
  await user.keyboard('{ArrowUp}'); expect(document.activeElement).toBe(bob); // wraps
  await user.keyboard('{ArrowDown}'); expect(document.activeElement).toBe(alice);
  await user.keyboard('{End}'); expect(document.activeElement).toBe(bob);
  await user.keyboard('{Home}'); expect(document.activeElement).toBe(alice);
  await user.keyboard('x'); expect(document.activeElement).toBe(alice); // other keys do nothing here
  await user.keyboard('{Enter}');
  expect(wallet.getSnapshot().selected?.address).toBe(A);
});

test('with nobody connected yet, the first account is the tab stop and takes focus on open', async () => {
  const user = userEvent.setup();
  const { wallet } = mount({ injectedWeb3: { 'polkadot-js': ext([{ address: A, name: 'Alice' }, { address: B, name: 'Bob' }]) } });
  await user.click(screen.getByRole('button', { name: t('wallet.connectWallet') }));
  await user.click(screen.getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }));
  await act(async () => { await Promise.resolve(); });
  const [alice, bob] = within(screen.getByRole('listbox', { name: 'polkadot.js' })).getAllByRole('option');
  expect([alice!.tabIndex, bob!.tabIndex]).toEqual([0, -1]);
  expect(wallet.getSnapshot().selected).toBeNull();
});

test('composition Escape leaves the Polkadex wallet menu open; ordinary Escape closes it', async () => {
  const user = userEvent.setup(); mount({});
  const trigger = screen.getByRole('button', { name: t('wallet.connectWallet') }); await user.click(trigger);
  const panel = screen.getByRole('group'); const focused = document.activeElement;
  fireEvent.keyDown(panel, { key: 'Escape', isComposing: true });
  expect(screen.queryByRole('group')).toBe(panel); expect(document.activeElement).toBe(focused);
  await user.keyboard('{Escape}'); expect(screen.queryByRole('group')).toBeNull(); expect(document.activeElement).toBe(trigger);
});

test('on mainnet the picker names testnet, separates unknown networks and updates on network changes (#179)', async () => {
  const user = userEvent.setup();
  const unknown = '0x' + '22'.repeat(32);
  const pjs = changing([
    { address: A, genesisHash: TESTNET.genesisHash!.toUpperCase() }, { address: A, genesisHash: TESTNET.genesisHash },
    { address: B, genesisHash: unknown },
  ]);
  mount({ injectedWeb3: { 'polkadot-js': pjs.e, talisman: ext([]) } }, memory(), MAINNET);
  const group = await connectGroup(user, 'polkadot.js');
  expect(group.textContent).toContain('one account set to Polkadex testnet');
  expect(group.textContent).toContain('one account set to another network');
  expect(group.textContent?.match(/Allow use on any chain/g)).toHaveLength(1);
  expect(group.textContent).not.toContain(unknown);
  expect(screen.queryByText(t('wallet.notListed'))).toBeNull();
  act(() => pjs.push([{ address: A, genesisHash: TESTNET.genesisHash }, { address: A, genesisHash: unknown }]));
  expect(group.textContent).not.toContain('Polkadex testnet');
  expect(group.textContent).toContain('one account set to another network');
  await user.click(screen.getByRole('button', { name: t('wallet.connectWith', { name: 'Talisman' }) }));
  expect(await screen.findByText(t('wallet.groupEmpty', { name: 'Talisman' }))).toBeTruthy();
  expect(screen.getByText(t('wallet.notListed'))).toBeTruthy();
});

test('the picker uses the configured test network label for its restriction (#179, UI-14)', async () => {
  const user = userEvent.setup();
  vi.spyOn(networks, 'TESTNET', 'get').mockReturnValue({ ...TESTNET, label: 'Polkadex staging' });
  mount({ injectedWeb3: { talisman: ext([{ address: A, genesisHash: TESTNET.genesisHash }]) } }, memory(), MAINNET);
  const group = await connectGroup(user, 'Talisman');
  expect(group.textContent).toContain('one account set to Polkadex staging');
});

test.each([
  ['polkadot-js', 'polkadot.js', 'focus'],
  ['subwallet-js', 'SubWallet', 'visibilitychange'],
  ['talisman', 'Talisman', 'focus'],
])('returning from %s reveals the wallet without requesting access', async (key, name, event) => {
  const user = userEvent.setup();
  const win = { injectedWeb3: {} };
  mount(win);
  await user.click(screen.getByRole('button', { name: t('wallet.connectWallet') }));
  const enable = vi.fn(ext([]).enable);
  Object.assign(win.injectedWeb3, { [key]: { enable } });
  act(() => { (event === 'focus' ? window : document).dispatchEvent(new Event(event)); });
  expect(screen.queryByText(t('wallet.none'))).toBeNull();
  expect(screen.getByRole('button', { name: t('wallet.connectWith', { name }) })).toBeTruthy();
  expect(enable).not.toHaveBeenCalled();
});

test('opening the picker checks again and dismissal ends passive discovery', async () => {
  const user = userEvent.setup();
  const win = { injectedWeb3: {} };
  const { wallet } = mount(win);
  const open = screen.getByRole('button', { name: t('wallet.connectWallet') });
  await user.click(open);
  await user.keyboard('{Escape}');
  Object.assign(win.injectedWeb3, { talisman: ext([]) });
  act(() => { window.dispatchEvent(new Event('focus')); });
  expect(wallet.getSnapshot().extensions).toEqual([]);
  await user.click(open);
  expect(wallet.getSnapshot().extensions).toEqual(['talisman']);
});

test('Activity inline guidance detects a wallet without the header and keeps outside focus', async () => {
  const win = { injectedWeb3: {} };
  const wallet = new WalletController({ win, storage: memory(), hash, genesisHash: null, setTimeout: () => 0 });
  function Inline() {
    return <WalletConnectOptions wallet={wallet} snapshot={useWalletSnapshot(wallet)} />;
  }
  render(<><button>Outside</button><Inline /></>);
  expect(screen.getByRole('button', { name: 'Refresh page' })).toBeTruthy();
  const outside = screen.getByRole('button', { name: 'Outside' });
  outside.focus();
  Object.assign(win.injectedWeb3, { talisman: ext([]) });
  act(() => { window.dispatchEvent(new Event('focus')); });
  expect(screen.getByRole('button', { name: 'Connect Talisman' })).toBeTruthy();
  expect(document.activeElement).toBe(outside);
});

test('a focused Refresh gives focus to the detected wallet', async () => {
  const win = { injectedWeb3: {} };
  mount(win);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: t('wallet.connectWallet') }));
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Refresh page' }));
  Object.assign(win.injectedWeb3, { talisman: ext([]) });
  act(() => { window.dispatchEvent(new Event('focus')); });
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Connect Talisman' }));
});

test('closing the header on Activity keeps inline discovery active', async () => {
  const win = { injectedWeb3: {} };
  const wallet = new WalletController({ win, storage: memory(), hash, genesisHash: null, setTimeout: () => 0 });
  function Both() {
    return <WalletMenuProvider>
      <WalletButton wallet={wallet} />
      <WalletConnectOptions wallet={wallet} snapshot={useWalletSnapshot(wallet)} />
    </WalletMenuProvider>;
  }
  render(<Both />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: t('wallet.connectWallet') }));
  expect(screen.getAllByRole('button', { name: 'Refresh page' })).toHaveLength(2);
  await user.keyboard('{Escape}');
  Object.assign(win.injectedWeb3, { talisman: ext([]) });
  act(() => { window.dispatchEvent(new Event('focus')); });
  expect(screen.queryByRole('button', { name: 'Connect Talisman' })).not.toBeNull();
});

test('Activity emphasizes only the first available wallet and none while connecting', () => {
  const win = { injectedWeb3: { 'polkadot-js': ext([]), talisman: ext([]) } };
  const wallet = new WalletController({ win, storage: memory(), hash, genesisHash: null, setTimeout: () => 0 });
  const snapshot = wallet.getSnapshot();
  const { container, rerender } = render(<WalletConnectOptions wallet={wallet} snapshot={snapshot} primary />);
  const choices = container.querySelectorAll('button.option');
  expect(choices).toHaveLength(2);
  expect([...container.querySelectorAll('.btn-cta')]).toEqual([choices[0]]);
  rerender(<WalletConnectOptions wallet={wallet} snapshot={{ ...snapshot, status: 'connecting' }} primary />);
  expect(container.querySelectorAll('button.option:disabled')).toHaveLength(2);
  expect(container.querySelector('.btn-cta')).toBeNull();
});
