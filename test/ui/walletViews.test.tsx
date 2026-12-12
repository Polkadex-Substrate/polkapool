// @vitest-environment happy-dom
import { useRef } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WalletButton, WalletConnectOptions, WalletMenuProvider, extensionName } from '../../src/ui/WalletMenu.tsx';
import { useModalDialog } from '../../src/ui/useModalDialog.ts';
import type { WalletController, WalletSnapshot } from '../../src/wallets/walletController.ts';
import { t } from '../../src/copy/en.ts';
import { DESKTOP } from '../../src/wallets/environment.ts';
afterEach(cleanup);
test('account menu switches, closes by Escape or outside click, and disconnects explicitly', async () => {
  const user = userEvent.setup();
  const a = { address: 'firstAddress', source: 'custom', signer: {} }, b = { ...a, address: 'otherAddress', name: 'Bob' };
  const snap: WalletSnapshot = { status: 'connected', error: null, extensions: ['custom'], selected: a, accounts: [a, b],
    enabled: ['custom'], pending: null, errorSource: null, missing: false, env: DESKTOP, otherNetwork: {}, hiddenNetworks: {} };
  const wallet = { getSnapshot: () => snap, subscribe: () => () => {}, select: vi.fn(), disconnect: vi.fn() } as unknown as WalletController;
  render(<WalletMenuProvider><WalletButton wallet={wallet} /></WalletMenuProvider>);
  await user.click(screen.getByRole('button', { name: /firstAddress/ }));
  await user.tab(); expect(screen.getByRole('group')).toBeTruthy();
  await user.click(screen.getByRole('option', { name: /Bob/ })); expect(wallet.select).toHaveBeenCalledWith('otherAddress', 'custom');
  expect(screen.queryByRole('group')).toBeNull();
  await user.click(screen.getByRole('button', { name: /firstAddress/ })); await user.keyboard('{Escape}'); expect(screen.queryByRole('group')).toBeNull();
  await user.click(screen.getByRole('button', { name: /firstAddress/ })); fireEvent.pointerDown(document.body); expect(screen.queryByRole('group')).toBeNull();
  await user.click(screen.getByRole('button', { name: /firstAddress/ })); await user.click(screen.getByRole('button', { name: t('wallet.close') })); expect(screen.queryByRole('group')).toBeNull();
  await user.click(screen.getByRole('button', { name: /firstAddress/ })); await user.click(screen.getByRole('button', { name: t('wallet.disconnect') })); expect(wallet.disconnect).toHaveBeenCalledOnce();
  expect(extensionName('custom')).toBe('custom');
});
test('connecting, rejected, and account-choice states have usable wallet copy', () => {
  const wallet = { connect: vi.fn() } as unknown as WalletController;
  const snap: WalletSnapshot = { status: 'connecting', error: 'rejected', extensions: ['talisman'], selected: null, accounts: [],
    enabled: [], pending: 'talisman', errorSource: 'talisman', missing: false, env: DESKTOP, otherNetwork: {}, hiddenNetworks: {} };
  render(<WalletConnectOptions wallet={wallet} snapshot={snap} />);
  expect(screen.getByText(t('wallet.connecting'))).toBeTruthy(); expect(screen.getByText(t('wallet.error.rejected'))).toBeTruthy(); expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true);
});
test('the wallet button tolerates a caller without a menu provider', async () => {
  const user = userEvent.setup(); render(<WalletButton wallet={null} />); await user.click(screen.getByRole('button')); expect(screen.queryByRole('group')).toBeNull();
});
test('a modal with no interactive controls does not capture Tab or crash', () => {
  const close = vi.fn();
  function Empty() { const box = useRef<HTMLDivElement>(null), first = useRef<HTMLHeadingElement>(null); useModalDialog(box, first, close); return <div ref={box}><h2 ref={first} tabIndex={-1}>Loading</h2></div>; }
  render(<Empty />); const key = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }); document.dispatchEvent(key); expect(key.defaultPrevented).toBe(false);
  fireEvent.keyDown(document, { key: 'Escape' }); expect(close).toHaveBeenCalledOnce();
});
