// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StatusClient } from '../../src/chain/statusClient.ts';
import { t } from '../../src/copy/en.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { flush } from '../helpers/fakeSession.ts';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const select = (name: string): HTMLSelectElement => screen.getByRole('combobox', { name });
const from = () => select('From Home');
const to = () => select('To Home');
const flip = (): HTMLButtonElement => screen.getByRole('button', { name: t('swap.flip') });

async function local() {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fixtures only')));
  let paused = false;
  vi.spyOn(StatusClient.prototype, 'allows').mockImplementation(op => op !== 'swap' || !paused);
  const m = mountApp({ capable: false, net: { ...TESTNET, label: 'Home',
    assets: { ...TESTNET.assets, USDT: { ...TESTNET.assets.USDT!, symbol: 'USD' } } } });
  await settle(m);
  const pause = (value: boolean) => { paused = value; };
  const refresh = async () => act(async () => { await m.services().status!.refresh(); await flush(); });
  return { m, user: userEvent.setup(), swap: m.services().swap!, pause, refresh };
}

test('either local balance reverses the pair and clears the price without losing exact output', async () => {
  const { user, swap, m } = await local();
  expect([...from().options].map(o => o.textContent)).toEqual(['PDEX on Home', 'USD on Home']);
  expect([from().value, to().value]).toEqual(['PDEX', 'USDT']);
  await user.type(screen.getByLabelText('You receive USD'), '1');
  await act(async () => { m.timers.runAll(); await flush(); });
  const price = swap.getSnapshot().quote;
  expect(price).toBeTruthy();
  fireEvent.change(to(), { target: { value: 'USDT' } });
  expect(swap.getSnapshot().quote).toBe(price);
  await user.selectOptions(from(), 'USDT');
  expect(swap.getSnapshot()).toMatchObject({ form: { kind: 'exactOut', from: 'USDT', text: '' }, quote: null });
  expect([from().value, to().value]).toEqual(['USDT', 'PDEX']);
  expect(screen.getByLabelText('You receive PDEX')).toBeTruthy();
  const release = m.f.holdQuotes(), calls = m.f.counts.quote;
  await user.type(screen.getByLabelText('You pay USD'), '8');
  await act(async () => { m.timers.runAll(); await flush(); });
  expect(m.f.counts.quote).toBeGreaterThan(calls);
  await user.selectOptions(to(), 'USDT');
  await act(async () => { release(); m.timers.runAll(); await flush(); });
  expect(swap.getSnapshot()).toMatchObject({ form: { kind: 'exactIn', from: 'PDEX', text: '' }, quote: null });
  await user.click(flip());
  expect([from().value, to().value]).toEqual(['USDT', 'PDEX']);
  expect(m.f.sent).toHaveLength(0);
  expect(m.send).not.toHaveBeenCalled();
});

test('a late pause blocks reversal, explains why and retains the entry through reopening', async () => {
  const { user, swap, pause, refresh } = await local();
  await user.type(screen.getByLabelText('You pay PDEX'), '2');
  pause(true);
  fireEvent.change(to(), { target: { value: 'PDEX' } });
  expect(swap.getSnapshot().form).toMatchObject({ from: 'PDEX', text: '2' });
  for (const control of [from(), to(), flip()]) {
    if (control !== flip()) expect(control.disabled).toBe(true);
    expect(document.getElementById(control.getAttribute('aria-describedby')!)?.textContent).toContain('You cannot start this swap right now.');
  }
  expect([from().value, to().value]).toEqual(['PDEX', 'USDT']);
  expect(screen.getByRole('link', { name: t('move.statusLink') }).getAttribute('href')).toBe('/status');
  expect(flip().getAttribute('aria-disabled')).toBe('true');
  flip().focus();
  expect(document.activeElement).toBe(flip());
  await user.keyboard('{Enter}');
  expect(swap.getSnapshot().form).toMatchObject({ from: 'PDEX', text: '2' });
  pause(false); await refresh();
  expect(from().disabled).toBe(false);
  pause(true); await refresh();
  expect(to().disabled).toBe(true);
  expect(screen.getByRole('link', { name: t('move.statusLink') }).getAttribute('href')).toBe('/status');
  pause(false); await refresh();
  expect(flip().getAttribute('aria-disabled')).toBeNull();
  expect(swap.getSnapshot().form.text).toBe('2');
});

test('the flip shortcut rechecks runtime availability at activation', async () => {
  const { m, swap } = await local();
  const session = m.services().session!, caps = session.capabilities();
  vi.spyOn(session, 'capabilities').mockReturnValue({ ...caps, signing: { ok: false, reason: 'runtime.checking' } });
  fireEvent.click(flip());
  expect(swap.getSnapshot().form.from).toBe('PDEX');
  expect(from().disabled).toBe(true);
});
