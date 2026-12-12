// @vitest-environment happy-dom
import { StrictMode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WalletConnectOptions } from '../../src/ui/WalletMenu.tsx';
import type { WalletController, WalletSnapshot } from '../../src/wallets/walletController.ts';
import { DESKTOP } from '../../src/wallets/environment.ts';
import { ALICE, BOB } from '../helpers/moveSetup.ts';

const label = 'Your Polkadex receiving address';
const buttonName = 'Copy Polkadex address';
const statusName = 'Address copy status';
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function panel() {
  const account = { address: ALICE, source: 'custom', signer: {} };
  const snapshot: WalletSnapshot = { status: 'connected', error: null, extensions: ['custom'], selected: account, accounts: [account],
    enabled: ['custom'], pending: null, errorSource: null, missing: false, env: DESKTOP, otherNetwork: {}, hiddenNetworks: {} };
  const wallet = { select: vi.fn(), disconnect: vi.fn() } as unknown as WalletController;
  const content = () => <StrictMode><WalletConnectOptions wallet={wallet} snapshot={{ ...snapshot }} /></StrictMode>;
  const view = render(content());
  return { snapshot, wallet, view, rerender: () => view.rerender(content()) };
}
function clipboard(writeText: (s: string) => Promise<void>) { vi.stubGlobal('navigator', { clipboard: { writeText } }); }
const status = () => screen.getByRole('status', { name: statusName });

test('the selected wallet exposes its full receiving address and copying never selects or disconnects it', async () => {
  const user = userEvent.setup(), write = vi.fn().mockResolvedValue(undefined);
  const p = panel(); clipboard(write);
  const input = screen.getByRole('textbox', { name: label }) as HTMLTextAreaElement;
  expect(input.value).toBe(ALICE); expect(input.readOnly).toBe(true);
  expect(write).not.toHaveBeenCalled(); expect(status().textContent).toBe('');
  screen.getByRole('button', { name: buttonName }).focus();
  await user.keyboard('{Enter}');
  expect(write).toHaveBeenCalledExactlyOnceWith(ALICE);
  expect(status().textContent).toBe('Polkadex address copied.');
  expect(p.wallet.select).not.toHaveBeenCalled(); expect(p.wallet.disconnect).not.toHaveBeenCalled();
});

test('copy waits for the clipboard promise and disables repeated clicks while it is pending', async () => {
  let finish!: () => void;
  const write = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
  panel(); clipboard(write);
  const button = screen.getByRole('button', { name: buttonName }) as HTMLButtonElement;
  fireEvent.click(button); fireEvent.click(button);
  expect(write).toHaveBeenCalledOnce(); expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(status().textContent).toBe('Copying address...');
  await act(async () => { finish(); });
  expect(status().textContent).toBe('Polkadex address copied.'); expect(button.getAttribute('aria-disabled')).toBe('false');
});

test.each(['denied', 'missing', 'throws'] as const)('%s clipboard selects the complete address for manual copying, then allows retry', async (kind) => {
  panel();
  if (kind === 'missing') vi.stubGlobal('navigator', {});
  else clipboard(kind === 'throws' ? () => { throw new Error('unavailable'); } : () => Promise.reject(new Error('denied')));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: buttonName })); });
  expect(status().textContent).toBe('Could not copy automatically. Select the address and copy it by hand.');
  const field = screen.getByRole('textbox', { name: label }) as HTMLTextAreaElement;
  expect(document.activeElement).toBe(field);
  expect(field.selectionStart).toBe(0); expect(field.selectionEnd).toBe(ALICE.length);
  const write = vi.fn().mockResolvedValue(undefined); clipboard(write);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: buttonName })); });
  expect(write).toHaveBeenCalledExactlyOnceWith(ALICE);
  expect(status().textContent).toBe('Polkadex address copied.');
});

test.each(['resolve', 'reject'] as const)('an old account copy that later %ss cannot update or focus the new account', async (result) => {
  let finish!: () => void, fail!: () => void;
  const write = vi.fn().mockImplementationOnce(() => new Promise<void>((resolve, reject) => { finish = resolve; fail = () => reject(new Error('denied')); })).mockResolvedValue(undefined);
  const p = panel(); clipboard(write); fireEvent.click(screen.getByRole('button', { name: buttonName }));
  p.snapshot.selected = { ...p.snapshot.selected!, address: BOB }; p.rerender();
  expect((screen.getByRole('textbox', { name: label }) as HTMLTextAreaElement).value).toBe(BOB);
  expect(status().textContent).toBe('');
  const field = screen.getByRole('textbox', { name: label });
  await act(async () => { if (result === 'resolve') finish(); else fail(); });
  expect(status().textContent).toBe(''); expect(document.activeElement).not.toBe(field);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: buttonName })); });
  expect(write.mock.calls.map((call) => call[0])).toEqual([ALICE, BOB]);
});

test('changing wallet source clears success even when both wallets share the same address', async () => {
  const p = panel(); clipboard(vi.fn().mockResolvedValue(undefined));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: buttonName })); });
  p.snapshot.selected = { ...p.snapshot.selected!, source: 'talisman' }; p.rerender();
  expect(status().textContent).toBe('');
});

test.each(['resolve', 'reject'] as const)('closing the wallet menu ignores a copy that later %ss', async (result) => {
  let finish!: () => void, fail!: () => void;
  const p = panel(); clipboard(() => new Promise<void>((resolve, reject) => { finish = resolve; fail = () => reject(new Error('denied')); }));
  fireEvent.click(screen.getByRole('button', { name: buttonName })); p.view.unmount();
  const other = document.createElement('button'); document.body.append(other); other.focus();
  await act(async () => { if (result === 'resolve') finish(); else fail(); });
  expect(document.activeElement).toBe(other); expect(screen.queryByRole('status', { name: statusName })).toBeNull(); other.remove();
});

test('disconnecting removes the old receiving address and copy action', () => {
  const p = panel(); expect(screen.getByRole('button', { name: buttonName })).toBeTruthy();
  p.snapshot.selected = null; p.rerender();
  expect(screen.queryByRole('textbox', { name: label })).toBeNull();
  expect(screen.queryByRole('button', { name: buttonName })).toBeNull();
});
