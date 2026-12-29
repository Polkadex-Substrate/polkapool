// @vitest-environment happy-dom
// UI-21: what Status says about time-based rows is still true ten minutes later.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { MemoryRouter } from 'react-router-dom';
import { StatusPage } from '../../src/features/status/StatusPage.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import type { StatusState } from '../../src/core/status/statusFile.ts';
import { t } from '../../src/copy/en.ts';
import { setupM6, m6Stops } from '../helpers/m6Setup.tsx';

afterEach(() => { cleanup(); vi.useRealTimers(); m6Stops.splice(0).forEach((s) => s()); vi.restoreAllMocks(); });
const build = { version: '0.1.0', commit: 'abc1234', network: TESTNET.id };
const body = { v: 1, network: 'polkadex-testnet', seq: 12, issuedAt: 1, mode: 'normal', off: [], messageKey: null } as never;

async function open(own = true) {
  const m = await setupM6(TESTNET);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  let state: StatusState = { kind: 'verified', body };
  let nowMs = 50_000;
  const f = m.svc.factories as unknown as { now: () => number; setTimeout: (fn: () => void, ms: number) => unknown; clearTimeout: (h: unknown) => void };
  f.now = () => nowMs;
  if (own) { f.setTimeout = (fn, ms) => globalThis.setTimeout(fn, ms); f.clearTimeout = (h) => globalThis.clearTimeout(h as number); }
  else { delete (f as Partial<typeof f>).setTimeout; delete (f as Partial<typeof f>).clearTimeout; }
  m.svc.status = { getSnapshot: () => state, hasRecentStatus: () => nowMs < 100_000, allows: () => state.kind === 'verified' && nowMs < 100_000, subscribe: () => () => {} } as never;
  const view = render(<MemoryRouter><StatusPage net={TESTNET} build={build} loadRelease={async () => null} /></MemoryRouter>);
  // A status that stops being readable (no expiry any more, DECISIONS 262) is the time-based change left.
  return { view, expire: () => { nowMs = 200_000; state = { kind: 'unverified', reason: 'unreachable' }; } };
}
const swaps = () => document.querySelector('[data-status-gate]')!.textContent;
const file = () => document.querySelector('[data-row="file"] dd')!.textContent;

test('a status that stops being readable while the page is open flips the rows within a minute, with no other change', async () => {
  const h = await open();
  expect(swaps()).toBe(t('status.newOps.on'));
  h.expire();
  act(() => { vi.advanceTimersByTime(59_000); }); expect(swaps()).toBe(t('status.newOps.on'));
  act(() => { vi.advanceTimersByTime(1_000); });
  expect(swaps()).toBe(t('status.newOps.off')); expect(file()).toBe(t('status.file.unverified.unreachable'));
});
test('the tab becoming visible again re-reads at once', async () => {
  const h = await open(); h.expire();
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(swaps()).toBe(t('status.newOps.off'));
});
test('the timer is cleared on unmount and the connection row is not a live region', async () => {
  const h = await open();
  expect(document.querySelector('[data-row="file"]')).toBeTruthy();
  const conn = [...document.querySelectorAll('.status-row')].find((r) => r.querySelector('dt')!.textContent === t('status.row.connection'))!;
  expect(conn.querySelector('[role="status"]')).toBeNull();
  h.view.unmount(); expect(vi.getTimerCount()).toBe(0);
});
test('the page reads time only from the injected clock', () => {
  const src = readFileSync('src/features/status/StatusPage.tsx', 'utf8');
  // Review S5 L4: no other spelling of the wall clock either.
  for (const clock of ['Date.now', 'new Date(', 'performance.now']) expect(src).not.toContain(clock);
});
test('without injected timers the page falls back to the global ones and still ticks and clears', async () => {
  const h = await open(false); h.expire();
  act(() => { vi.advanceTimersByTime(60_000); });
  expect(swaps()).toBe(t('status.newOps.off'));
  h.view.unmount(); expect(vi.getTimerCount()).toBe(0);
});
test('the tab becoming hidden re-reads nothing', async () => {
  const h = await open(); h.expire();
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  try { act(() => { document.dispatchEvent(new Event('visibilitychange')); }); expect(swaps()).toBe(t('status.newOps.on')); }
  finally { delete (document as unknown as Record<string, unknown>).visibilityState; }
});
