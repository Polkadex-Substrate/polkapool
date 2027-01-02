// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StatusClient } from '../../src/chain/statusClient.ts';
import { t } from '../../src/copy/en.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { flush } from '../helpers/fakeSession.ts';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { currentDirection, directionButton, findDirection, pickDirection } from '../helpers/direction.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const select = (name: string): HTMLSelectElement => screen.getByRole('combobox', { name });
const description = (control: HTMLElement) => document.getElementById(control.getAttribute('aria-describedby')!)!.textContent?.trim();
/** The way the arrow leads to is closed: it says so and a press does nothing. */
const closed = () => directionButton().getAttribute('aria-disabled') === 'true';
const first = (): HTMLInputElement => screen.getByRole('checkbox', { name: /First swap/ });
const primary = (): HTMLButtonElement => document.querySelector('.move-card button[type=submit]')!;
async function openMove(net = TESTNET) {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fixtures only')));
  let paused = '';
  vi.spyOn(StatusClient.prototype, 'allows').mockImplementation(op => op !== paused);
  const m = mountApp({ net }), user = userEvent.setup();
  await settle(m);
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  await findDirection();
  const move = m.services().move!;
  const block = (key: string) => { paused = key; };
  const refresh = async (key: string) => {
    block(key);
    await act(async () => { await m.services().status!.refresh(); await flush(); });
  };
  return { user, m, move, block, refresh };
}

test('direct transfers link both configured balances in either direction and discard stale amounts', async () => {
  const { user, move } = await openMove({ ...TESTNET, label: 'Home', bridge: { ...TESTNET.bridge!, chainName: 'Peer' },
    assets: { ...TESTNET.assets, USDT: { ...TESTNET.assets.USDT!, symbol: 'USD' } } });
  const from = select('From Peer'), to = select('To Home');
  expect([...from.options].map(o => o.textContent)).toEqual(['PDEX', 'USD']);
  expect(from.value).toBe('PDEX');
  await user.type(screen.getByLabelText('Amount of PDEX'), '123');
  act(() => move.confirmRecipient(true));
  await user.selectOptions(from, 'USDT');
  expect(to.value).toBe('USDT');
  expect(move.getSnapshot()).toMatchObject({ form: { asset: 'USDT', text: '' }, recipientConfirmed: false });
  await user.type(screen.getByLabelText('Amount of USD'), '5');
  await pickDirection(user, 'out');
  expect(select('From Home').value).toBe('USDT');
  expect(select('To Peer').value).toBe('USDT');
  expect(move.getSnapshot().form.text).toBe('');
  await user.selectOptions(select('To Peer'), 'PDEX');
  expect(select('From Home').value).toBe('PDEX');
  expect(first().checked).toBe(false);
});

test('outgoing swaps show the actual spend asset and never silently restore a swap after reversing', async () => {
  const { user, move, m } = await openMove();
  await pickDirection(user, 'out');
  await user.click(first());
  const from = select('From Polkadex testnet'), to = select('To Sepolia');
  expect([from.value, to.value]).toEqual(['USDT', 'PDEX']);
  await user.type(screen.getByLabelText('Amount of tUSDT'), '4');
  await user.selectOptions(from, 'PDEX');
  expect([from.value, to.value]).toEqual(['PDEX', 'USDT']);
  expect(move.getSnapshot()).toMatchObject({ form: { asset: 'USDT', text: '' }, workspace: { swapFirst: true, route: null } });
  await user.selectOptions(to, 'PDEX');
  expect(from.value).toBe('USDT');
  await pickDirection(user, 'in');
  expect(select('From Sepolia').value).toBe('PDEX');
  expect(select('To Polkadex testnet').value).toBe('PDEX');
  await pickDirection(user, 'out');
  expect(first().checked).toBe(false);
  expect(m.send).not.toHaveBeenCalled();
  expect(m.chain.send).not.toHaveBeenCalled();
});

test('an unavailable reverse direction is explained and cannot replace the selected pair', async () => {
  const { user, move, refresh, block } = await openMove();
  await user.type(screen.getByLabelText('Amount of PDEX'), '45');
  const original = move.getSnapshot().form;
  block('moveOut');
  await user.click(directionButton());
  expect(move.getSnapshot().form).toBe(original);
  expect(move.getSnapshot().error).toBeNull();
  expect(closed()).toBe(true);
  expect(description(directionButton())).toBe('Polkadex testnet to Sepolia is closed. ' + t('status.dir.why.unverified') + ' Help with moves');
  expect(screen.getByRole('link', { name: 'Help with moves' }).getAttribute('href')).toBe('/help?topic=move-closed');
  expect(primary().disabled).toBe(false);
  await refresh('moveIn');
  expect(description(directionButton())).toBe('Sepolia to Polkadex testnet is closed. ' + t('status.dir.why.unverified') + ' Help with moves');
  expect(closed()).toBe(false);
  expect(primary().disabled).toBe(true);
  expect(select('From Sepolia').disabled).toBe(true);
  expect(select('To Polkadex testnet').disabled).toBe(true);
  await pickDirection(user, 'out');
  expect(primary().disabled).toBe(true);
  await user.type(screen.getByLabelText('Amount of PDEX'), '2');
  expect(primary().disabled).toBe(false);
});

test.each(['swap', 'routeSell'])('a %s pause freezes a mixed pair but still lets the user choose direct', async key => {
  const { user, move, refresh, m } = await openMove();
  await pickDirection(user, 'out');
  await user.click(first());
  await user.type(screen.getByLabelText('Amount of tUSDT'), '5');
  await refresh(key);
  expect(primary().disabled).toBe(true);
  expect(first().checked).toBe(true);
  expect(first().disabled).toBe(false);
  expect(document.getElementById(first().getAttribute('aria-describedby')!)!.textContent).toBe('You cannot pair this move with this swap right now.');
  for (const name of ['From Polkadex testnet', 'To Sepolia']) {
    expect(select(name).disabled).toBe(true);
    expect(select(name).getAttribute('aria-describedby')).toBe(first().getAttribute('aria-describedby'));
  }
  expect(move.getSnapshot().form.text).toBe('5');
  await user.click(first());
  expect(move.getSnapshot().form.text).toBe('');
  expect(first().disabled).toBe(true);
  expect(primary().disabled).toBe(true);
  await user.type(screen.getByLabelText('Amount of PDEX'), '2');
  expect(primary().disabled).toBe(false);
  expect(m.chain.send).not.toHaveBeenCalled();
});

test('a stale optional step and stale token edits are refused before changing the form', async () => {
  const { user, move, m, block } = await openMove();
  await pickDirection(user, 'out');
  await user.type(screen.getByLabelText('Amount of PDEX'), '2');
  const original = move.getSnapshot().form;
  block('routeSell'); await user.click(first());
  expect(first().checked).toBe(false);
  expect(first().disabled).toBe(true);
  expect(move.getSnapshot().error).toBeNull();
  expect(primary().disabled).toBe(false);
  block('moveOut'); await user.selectOptions(select('To Sepolia'), 'USDT');
  expect(move.getSnapshot().form).toBe(original);
  expect(primary().disabled).toBe(true);
  const review = vi.spyOn(move, 'review');
  fireEvent.submit(primary().closest('form')!);
  expect(review).not.toHaveBeenCalled();
  expect(m.chain.send).not.toHaveBeenCalled();
});

test('a paused swap keeps a single Status link even when switching to direct', async () => {
  const { user, refresh } = await openMove();
  await pickDirection(user, 'out');
  await user.click(first());
  await refresh('swap');
  const status = () => screen.getByRole('link', { name: t('move.statusLink') }).getAttribute('href');
  expect(status()).toBe('/status');
  await user.click(first());
  expect(status()).toBe('/status');
});

test('a pause between render and submit explains the refusal without starting a review', async () => {
  const { block, move } = await openMove();
  const review = vi.spyOn(move, 'review');
  block('moveIn');
  fireEvent.submit(primary().closest('form')!);
  expect(review).not.toHaveBeenCalled();
  expect(primary().disabled).toBe(true);
  expect(screen.getByRole('link', { name: t('move.statusLink') })).toBeTruthy();
});

test('the transfer introduction does not promise a swap after every move', async () => {
  await openMove();
  expect(screen.getByText('You can include a swap on Polkadex.')).toBeTruthy();
  expect(screen.getAllByText(/^Move tokens between/)).toEqual([screen.getByRole('heading', { level: 1 })]);
  expect(select('From Sepolia').value).toBe(select('To Polkadex testnet').value);
});

test('a full transfer pause locks even a checked swap until the direction reopens', async () => {
  const { user, move, refresh } = await openMove();
  await pickDirection(user, 'out');
  await user.click(first());
  await user.type(screen.getByLabelText('Amount of tUSDT'), '7');
  await refresh('moveOut');
  expect(first().disabled).toBe(true);
  expect(first().checked).toBe(true);
  expect(primary().disabled).toBe(true);
  for (const name of ['From Polkadex testnet', 'To Sepolia']) {
    expect(select(name).disabled).toBe(true);
    expect(select(name).getAttribute('aria-describedby')).toBe(directionButton().getAttribute('aria-describedby'));
  }
  await refresh('');
  expect(first().disabled).toBe(false);
  expect(first().checked).toBe(true);
  expect(primary().disabled).toBe(false);
  expect(move.getSnapshot().form.text).toBe('7');
});

test('late signing unavailability blocks the outgoing choice but leaves incoming transfers usable', async () => {
  const { user, move, m } = await openMove();
  await user.type(screen.getByLabelText('Amount of PDEX'), '2');
  const session = m.services().session!, caps = session.capabilities();
  vi.spyOn(session, 'capabilities').mockReturnValue({ ...caps, signing: { ok: false, reason: 'runtime.approvalsUnavailable' } });
  await user.click(directionButton());
  expect(move.getSnapshot().form.direction).toBe('in');
  expect(closed()).toBe(true);
  expect(primary().disabled).toBe(false);
});

test('outgoing review rechecks runtime signing at submit and preserves the selected token', async () => {
  const { user, move, m } = await openMove();
  await pickDirection(user, 'out');
  await user.selectOptions(select('To Sepolia'), 'USDT');
  const review = vi.spyOn(move, 'review'), session = m.services().session!, caps = session.capabilities();
  vi.spyOn(session, 'capabilities').mockReturnValue({ ...caps, signing: { ok: false, reason: 'runtime.checking' } });
  fireEvent.submit(primary().closest('form')!);
  expect(review).not.toHaveBeenCalled();
  expect(primary().disabled).toBe(true);
  expect(select('To Sepolia').value).toBe('USDT');
  expect(first().disabled).toBe(true);
  expect(description(primary())).toBe('Polkadex testnet to Sepolia is closed. You cannot approve on Polkadex right now. Help with moves');
});

test('the arrow names the configured networks and cannot lead to a closed way', async () => {
  const { user, refresh } = await openMove({ ...TESTNET, label: 'Home', bridge: { ...TESTNET.bridge!, chainName: 'Peer' } });
  const leads = () => directionButton().getAttribute('aria-label');
  expect(leads()).toBe('Send the other way: Home to Peer');
  await pickDirection(user, 'out');
  expect(leads()).toBe('Send the other way: Peer to Home');
  await refresh('moveIn');
  expect(closed()).toBe(true);
  await user.click(directionButton());
  expect(leads()).toBe('Send the other way: Peer to Home');
  expect(currentDirection()).toBe('out');
});

test('one shared notice explains a pause in both directions and disappears on recovery', async () => {
  const { m, move } = await openMove();
  const gate = vi.spyOn(StatusClient.prototype, 'allows').mockReturnValue(false);
  act(() => move.clearError());
  expect(description(directionButton())).toBe('Both ways are closed. ' + t('status.dir.why.unverified') + ' Help with moves');
  expect(closed()).toBe(true);
  gate.mockReturnValue(true);
  act(() => move.clearError());
  expect(description(directionButton())).toBe(t('move.linkedWay'));
  expect(closed()).toBe(false);
  expect(screen.queryByRole('link', { name: 'Help with moves' })).toBeNull();
  expect(m.chain.send).not.toHaveBeenCalled();
});
