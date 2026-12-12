// @vitest-environment happy-dom
// #232. Hold a real controller read at a block boundary, not the submit call.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PoolPage } from '../../src/features/pool/PoolPage.tsx';
import { SwapPage } from '../../src/features/swap/SwapPage.tsx';
import { t } from '../../src/copy/en.ts';
import { setupM6, m6Stops, M6_ACCOUNT } from '../helpers/m6Setup.tsx';
import { flush, LP_SUPPLY, R_PDEX, R_USDT } from '../helpers/fakeSession.ts';

afterEach(() => { cleanup(); m6Stops.splice(0).forEach(stop => stop()); vi.restoreAllMocks(); });
const modes = ['swap', 'add', 'remove'] as const;
async function ready(mode: typeof modes[number]) {
  const m = await setupM6();
  const { pool, swap, f } = m;
  if (mode !== 'swap') {
    f.setHeld(LP_SUPPLY / 10n);
    pool.setActive(true); f.emitHead(11); await flush();
    if (mode === 'add') pool.setAddText('PDEX', '10');
    else { pool.setTab('remove'); pool.setPercent(25); }
    await flush();
  }
  const ctl = mode === 'swap' ? swap : pool;
  const issues = () => mode === 'swap' ? swap.getSnapshot().preflight.issues : pool.getSnapshot()[mode].issues;
  expect(issues()).toEqual([]);
  const hold = () => mode === 'swap' ? f.holdQuotes() : f.holdPool();
  const label = t(mode === 'swap' ? 'swap.review' : mode === 'add' ? 'pool.cta.reviewAdd' : 'pool.cta.reviewRemove');
  return { ...m, ctl, hold, issues, label };
}

test.each(modes)('%s keeps Review usable, announces the wait, and opens exactly one fresh sheet', async mode => {
  const { ctl, f, hold, label, swap, pool } = await ready(mode);
  render(<MemoryRouter>{mode === 'swap' ? <SwapPage /> : <PoolPage />}</MemoryRouter>);
  const button = screen.getByRole('button', { name: label }) as HTMLButtonElement;
  const release = hold();
  const previous = swap.getSnapshot().quote!.amountOut;
  f.setHeld(LP_SUPPLY / 8n); f.setReserves([R_PDEX, R_USDT + 1000n]);
  await act(async () => { f.emitHead(12); await flush(); });
  expect(screen.getAllByText(t('value.updating')).length).toBeGreaterThan(0);
  expect(button.disabled).toBe(false);
  button.focus();
  fireEvent.click(button);
  expect(button.textContent).toBe('Checking the price');
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(document.activeElement).toBe(button);
  expect(document.querySelector(mode === 'swap' ? '#swap-issue' : '#pool-issue')!.textContent).toContain('Checking the price');
  fireEvent.click(button);
  expect(ctl.getSnapshot().review).toBeNull();
  await act(async () => { release(); await flush(); });
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(ctl.getSnapshot().review?.id).toBe(1);
  if (mode === 'swap') {
    expect(swap.getSnapshot().review!.quote.at.number).toBe(12);
    expect(swap.getSnapshot().review!.quote.amountOut).not.toBe(previous);
  } else {
    expect(pool.getSnapshot().review!.held).toBe(LP_SUPPLY / 8n);
    expect(pool.getSnapshot().review!.plan).toEqual(pool.getSnapshot()[mode].plan);
  }
  expect(f.sent).toHaveLength(0);
});

test.each(modes)('%s a later head supersedes the held read even if the old read returns first', async mode => {
  const { ctl, hold, f, swap, pool } = await ready(mode);
  const release = hold();
  f.emitHead(12); await flush(); ctl.openReview();
  const latest = hold();
  f.emitHead(13); await flush(); release(); await flush();
  expect(ctl.getSnapshot().review).toBeNull();
  f.setHeld(LP_SUPPLY / 9n);
  latest(); await flush();
  if (mode === 'swap') expect(swap.getSnapshot().review?.quote.at.number).toBe(13);
  else expect(pool.getSnapshot().review?.held).toBe(LP_SUPPLY / 9n);
  expect(f.sent).toHaveLength(0);
});

test.each(modes)('%s reports the actual new problem without opening an old review or retrying later', async mode => {
  const { ctl, hold, f, issues } = await ready(mode);
  const release = hold(); f.emitHead(12); await flush(); ctl.openReview();
  expect(ctl.getSnapshot().reviewWait).toBe('checking');
  f.setReserves([0n, 0n]); f.setLpSupply(null); release(); await flush();
  expect(ctl.getSnapshot().review).toBeNull();
  expect(ctl.getSnapshot().reviewWait).toBeNull();
  expect(issues()[0]?.severity).toBe('block');
  f.setReserves([R_PDEX, R_USDT]); f.setLpSupply(LP_SUPPLY); f.emitHead(13); await flush();
  expect(ctl.getSnapshot().review).toBeNull();
});

for (const mode of ['swap', 'add'] as const) {
  test.each(['edit', 'wallet', 'cancel', 'disconnect', 'upgrade', 'leave', 'stop'])('%s cancels a queued ' + mode + ' review', async change => {
    const { ctl, f, hold } = await ready(mode);
    const page = render(<MemoryRouter>{mode === 'swap' ? <SwapPage /> : <PoolPage />}</MemoryRouter>);
    const release = hold();
    await act(async () => { f.emitHead(12); await flush(); ctl.openReview(); });
    expect(ctl.getSnapshot().reviewWait).toBe('checking');
    await act(async () => {
      if (change === 'edit') { ctl.setPreset(100); ctl.setPreset(50); }
      if (change === 'wallet') ctl.setAccount({ address: M6_ACCOUNT, source: 'new', signer: {} });
      if (change === 'cancel') ctl.cancelReview();
      if (change === 'disconnect') { f.setState('offline'); f.setState('connected'); }
      if (change === 'upgrade') f.upgrade();
      if (change === 'leave') page.unmount();
      if (change === 'stop') ctl.stop();
      release(); await flush();
    });
    expect(ctl.getSnapshot().review).toBeNull();
    expect(ctl.getSnapshot().reviewWait).not.toBe('checking');
    expect(f.sent).toHaveLength(0);
  });
  test(mode + ' waits for balances too and refuses a failed read', async () => {
    const { ctl, f } = await ready(mode);
    let reject!: (error: Error) => void;
    const failed = new Promise<never>((_, no) => { reject = no; });
    vi.spyOn(f.session, 'balances').mockReturnValue(failed);
    f.emitHead(12); ctl.openReview(); await flush();
    expect(ctl.getSnapshot().review).toBeNull();
    expect(ctl.getSnapshot().reviewWait).toBe('checking');
    reject(new Error('offline')); await flush();
    expect(ctl.getSnapshot().notice).toBe('review.readFailed');
    expect(ctl.getSnapshot().review).toBeNull();
  });
}

test('Swap accepts a replacement quote only after the first valid quote, for the latest input', async () => {
  const { swap, timers, f } = await ready('swap');
  swap.flip(); swap.setText('1'); swap.openReview();
  expect(swap.getSnapshot().reviewWait).toBeNull();
  timers.runAll(); await flush();
  const release = f.holdQuotes();
  swap.setText('2'); timers.runAll(); await flush();
  expect(swap.getSnapshot().preflight.issues[0]?.code).toBe('quoting');
  swap.openReview(); expect(swap.getSnapshot().reviewWait).toBe('checking');
  release(); await flush();
  expect(swap.getSnapshot().review?.typedText).toBe('2');
});
test('a rejected pool state read reports failure and releases the request', async () => {
  const { pool, f } = await ready('add');
  vi.spyOn(f.session, 'poolState').mockRejectedValueOnce(new Error('offline'));
  f.emitHead(12); pool.openReview(); await flush();
  expect(pool.getSnapshot().notice).toBe('review.readFailed');
  expect(pool.getSnapshot().reviewWait).toBeNull();
  expect(pool.getSnapshot().review).toBeNull();
});
