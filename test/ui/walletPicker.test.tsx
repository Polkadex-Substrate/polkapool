// @vitest-environment happy-dom
// The M4 picker against a real WalletController and fake extensions: grouped
// by extension, the connected account marked, an empty extension explained,
// the "not listed" refresh, persistent disconnect, Nova named as Nova, and
// the phone guidance (J7) when no Polkadex wallet is in the browser.

import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { WalletButton, WalletConnectOptions, WalletMenuProvider, extensionName } from '../../src/ui/WalletMenu.tsx';
import { WalletController } from '../../src/wallets/walletController.ts';
import type { InjectedAccountLike, InjectedWindowLike } from '../../src/wallets/injected.ts';
import { t } from '../../src/copy/en.ts';
import { shortAddress } from '../../src/features/swap/format.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const A = encodeSs58(new Uint8Array(32).fill(1), hash), B = encodeSs58(new Uint8Array(32).fill(2), hash);
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148';

function ext(accounts: InjectedAccountLike[]) {
  return { enable: async () => ({ signer: {}, accounts: { get: async () => accounts } }) };
}
function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
}
function mount(win: InjectedWindowLike & Record<string, unknown>, storage = memory()) {
  const wallet = new WalletController({ win, storage, hash, genesisHash: null, setTimeout: () => 0 });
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
  expect(within(pjs).getAllByRole('button')).toHaveLength(2); // two accounts, nobody picked yet
  await user.click(within(pjs).getByRole('button', { name: /Bob/ }));
  expect(wallet.getSnapshot().selected?.address).toBe(B);
  expect(screen.queryByRole('group')).toBeNull(); // picking closes the menu
  await user.click(screen.getByRole('button', { name: shortAddress(B) }));
  expect(screen.getByText(t('wallet.currentAs', { address: shortAddress(B), name: 'polkadot.js' }))).toBeTruthy();
  const bob = screen.getByRole('button', { name: /Bob/ });
  expect(bob.getAttribute('aria-pressed')).toBe('true');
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
  await user.click(screen.getByRole('button', { name: t('wallet.getWallet') }));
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
  await user.click(screen.getByRole('button', { name: t('wallet.getWallet') }));
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
  await user.click(screen.getByRole('button', { name: t('wallet.copyLink') }));
  await act(async () => { await Promise.resolve(); });
  expect(screen.queryByText(t('wallet.copied'))).toBeNull();
});

test('a computer with no wallet still gets the install advice', async () => {
  const user = userEvent.setup();
  mount({});
  await user.click(screen.getByRole('button', { name: t('wallet.getWallet') }));
  expect(screen.getByText(t('wallet.get'))).toBeTruthy();
});
