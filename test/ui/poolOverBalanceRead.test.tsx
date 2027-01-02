// @vitest-environment happy-dom
// #330. On Pool, Add over the balance and a Withdraw short of PDEX for the
// fee must keep their error and disabled button while the next block is read.
// #232's queue stays for a form whose last full check found nothing blocking.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PoolPage } from '../../src/features/pool/PoolPage.tsx';
import { t } from '../../src/copy/en.ts';
import { setupM6, m6Stops, M6_ACCOUNT } from '../helpers/m6Setup.tsx';
import { flush, LP_SUPPLY, P, R_PDEX, R_USDT } from '../helpers/fakeSession.ts';

afterEach(() => { cleanup(); m6Stops.splice(0).forEach(stop => stop()); vi.restoreAllMocks(); });

const NOT_ENOUGH = 'Not enough PDEX for this deposit.';
const FEE_SHORT = 'more for the network fee';
const INSUFFICIENT = t('pool.cta.notEnough', { asset: 'PDEX' });
const poor = { native: { free: 0n, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'Liquid' as const } };
const rich = { native: { free: 5000n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 50_000_000_000n, status: 'Liquid' as const } };
const healthy = { native: { free: 1000n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 50_000_000n, status: 'Liquid' as const } };

const cases = [
  // Add 1000 PDEX from a wallet of 1000 PDEX: 1 PDEX and the fee must stay.
  { mode: 'add' as const, code: 'notEnough', text: NOT_ENOUGH, enough: rich },
  // Withdraw 25% of the shares with no PDEX for the network fee.
  { mode: 'remove' as const, code: 'feeShort', text: FEE_SHORT, enough: healthy },
];

/** The Pool controller alone, with the over-balance form checked at the current block. */
async function blocked(mode: 'add' | 'remove') {
  const m = await setupM6();
  m.swap.stop();
  m.f.setHeld(LP_SUPPLY / 10n);
  if (mode === 'remove') m.f.setBalances(poor);
  m.pool.setActive(true); m.f.emitHead(11); await flush();
  if (mode === 'add') m.pool.setAddText('PDEX', '1000');
  else { m.pool.setTab('remove'); m.pool.setPercent(25); }
  await flush();
  const code = () => m.pool.getSnapshot()[mode].issues[0]?.code;
  return { ...m, code };
}

/** The Pool card over the balance, then the next block's read held. */
async function duringRead(mode: 'add' | 'remove', text: string) {
  const m = await blocked(mode);
  render(<MemoryRouter><PoolPage /></MemoryRouter>);
  const live = document.querySelector('#pool-issue')!;
  const button = screen.getByRole('button', { name: INSUFFICIENT }) as HTMLButtonElement;
  expect(live.textContent).toContain(text);
  expect(button.disabled).toBe(true);
  const release = m.f.holdPool();
  await act(async () => { m.f.emitHead(12); await flush(); });
  expect(m.pool.getSnapshot().fresh).toBe(false); // the read is still running
  return { ...m, live, button, release };
}

test.each(cases)('$mode keeps its $code error on screen while the next block is read', async ({ mode, code, text }) => {
  const { live, code: first } = await duringRead(mode, text);
  expect(first()).toBe(code);
  expect(live.textContent).toContain(text);
  expect(live.textContent).not.toContain(t('value.updating'));
});

test.each(cases)('$mode: the button stays a disabled "Not enough PDEX" and Review is not offered', async ({ mode, text }) => {
  const { button, pool } = await duringRead(mode, text);
  expect(button.disabled).toBe(true);
  expect(button.textContent).toBe(INSUFFICIENT);
  expect(pool.getSnapshot().reviewWait).toBeNull();
});

test.each(cases)('$mode: a click or Enter during the read queues nothing, and the read ends as it began', async ({ mode, code, text }) => {
  const { button, live, pool, f, release, code: first } = await duringRead(mode, text);
  fireEvent.click(button);
  fireEvent.submit(button.closest('form')!);
  act(() => { pool.openReview(); });
  expect(pool.getSnapshot().reviewWait).toBeNull();
  expect(live.textContent).not.toContain(t('review.checkingPrice'));
  await act(async () => { release(); await flush(); });
  expect(pool.getSnapshot().fresh).toBe(true);
  expect(first()).toBe(code);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(pool.getSnapshot().review).toBeNull();
  expect(live.textContent).toContain(text);
  expect(button.disabled).toBe(true);
  expect(button.textContent).toBe(INSUFFICIENT);
  expect(f.sent).toHaveLength(0);
});

// Moved from reviewRefresh.test.tsx (#232) with the new expectation, as #332 did for Swap.
test.each(cases)('$mode: after a balance block, a press waits for a full check that finds nothing blocking', async ({ mode, code, enough }) => {
  const { pool, f, code: first } = await blocked(mode);
  expect(first()).toBe(code);
  let release!: () => void;
  vi.spyOn(f.session, 'balances').mockReturnValueOnce(new Promise(resolve => { release = () => resolve(enough); }));
  const read = f.holdPool(); f.emitHead(12); await flush(); pool.openReview();
  expect(pool.getSnapshot()).toMatchObject({ reviewWait: null, review: null });
  expect(first()).toBe(code);
  read(); await flush();
  expect(first()).toBe(code); // the balance is still being read
  f.setBalances(enough);
  release(); await flush();
  expect(pool.getSnapshot()[mode].issues).toEqual([]); // the full check replaced the block
  expect(pool.getSnapshot().review).toBeNull(); // the early press was not kept
  const next = f.holdPool(); f.emitHead(13); await flush(); pool.openReview();
  expect(pool.getSnapshot().reviewWait).toBe('checking');
  next(); await flush();
  expect(pool.getSnapshot().review).not.toBeNull();
  expect(f.sent).toHaveLength(0);
});

test.each(cases)('$mode: a full check that finds the other block replaces the kept one', async ({ mode, code }) => {
  const { pool, f, code: first } = await blocked(mode);
  expect(first()).toBe(code);
  // Spent elsewhere: no PDEX for the fee either way, so the Add block becomes feeShort.
  f.setBalances(poor);
  f.emitHead(12); await flush();
  expect(first()).toBe('feeShort');
  f.setBalances(healthy);
  const read = f.holdPool(); f.emitHead(13); await flush();
  expect(first()).toBe('feeShort');
  read(); await flush();
  expect(first()).toBe(mode === 'add' ? 'notEnough' : undefined);
  expect(pool.getSnapshot().reviewWait).toBeNull();
});

test.each(cases.flatMap(c => ['input', 'extension'].map(change => ({ ...c, change }))))('$mode: a new $change during the read drops the kept error', async ({ mode, code, change }) => {
  const { pool, f, code: first } = await blocked(mode);
  f.holdPool(); f.emitHead(12); await flush();
  expect(first()).toBe(code);
  if (change === 'input') { if (mode === 'add') pool.setAddText('PDEX', '999'); else pool.setPercent(50); }
  if (change === 'extension') pool.setAccount({ address: M6_ACCOUNT, source: 'other', signer: {} });
  await flush();
  expect(first()).toBe('updating');
  expect(pool.getSnapshot().reviewWait).toBe('available');
});

test.each(cases)('$mode: only "Updating" gives way, a lost connection during the read is still shown', async ({ mode, code }) => {
  const { pool, f, code: first } = await blocked(mode);
  f.holdPool(); f.emitHead(12); await flush();
  expect(first()).toBe(code);
  f.setState('offline');
  expect(first()).toBe('offline');
  expect(pool.getSnapshot().reviewWait).toBeNull();
  f.setState('connected');
  expect(first()).toBe(code);
});

test.each(['add', 'remove'] as const)('%s: a price block keeps the queued review of #232', async mode => {
  const m = await setupM6();
  m.swap.stop();
  m.f.setHeld(LP_SUPPLY / 10n);
  // The pool moved far from the cross-checked reference reserves.
  m.f.setReserves([R_PDEX * 2n, R_USDT]);
  m.pool.setActive(true); m.f.emitHead(11); await flush();
  if (mode === 'add') m.pool.setAddText('PDEX', '10'); else { m.pool.setTab('remove'); m.pool.setPercent(25); }
  await flush();
  const first = () => m.pool.getSnapshot()[mode].issues[0]?.code;
  expect(m.pool.getSnapshot()[mode].issues[0]).toMatchObject({ code: 'deviationRefuse', severity: 'block' });
  m.f.holdPool(); m.f.emitHead(12); await flush();
  expect(first()).toBe('updating');
  expect(m.pool.getSnapshot().reviewWait).toBe('available');
});
