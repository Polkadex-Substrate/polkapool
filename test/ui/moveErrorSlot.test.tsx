// @vitest-environment happy-dom
// UI-7 and UI-8: the Move screen shows one error, always the latest; an unknown error while only reading a
// route says nothing was sent; an unknown key never claims a fee.
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../src/copy/en.ts';
import { EvmBridge } from '../../src/bridge/evm.ts';
import { loaders } from '../../src/features/bridge/loaders.ts';
import { connectPolkadex, mountApp, settle } from '../helpers/mountApp.tsx';
import { moveSetup } from '../helpers/moveSetup.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { movesKey } from '../../src/features/bridge/shared.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { memoryStorage } from '../helpers/fakeSession.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { CONTRACT, ETH } from '../helpers/moveSetup.ts';
import { pickDirection } from '../helpers/direction.ts';

beforeAll(async () => { await Promise.all([loaders.screen(), loaders.controller()]); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const alerts = () => [...document.querySelectorAll('[role="alert"].issue-block')];

async function openOut(user: ReturnType<typeof userEvent.setup>, storage = memoryStorage()) {
  const m = mountApp({ storage }); await settle(m);
  await user.click(await screen.findByRole('button', { name: t('move.across') }));
  await connectPolkadex(user);
  await pickDirection(user, 'out');
  return m;
}

test('an unknown error while checking the route says nothing was sent (UI-8)', async () => {
  const user = userEvent.setup(); await openOut(user);
  vi.spyOn(EvmBridge.prototype, 'checkRoute').mockRejectedValue(new Error('socket closed'));
  await user.click(screen.getByRole('checkbox', { name: /Swap tPDEX|Swap PDEX|swap/i }));
  await user.type(screen.getByLabelText(/^Amount/), '1');
  await user.click(screen.getByRole('button', { name: t('move.startSwap') }));
  expect((await screen.findByRole('alert')).textContent).toBe(t('move.routeUnchecked'));
  // A failed route check cannot quote either step. Keep the delivery warning.
  expect(document.querySelector('.move-card .quote-essentials')).toBeNull();
  expect(screen.getByText(t('move.expiryNoteNone'))).toBeTruthy();
  // The no-refund caution is amber like the Pool risk box, not a blue info box (#260 review).
  expect(screen.getByText(t('move.expiryNoteNone')).className).toBe('note note-warn');
  expect(document.body.textContent).not.toMatch(/network fee/);
});

test('the later error replaces an earlier one and never shows two (UI-7)', async () => {
  const user = userEvent.setup(); await openOut(user);
  vi.spyOn(EvmBridge.prototype, 'checkRoute').mockRejectedValue(new Error('socket closed'));
  await user.click(screen.getByRole('checkbox', { name: /Swap tPDEX|Swap PDEX|swap/i }));
  await user.type(screen.getByLabelText(/^Amount/), '1');
  await user.click(screen.getByRole('button', { name: t('move.startSwap') }));
  expect((await screen.findByRole('alert')).textContent).toBe(t('move.routeUnchecked'));
  await user.click(screen.getByRole('checkbox', { name: /Swap tPDEX|Swap PDEX|swap/i }));
  expect(alerts()).toHaveLength(0);
  await user.type(screen.getByLabelText(/^Amount/), '1');
  await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), '0x11');
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  expect(alerts()).toHaveLength(1);
  expect(alerts()[0]!.textContent).toBe(t('move.evmAddress'));
});

test('with the review sheet open exactly one alert carries the move error, inside the sheet, in the issue style (UI-7)', async () => {
  const user = userEvent.setup(); const m = await openOut(user);
  await user.type(screen.getByLabelText(/^Amount/), '1'); await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), ETH);
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  const dialog = await screen.findByRole('dialog');
  act(() => { m.services().move!.setError('move.changed'); });
  expect(alerts()).toHaveLength(1);
  expect(within(dialog).getByRole('alert').textContent).toBe(t('move.changed'));
  expect(within(dialog).getByRole('alert').className).toContain('issue-block');
});

test('the controller has one error slot: setError replaces, clearError empties, failRoute maps unknown errors (UI-7, UI-8)', async () => {
  const f = moveSetup();
  const seen: Array<string | null> = [];
  f.c.subscribe(() => seen.push(f.c.getSnapshot().error));
  f.c.setError('move.smallProceeds'); f.c.setError('move.paused', { x: '1' });
  expect(f.c.getSnapshot()).toMatchObject({ error: 'move.paused', errorVars: { x: '1' } });
  f.c.clearError(); expect(f.c.getSnapshot()).toMatchObject({ error: null, errorVars: null });
  const before = f.c.getSnapshot().errorSeq;
  f.c.setError('move.paused'); f.c.clearError(); f.c.setError('move.paused');
  expect(f.c.getSnapshot().errorSeq).toBe(before + 2);
  f.c.failRoute(new Error('socket closed')); expect(f.c.getSnapshot().error).toBe('move.routeUnchecked');
  f.c.failRoute(new Error('move.paused')); expect(f.c.getSnapshot().error).toBe('move.paused');
  f.c.failRoute('not an error'); expect(f.c.getSnapshot().error).toBe('move.routeUnchecked');
  f.c.stop();
});

test('a failed review reports the read error in the form above the delivered move', async () => {
  const user = userEvent.setup(), storage = memoryStorage();
  storage.setItem(movesKey(TESTNET.id), encodeMoves([savedMove({ state: 'delivered' })]));
  await openOut(user, storage);
  const delivered = await screen.findByText(t('move.state.delivered'));
  vi.spyOn(EvmBridge.prototype, 'checkRoute').mockRejectedValue(new Error('move.rpc'));
  const amount = screen.getByLabelText(/^Amount/);
  await user.clear(amount);
  await user.type(amount, '1');
  await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), ETH);
  const review = screen.getByRole('button', { name: t('move.review') });
  await user.click(review);
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toBe(t('move.rpc'));
  expect(review.closest('form')!.contains(alert)).toBe(true);
  expect(alert.compareDocumentPosition(delivered) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByText(t('move.state.delivered'))).toBe(delivered);
});

test.each([true, false])('Review move retries a rate-limited read once, capped at three seconds (recovers: %s)', async (recovers) => {
  const user = userEvent.setup(), m = await openOut(user);
  await user.type(screen.getByLabelText(/^Amount/), '1');
  await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), ETH);
  const limited = () => new Response(null, { status: 429, headers: { 'Retry-After': '90' } });
  const fetch = vi.fn().mockResolvedValueOnce(limited()).mockImplementation(async (_url, init) => {
    const { id, method } = JSON.parse(init.body);
    return recovers && method === 'eth_chainId' ? Response.json({ id, result: '0xaa36a7' }) : limited();
  });
  vi.stubGlobal('fetch', fetch);
  let evm!: EvmBridge;
  vi.spyOn(EvmBridge.prototype, 'checkRoute').mockImplementation(async function (this: EvmBridge) {
    evm = this;
    await this.identity();
    return CONTRACT;
  });
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  expect(fetch).toHaveBeenCalledTimes(1);
  expect((screen.getByRole('button', { name: t('move.checking') }) as HTMLButtonElement).disabled).toBe(true);
  expect(m.timers.delays.at(-1)).toBe(3000);
  await act(async () => { m.timers.runAll(); });
  if (recovers) {
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(alerts()).toHaveLength(0);
  } else {
    expect((await screen.findByRole('alert')).textContent).toBe(t('move.rpc'));
  }
  expect(fetch).toHaveBeenCalledTimes(2);
  await expect(evm.rpc('eth_sendRawTransaction', ['0x00'])).rejects.toThrow('move.rpc');
  expect(fetch).toHaveBeenCalledTimes(3);
});
