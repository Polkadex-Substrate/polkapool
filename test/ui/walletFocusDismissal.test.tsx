// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WalletButton, WalletMenuProvider } from '../../src/ui/WalletMenu.tsx';
import { WalletController } from '../../src/wallets/walletController.ts';
import { hash } from '../helpers/moveSetup.ts';
import { memoryStorage } from '../helpers/fakeSession.ts';

const menu = () => screen.queryByRole('group', { name: 'No Polkadex wallet detected' });
const trigger = () => screen.getByRole('button', { name: 'Connect wallet' });
function setup() {
  const win = { injectedWeb3: {}, navigator: { userAgent: 'iPhone Mobile' } };
  const wallet = new WalletController({ win, hash, storage: memoryStorage(), genesisHash: null, setTimeout: () => 0 });
  return render(<WalletMenuProvider><button>Before wallet</button><WalletButton wallet={wallet} /><button>After wallet</button></WalletMenuProvider>);
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

test('Tab beyond the wallet panel dismisses it and keeps focus on the next action', async () => {
  const user = userEvent.setup(); setup(); await user.click(trigger());
  await user.tab(); expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Copy page link' }));
  await user.tab(); expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Refresh page' }));
  expect(menu()).not.toBeNull(); await user.tab();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'After wallet' }));
  expect(menu()).toBeNull(); expect(trigger().getAttribute('aria-expanded')).toBe('false');
});

test('Shift+Tab out of the wallet wrapper dismisses without stealing backward focus', async () => {
  const user = userEvent.setup(); setup(); await user.click(trigger());
  await user.tab({ shift: true }); expect(document.activeElement).toBe(trigger());
  await user.tab({ shift: true }); expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Before wallet' }));
  expect(menu()).toBeNull();
});

test.each(['resolve', 'reject'] as const)('a late clipboard %s after keyboard dismissal cannot update a reopened panel or move focus', async (outcome) => {
  const user = userEvent.setup(); setup(); let finish!: () => void;
  const writeText = vi.fn(() => new Promise<void>((resolve, reject) => { finish = () => outcome === 'resolve' ? resolve() : reject(new Error('denied')); }));
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  await user.click(trigger()); await user.tab(); await user.keyboard('{Enter}');
  expect(screen.getByRole('status', { name: 'Page link copy status' }).textContent).toBe('Copying page link...');
  await user.tab(); expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Refresh page' }));
  await user.tab(); expect(menu()).toBeNull();
  await user.click(trigger()); const close = screen.getByRole('button', { name: 'Close' });
  await act(async () => { finish(); });
  expect(document.activeElement).toBe(close);
  expect(screen.getByRole('status', { name: 'Page link copy status' }).textContent).toBe('');
  expect(screen.queryByRole('textbox', { name: 'Page link' })).toBeNull();
});

// Passing characterizations: focus within the wrapper and explicit dismissal retain their behavior.
test('returning to the trigger keeps it usable as a single-click close and reopen control', async () => {
  const user = userEvent.setup(); setup(); await user.click(trigger());
  await user.tab({ shift: true }); expect(menu()).not.toBeNull();
  await user.click(trigger()); expect(menu()).toBeNull(); expect(document.activeElement).toBe(trigger());
  await user.click(trigger()); expect(menu()).not.toBeNull();
  await user.keyboard('{Escape}'); expect(menu()).toBeNull(); expect(document.activeElement).toBe(trigger());
});

test('automatic selection of a manual copy field stays inside the open panel', async () => {
  const user = userEvent.setup(); setup();
  vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new Error('denied')) } });
  await user.click(trigger()); await user.tab(); await user.keyboard('{Enter}');
  const field = screen.getByRole('textbox', { name: 'Page link' }) as HTMLTextAreaElement;
  expect(menu()).not.toBeNull(); expect(document.activeElement).toBe(field);
  expect(field.value.slice(field.selectionStart, field.selectionEnd)).toBe(window.location.href);
  await user.tab(); expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Refresh page' }));
  await user.tab(); expect(menu()).toBeNull(); expect(document.activeElement).toBe(screen.getByRole('button', { name: 'After wallet' }));
});

test.each(['relative', 'sticky'])('opening in a %s header keeps the trigger above the wallet panel', async position => {
  const user = userEvent.setup();
  const { container } = setup();
  container.className = 'topbar';
  container.style.position = position;
  const align = vi.fn();
  container.scrollIntoView = align;
  await user.click(trigger());
  if (position === 'relative') expect(align).toHaveBeenCalledWith({ block: 'start' });
  else expect(align).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
  await user.click(trigger());
  expect(menu()).toBeNull();
});
