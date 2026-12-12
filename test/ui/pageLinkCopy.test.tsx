// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createHashRouter, RouterProvider } from 'react-router-dom';
import { WalletButton, WalletMenuProvider } from '../../src/ui/WalletMenu.tsx';
import { WalletController } from '../../src/wallets/walletController.ts';
import { hash } from '../helpers/moveSetup.ts';
import { memoryStorage } from '../helpers/fakeSession.ts';

const initial = window.location.href;
const PATH = '/ipfs/bafy-test/index.html?gateway=one#/pool?tab=add';
const routers: ReturnType<typeof createHashRouter>[] = [];
const copy = () => screen.getByRole('button', { name: 'Copy page link' }) as HTMLButtonElement;
const status = () => screen.getByRole('status', { name: 'Page link copy status' });
const field = () => screen.getByRole('textbox', { name: 'Page link' }) as HTMLTextAreaElement;
const clipboard = (writeText: (value: string) => Promise<void>) => vi.stubGlobal('navigator', { clipboard: { writeText } });
function deferred() {
  let resolve!: () => void, reject!: (reason: Error) => void;
  const write = vi.fn((_text: string) => new Promise<void>((ok, fail) => { resolve = ok; reject = fail; }));
  return { write, finish: async (outcome: 'resolve' | 'reject') => {
    await act(async () => { if (outcome === 'resolve') resolve(); else reject(new Error('denied')); });
  } };
}
function setup(ethereum = false, routed = false) {
  window.history.replaceState(null, '', PATH);
  const storage = memoryStorage(), request = vi.fn(async () => null);
  const win = { injectedWeb3: {}, navigator: { userAgent: 'Mozilla/5.0 (iPhone) Mobile', maxTouchPoints: 5 }, ...(ethereum ? { ethereum: { request } } : {}) };
  const wallet = new WalletController({ hash, storage, genesisHash: null, setTimeout: () => 0, win });
  const element = <WalletMenuProvider><WalletButton wallet={wallet} /></WalletMenuProvider>;
  const router = routed ? createHashRouter([{ path: '*', element }]) : null;
  if (router) routers.push(router);
  const view = render(router ? <RouterProvider router={router} /> : element);
  fireEvent.click(screen.getByRole('button', { name: 'Connect wallet' }));
  return { wallet, storage, request, view, router };
}
afterEach(() => { cleanup(); routers.splice(0).forEach((router) => router.dispose()); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', initial); });

test.each([false, true])('mobile wallet handoff (Ethereum only: %s) copies the complete current URL by keyboard with progress and duplicate prevention', async (ethereum) => {
  const user = userEvent.setup(), p = setup(ethereum), d = deferred(); clipboard(d.write);
  const url = window.location.href; expect(status().textContent).toBe(''); copy().focus(); await user.keyboard('{Enter}');
  expect(status().textContent).toBe('Copying page link...'); expect(copy().getAttribute('aria-disabled')).toBe('true'); expect(copy().disabled).toBe(false);
  await user.keyboard('{Enter}'); fireEvent.click(copy()); expect(d.write).toHaveBeenCalledExactlyOnceWith(url);
  await d.finish('resolve'); expect(status().textContent).toBe('Link copied. Paste it in the wallet app browser.');
  expect(document.activeElement).toBe(copy()); expect(p.request).not.toHaveBeenCalled(); expect(p.wallet.getSnapshot().selected).toBeNull();
});

test.each(['missing', 'denied', 'throws'] as const)('%s clipboard offers a selected full page link and instructions, then allows retry', async (kind) => {
  setup(); const url = window.location.href;
  if (kind === 'missing') vi.stubGlobal('navigator', {});
  else clipboard(kind === 'throws' ? () => { throw new Error('unavailable'); } : () => Promise.reject(new Error('denied')));
  await act(async () => { fireEvent.click(copy()); });
  expect(field().readOnly).toBe(true); expect(field().value).toBe(url); expect(document.activeElement).toBe(field());
  expect(field().value.slice(field().selectionStart, field().selectionEnd)).toBe(url);
  const description = 'Could not copy automatically. Select the page link and copy it into your wallet app browser.';
  expect(screen.getByRole('textbox', { name: 'Page link', description })).toBe(field());
  const message = document.getElementById(field().getAttribute('aria-describedby')!)!;
  expect(message.textContent).toBe(description); expect(message.getAttribute('aria-label')).toBeNull();
  const write = vi.fn().mockResolvedValue(undefined); clipboard(write);
  await act(async () => { fireEvent.click(copy()); }); expect(write).toHaveBeenCalledExactlyOnceWith(url);
  expect(status().textContent).toBe('Link copied. Paste it in the wallet app browser.'); expect(screen.queryByRole('textbox', { name: 'Page link' })).toBeNull();
});

test.each(['resolve', 'reject'] as const)('hash-router navigation invalidates a pending %s and the next copy uses the new full URL', async (outcome) => {
  const p = setup(false, true), old = deferred(); clipboard(old.write); fireEvent.click(copy());
  await act(async () => { await p.router!.navigate('/activity'); });
  expect(status().textContent).toBe(''); copy().focus(); const next = deferred(); clipboard(next.write); fireEvent.click(copy());
  await old.finish(outcome); expect(status().textContent).toBe('Copying page link...'); expect(document.activeElement).toBe(copy());
  await next.finish('resolve'); expect(next.write).toHaveBeenCalledExactlyOnceWith(window.location.href);
  expect(window.location.href).toContain('?gateway=one#/activity'); expect(screen.queryByRole('textbox')).toBeNull();
});

test.each(['success', 'fallback'] as const)('browser history navigation clears previous %s feedback without moving focus', async (outcome) => {
  setup(); clipboard(() => outcome === 'success' ? Promise.resolve() : Promise.reject(new Error('denied')));
  await act(async () => { fireEvent.click(copy()); }); const close = screen.getByRole('button', { name: 'Close' }); close.focus();
  act(() => { window.history.replaceState(null, '', '/ipfs/bafy-other/?gateway=two#/help'); window.dispatchEvent(new PopStateEvent('popstate')); });
  expect(status().textContent).toBe(''); expect(screen.queryByRole('textbox')).toBeNull(); expect(document.activeElement).toBe(close);
});

// Passing characterizations of the shared clipboard lifecycle and browser URL subscription.
test.each(['resolve', 'reject'] as const)('closing the wallet menu discards late %s and reopening starts fresh', async (outcome) => {
  const p = setup(), d = deferred(); clipboard(d.write); fireEvent.click(copy());
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  const trigger = screen.getByRole('button', { name: 'Connect wallet' }); expect(document.activeElement).toBe(trigger);
  await d.finish(outcome); expect(document.activeElement).toBe(trigger); expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.click(trigger); expect(status().textContent).toBe(''); expect(copy().getAttribute('aria-disabled')).toBe('false');
  expect(p.request).not.toHaveBeenCalled(); expect(p.wallet.getSnapshot().selected).toBeNull();
});

test.each(['resolve', 'reject'] as const)('native hash navigation clears a pending %s without accepting its late feedback', async (outcome) => {
  setup(); const d = deferred(); clipboard(d.write); fireEvent.click(copy());
  act(() => { window.history.replaceState(null, '', '/?gateway=three#/status'); window.dispatchEvent(new HashChangeEvent('hashchange')); });
  expect(status().textContent).toBe(''); copy().focus(); await d.finish(outcome);
  expect(status().textContent).toBe(''); expect(document.activeElement).toBe(copy()); expect(screen.queryByRole('textbox')).toBeNull();
  const write = vi.fn().mockResolvedValue(undefined); clipboard(write);
  await act(async () => { fireEvent.click(copy()); }); expect(write).toHaveBeenCalledExactlyOnceWith(window.location.href);
});

test.each(['missing', 'throws'] as const)('a retry with a still-%s clipboard selects the entire link again', async (kind) => {
  setup();
  if (kind === 'missing') vi.stubGlobal('navigator', {});
  else clipboard(() => { throw new Error('unavailable'); });
  await act(async () => { fireEvent.click(copy()); }); field().setSelectionRange(3, 8); copy().focus();
  await act(async () => { fireEvent.click(copy()); });
  expect(document.activeElement).toBe(field()); expect(field().value.slice(field().selectionStart, field().selectionEnd)).toBe(window.location.href);
});

test('a later clipboard failure replaces success with manual instructions without changing the page or wallet storage', async () => {
  const p = setup(), before = window.location.href, set = vi.spyOn(p.storage, 'setItem');
  const write = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied')); clipboard(write);
  await act(async () => { fireEvent.click(copy()); }); expect(status().textContent).toBe('Link copied. Paste it in the wallet app browser.');
  await act(async () => { fireEvent.click(copy()); }); expect(status().textContent).toContain('Could not copy automatically.');
  expect(window.location.href).toBe(before); expect(set).not.toHaveBeenCalled(); expect(p.request).not.toHaveBeenCalled();
});
