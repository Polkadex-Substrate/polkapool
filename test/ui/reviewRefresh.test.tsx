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
  expect(screen.getAllByText(t('value.updating')).length).toBeGreaterThan(0);
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(document.activeElement).toBe(button);
  const live = document.querySelector(mode === 'swap' ? '#swap-issue' : '#pool-issue')!;
  expect(live.getAttribute('aria-live')).toBe('polite');
  expect(live.textContent).toContain(t('value.updating'));
  expect(live.textContent).toContain('Checking the price');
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

async function isolated(mode: typeof modes[number]) {
  const m = await ready(mode);
  if (mode === 'swap') m.pool.setActive(false); else m.swap.stop();
  return m;
}

test.each(modes)('%s a second press after a failed balance read cannot use the old balance', async mode => {
  const { ctl, f } = await isolated(mode);
  vi.spyOn(f.session, 'balances').mockRejectedValueOnce(new Error('offline'));
  f.emitHead(12); ctl.openReview(); await flush();
  expect(ctl.getSnapshot().notice).toBe('review.readFailed');
  ctl.openReview();
  expect(ctl.getSnapshot().review).toBeNull();
  f.emitHead(13); await flush();
  expect(ctl.getSnapshot().notice).toBeNull();
  ctl.openReview();
  expect(ctl.getSnapshot().review).not.toBeNull();
});

test.each(modes)('%s ignores an old balance response during the next block read', async mode => {
  const { ctl, f, hold, issues } = await isolated(mode);
  const good = await f.session.balances(M6_ACCOUNT);
  let release!: () => void;
  const old = new Promise<typeof good>(resolve => { release = () => resolve(good); });
  vi.spyOn(f.session, 'balances').mockReturnValueOnce(old);
  f.emitHead(12); await flush(); ctl.openReview();
  const latest = hold();
  f.setBalances({ native: { free: 0n, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'Liquid' } });
  f.emitHead(13); await flush();
  expect(ctl.getSnapshot().balances!.native.free).toBe(0n);
  release(); await flush(); latest(); await flush();
  expect(ctl.getSnapshot().review).toBeNull();
  expect(ctl.getSnapshot().balances!.native.free).toBe(0n);
  expect(issues()[0]?.severity).toBe('block');
});

test('a new head replaces a slow quote for an edited amount', async () => {
  const { swap, f, timers } = await isolated('swap');
  const quote = f.session.quote;
  let release!: () => void;
  vi.spyOn(f.session, 'quote').mockImplementationOnce((req, h) => new Promise(resolve => { release = () => resolve(quote(req, h)); }));
  swap.setText('11'); timers.runAll(); await flush(); swap.openReview();
  expect(swap.getSnapshot().reviewWait).toBe('checking');
  f.emitHead(12); await flush();
  expect(swap.getSnapshot().review?.quote.at.number).toBe(12);
  release(); await flush();
  expect(swap.getSnapshot().review?.id).toBe(1);
});

test.each(['add', 'remove'] as const)('%s leaving and returning in the same block starts a new read', async mode => {
  const { f, hold, pool } = await isolated(mode);
  const old = hold(); f.emitHead(12); await flush(); pool.openReview();
  pool.setActive(false);
  const latest = hold(); pool.setActive(true); pool.openReview(); await flush();
  expect(pool.getSnapshot().reviewWait).toBe('checking');
  old(); await flush(); expect(pool.getSnapshot().review).toBeNull();
  f.setHeld(LP_SUPPLY / 7n); latest(); await flush();
  expect(pool.getSnapshot().review?.held).toBe(LP_SUPPLY / 7n);
});

const poor = { native: { free: 0n, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'Liquid' as const } };
test.each(modes)('%s a late block balance cannot replace the zero balance just read by Confirm', async mode => {
  const { ctl, f } = await isolated(mode);
  ctl.openReview();
  const healthy = await f.session.balances(M6_ACCOUNT);
  let releaseOld!: () => void, releaseNew!: () => void;
  const old = new Promise<typeof healthy>(resolve => { releaseOld = () => resolve(healthy); });
  const current = new Promise<typeof healthy>(resolve => { releaseNew = () => resolve(poor); });
  const balances = vi.spyOn(f.session, 'balances').mockReturnValueOnce(old).mockReturnValueOnce(current);
  f.emitHead(12); await flush();
  const confirming = ctl.confirm(); await flush();
  expect(balances).toHaveBeenCalledTimes(2);
  releaseNew(); releaseOld(); await confirming;
  expect(f.sent).toHaveLength(0);
  expect(ctl.getSnapshot().balances?.native.free).toBe(0n);
});

// Swap keeps its balance block through the read and queues no press (#329, overBalanceRead.test.tsx).
test.each(['add', 'remove'] as const)('%s keeps the request until both price and balance arrive', async mode => {
  const { ctl, f, hold, issues } = await isolated(mode);
  const healthy = await f.session.balances(M6_ACCOUNT);
  const balances = vi.spyOn(f.session, 'balances').mockResolvedValueOnce(poor);
  f.emitHead(12); await flush(); expect(issues()[0]?.severity).toBe('block');
  let release!: () => void;
  balances.mockReturnValueOnce(new Promise(resolve => { release = () => resolve(healthy); }));
  const price = hold(); f.emitHead(13); await flush(); ctl.openReview();
  expect(ctl.getSnapshot().reviewWait).toBe('checking');
  price(); await flush(); expect(ctl.getSnapshot().review).toBeNull();
  release(); await flush(); expect(issues()).toEqual([]);
  expect(ctl.getSnapshot().review).not.toBeNull();
});

test('an older input completion cannot cancel the third edit', async () => {
  const { swap, f, timers } = await isolated('swap');
  const edit = (text: string) => { const release = f.holdQuotes(); swap.setText(text); timers.runAll(); return release; };
  const old = edit('11'); await flush();
  const second = edit('12'); second(); await flush();
  const current = edit('13'); await flush(); swap.openReview();
  old(); await flush(); current(); await flush();
  expect(swap.getSnapshot().review?.typedText).toBe('13');
});

test('the latest input need not wait for a superseded block quote', async () => {
  const { swap, f, timers } = await isolated('swap');
  const old = f.holdQuotes(); f.emitHead(12); await flush();
  const latest = f.holdQuotes(); swap.setText('12'); timers.runAll(); await flush();
  swap.openReview(); latest(); await flush();
  expect(swap.getSnapshot().review?.typedText).toBe('12');
  old(); await flush(); expect(swap.getSnapshot().review?.id).toBe(1);
});

test.each(['add', 'remove'] as const)('%s ignores late pool data from a replaced block at the same height', async mode => {
  const { pool, f } = await isolated(mode);
  const old = f.holdPool(); f.emitHead(12, '0x01'); await flush();
  const latest = f.holdPool(); f.emitHead(12, '0x02'); await flush();
  f.setHeld(LP_SUPPLY / 5n); latest(); await flush();
  f.setHeld(LP_SUPPLY / 8n); old(); await flush();
  expect(pool.getSnapshot().fresh).toBe(true);
  expect(pool.getSnapshot().held).toBe(LP_SUPPLY / 5n);
});

test('a new block consumes a pending debounce and quotes the current amount only once', async () => {
  const { swap, f, timers } = await isolated('swap');
  const before = f.counts.quote;
  swap.setText('12'); swap.openReview();
  f.emitHead(12); await flush(); timers.runAll(); await flush();
  expect(f.counts.quote - before).toBe(1);
  expect(swap.getSnapshot().review?.typedText).toBe('12');
});

test('a late pool read for Confirm cannot replace a later block', async () => {
  const { pool, f } = await isolated('add');
  pool.openReview();
  const old = f.holdPool();
  const confirming = pool.confirm(); await flush();
  const current = f.holdPool(); f.emitHead(12); f.setHeld(LP_SUPPLY / 5n);
  current(); await flush();
  f.setHeld(LP_SUPPLY / 8n); old(); await confirming;
  expect(pool.getSnapshot().held).toBe(LP_SUPPLY / 5n);
});

test('Swap retains the failed balance warning when a delayed quote finally arrives', async () => {
  const { swap, f } = await isolated('swap');
  const release = f.holdQuotes();
  vi.spyOn(f.session, 'balances').mockRejectedValueOnce(new Error('offline'));
  f.emitHead(12); swap.openReview(); await flush();
  release(); await flush();
  expect(swap.getSnapshot().notice).toBe('review.readFailed');
  swap.openReview(); expect(swap.getSnapshot().review).toBeNull();
});

test('failed reserve reads cannot create a review against the previous reserves', async () => {
  const { swap, f } = await isolated('swap');
  vi.spyOn(f.session, 'reserves').mockRejectedValueOnce(new Error('offline'));
  f.emitHead(12); swap.openReview(); await flush();
  expect(swap.getSnapshot().notice).toBe('review.readFailed');
  swap.openReview(); expect(swap.getSnapshot().review).toBeNull();
  f.emitHead(13); await flush(); swap.openReview();
  expect(swap.getSnapshot().review?.quote.at.number).toBe(13);
});

test.each(['add', 'remove'] as const)('%s coming back to a fresh form must wait for the new read', async mode => {
  const { pool, f } = await isolated(mode);
  pool.setActive(false);
  const release = f.holdPool();
  pool.setActive(true); pool.openReview();
  expect(pool.getSnapshot().review).toBeNull();
  release(); await flush();
  expect(pool.getSnapshot().review).not.toBeNull();
});

test.each(modes)('%s cancelled Confirm cannot displace the balance read of a new request', async mode => {
  const { ctl, f } = await isolated(mode);
  ctl.openReview();
  const original = f.session.crossCheck;
  let release!: () => void, balance!: () => void;
  vi.spyOn(f.session, 'crossCheck').mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(original()); }));
  const old = ctl.confirm(); await flush(); ctl.cancelReview();
  const healthy = await f.session.balances(M6_ACCOUNT);
  vi.spyOn(f.session, 'balances').mockReturnValueOnce(new Promise(resolve => { balance = () => resolve(healthy); }));
  f.emitHead(12); ctl.openReview(); await flush();
  expect(ctl.getSnapshot().reviewWait).toBe('checking');
  release(); await old; balance(); await flush();
  expect(ctl.getSnapshot().review).not.toBeNull();
  expect(f.sent).toHaveLength(0);
});

test.each(modes)('%s cancelling during the final balance read leaves the sheet closed', async mode => {
  const { ctl, f } = await isolated(mode);
  ctl.openReview();
  const healthy = await f.session.balances(M6_ACCOUNT);
  let release!: () => void;
  vi.spyOn(f.session, 'balances').mockReturnValueOnce(new Promise(resolve => { release = () => resolve(healthy); }));
  const confirming = ctl.confirm(); await flush();
  ctl.cancelReview(); release(); await confirming;
  expect(ctl.getSnapshot().review).toBeNull();
  expect(f.sent).toHaveLength(0);
});

test('a staged swap still requires its route when the queued quote arrives', async () => {
  const { swap, f, hold } = await ready('swap');
  let allowed = true;
  const release = hold();
  f.emitHead(12); await flush();
  swap.openReview(() => allowed);
  expect(swap.getSnapshot().reviewWait).toBe('checking');
  allowed = false;
  release(); await flush();
  expect(swap.getSnapshot()).toMatchObject({ review: null, reviewWait: null, notice: 'move.paused' });
  swap.openReview();
  expect(swap.getSnapshot().review).not.toBeNull();
});
