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
import { ETH } from '../helpers/moveSetup.ts';

beforeAll(async () => { await Promise.all([loaders.screen(), loaders.controller()]); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const alerts = () => [...document.querySelectorAll('[role="alert"].issue-block')];

async function openOut(user: ReturnType<typeof userEvent.setup>) {
  const m = mountApp(); await settle(m);
  await user.click(await screen.findByRole('button', { name: t('move.across') }));
  await connectPolkadex(user);
  await user.selectOptions(await screen.findByLabelText(t('move.direction')), 'out');
  return m;
}

test('an unknown error while checking the route says nothing was sent (UI-8)', async () => {
  const user = userEvent.setup(); await openOut(user);
  vi.spyOn(EvmBridge.prototype, 'checkRoute').mockRejectedValue(new Error('socket closed'));
  await user.click(screen.getByRole('checkbox', { name: /Swap tPDEX|Swap PDEX|swap/i }));
  await user.type(screen.getByLabelText(/^Amount/), '1');
  await user.click(screen.getByRole('button', { name: t('move.startSwap') }));
  expect((await screen.findByRole('alert')).textContent).toBe(t('move.routeUnchecked'));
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
