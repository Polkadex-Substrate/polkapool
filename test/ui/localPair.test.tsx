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

const select = (name: string): HTMLButtonElement => screen.getByRole('button', { name: new RegExp('^' + name + ' (PDEX|USD) Home$') });
const from = () => select('From');
const to = () => select('To');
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

test('both button names keep the visible token and network in order after a flip', async () => {
  const { user } = await local();
  const names = () => [from(), to()].map(button => button.getAttribute('aria-label'));
  expect(names()).toEqual(['From PDEX Home', 'To USD Home']);
  await user.click(flip());
  expect(names()).toEqual(['From USD Home', 'To PDEX Home']);
});

test('visible token and network are separate words in the button and its options', async () => {
  const { user } = await local();
  expect([from().textContent, to().textContent]).toEqual(['PDEX Home', 'USD Home']);
  await user.click(from());
  expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['PDEX Home', 'USD Home']);
});

test('either local balance reverses the pair and clears the price without losing exact output', async () => {
  const { user, swap, m } = await local();
  await user.click(from());
  expect(screen.getByRole('listbox', { name: 'From Home' })).toBeTruthy();
  expect(screen.getByRole('option', { name: 'PDEX Home' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByRole('option', { name: 'USD Home' }).querySelector('img')).toBeTruthy();
  await user.keyboard('{Escape}');
  expect(document.activeElement).toBe(from());
  expect([from().value, to().value]).toEqual(['PDEX', 'USDT']);
  await user.type(screen.getByLabelText('You receive USD'), '1');
  await act(async () => { m.timers.runAll(); await flush(); });
  const price = swap.getSnapshot().quote;
  expect(price).toBeTruthy();
  await user.click(to()); await user.keyboard('{Enter}');
  expect(swap.getSnapshot().quote).toBe(price);
  await user.click(from()); await user.keyboard('{ArrowDown}{Enter}');
  expect(swap.getSnapshot()).toMatchObject({ form: { kind: 'exactOut', from: 'USDT', text: '' }, quote: null });
  expect([from().value, to().value]).toEqual(['USDT', 'PDEX']);
  expect(screen.getByLabelText('You receive PDEX')).toBeTruthy();
  const release = m.f.holdQuotes(), calls = m.f.counts.quote;
  await user.type(screen.getByLabelText('You pay USD'), '8');
  await act(async () => { m.timers.runAll(); await flush(); });
  expect(m.f.counts.quote).toBeGreaterThan(calls);
  await user.click(to()); await user.click(screen.getByRole('option', { name: 'USD Home' }));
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
  await user.click(to());
  pause(true);
  await user.click(screen.getByRole('option', { name: 'PDEX Home' }));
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

test('typeahead, dismissal and an asynchronous pause cannot silently change the asset', async () => {
  const { user, pause, refresh, swap } = await local();
  from().focus();
  await user.keyboard('{ArrowDown}u');
  expect(document.activeElement).toBe(screen.getByRole('option', { name: 'USD Home' }));
  await user.tab();
  expect(screen.queryByRole('listbox')).toBeNull();
  await user.click(to());
  await user.click(document.body);
  expect(screen.queryByRole('listbox')).toBeNull();
  await user.click(from());
  pause(true); await refresh();
  expect(screen.queryByRole('listbox')).toBeNull();
  pause(false); await refresh();
  expect(from().getAttribute('aria-expanded')).toBe('false');
  expect(swap.getSnapshot().form.from).toBe('PDEX');
});

test('an internal pointer press with no next focus target still selects the option', async () => {
  const { user, swap } = await local();
  await user.click(from());
  const target = screen.getByRole('option', { name: 'USD Home' });
  fireEvent.pointerDown(target);
  fireEvent.blur(document.activeElement!, { relatedTarget: null });
  expect(target.isConnected).toBe(true);
  fireEvent.click(target);
  expect(swap.getSnapshot().form.from).toBe('USDT');
  expect(document.activeElement).toBe(from());
});

test('ArrowUp opens the menu and the non-color mark stays on the selection as focus moves', async () => {
  const { user } = await local();
  to().focus();
  await user.keyboard('{ArrowUp}{Home}');
  const current = screen.getByRole('option', { name: 'USD Home' });
  const other = screen.getByRole('option', { name: 'PDEX Home' });
  expect(document.activeElement).toBe(other);
  expect(current.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  expect(other.querySelector('svg')).toBeNull();
  await user.keyboard('{Escape}');
  expect(document.activeElement).toBe(to());
});
