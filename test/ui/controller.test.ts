// The Swap controller end to end against the fake session: quotes on input
// and on each head, preflight, review, the pre-sign rule, the call that goes
// to the wallet, lifecycle, results from events and the Activity record.

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { STORED_REFERENCE_MAX_AGE_MS, SwapController } from '../../src/features/swap/controller.ts';
import { headStallMs } from '../../src/core/swap/confirmNotice.ts';

const HEAD_STALL_MS = headStallMs(12_000); // five block times on the testnet's 12 s blocks (audit MON-20)
import { feeWithBuffer } from '../../src/core/amounts/balances.ts';
import { txLine, txSucceeded } from '../../src/core/swap/txView.ts';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { CallChangedError } from '../../src/chain/swapSession.ts';
import { FEE, P, R_PDEX, R_USDT, TX_HASH, fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';

const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const ALICE = encodeSs58(Uint8Array.from({ length: 32 }, () => 7), hash);
const BOB = encodeSs58(Uint8Array.from({ length: 32 }, () => 8), hash);
const ev = (section: string, method: string, data: unknown[] = []) => ({ event: { section, method, data } });
const c = (v: unknown) => ({ toString: () => String(v) });
// Event accounts as the api gives them (AccountId32 codecs): the signer (ALICE) and another account.
const me = { toU8a: () => new Uint8Array(32).fill(7) };
const someoneElse = { toU8a: () => new Uint8Array(32).fill(9) };

function setup(o: Parameters<typeof fakeSession>[0] & { status?: boolean; storage?: ReturnType<typeof memoryStorage> | null; approvals?: boolean; refreshStatus?: () => Promise<boolean>; mono?: () => number } = {}) {
  const f = fakeSession(o);
  const timers = manualTimers();
  const clock = { t: 1_000 };
  const storage = o.storage === undefined ? memoryStorage() : o.storage;
  const activity = new ActivityStore(storage, 'polkadex-testnet');
  let status = o.status ?? true;
  let n = 0;
  const ctl = new SwapController({
    session: f.session, net: TESTNET, configOk: true, approvalsAllowed: o.approvals ?? true, statusAllows: () => status, activity, storage,
    ...(o.refreshStatus ? { refreshStatus: o.refreshStatus } : {}),
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout, now: () => clock.t, ...(o.mono ? { mono: o.mono } : {}), randomId: () => `${(++n).toString(16).padStart(8, '0')}cafe`, appCommit: 'abc123', hash,
  });
  ctl.start();
  return { f, ctl, timers, clock, activity, storage, setStatus: (v: boolean) => { status = v; } };
}

async function typeAndQuote(s: ReturnType<typeof setup>, text: string): Promise<void> {
  s.ctl.setText(text);
  s.timers.runAll();
  await flush();
}

async function ready(o: Parameters<typeof setup>[0] = {}) {
  const s = setup(o);
  s.f.emitHead(10);
  await flush();
  s.ctl.setAccount({ address: ALICE, signer: { tag: 'signer' } });
  await flush();
  await typeAndQuote(s, '100');
  return s;
}

let s: ReturnType<typeof setup> | null = null;
beforeEach(() => { s = null; });
afterEach(() => { s?.ctl.stop(); });

test.each(['halt', 'unreachable'])('fresh %s status prevents swap submission even while the cached status allows it', async (mode) => {
  const refreshStatus = vi.fn(async () => { if (mode === 'unreachable') throw new Error('offline'); return false; });
  s = await ready({ refreshStatus }); s.ctl.openReview(); expect(s.ctl.getSnapshot().confirmEnabled).toBe(true);
  await s.ctl.confirm(); expect(refreshStatus).toHaveBeenCalledOnce(); expect(s.f.sent).toHaveLength(0);
});
test('cancel during the status fetch never sends; a successful fetch allows the reviewed swap', async () => {
  let release!: (v: boolean) => void;
  const refreshStatus = vi.fn(() => new Promise<boolean>((r) => { release = r; }));
  s = await ready({ refreshStatus }); s.ctl.openReview(); const pending = s.ctl.confirm(); await flush();
  expect(refreshStatus).toHaveBeenCalledOnce(); s.ctl.cancelReview(); release(true); await pending; expect(s.f.sent).toHaveLength(0);
  refreshStatus.mockResolvedValue(true); s.ctl.openReview(); await s.ctl.confirm(); expect(s.f.sent).toHaveLength(1);
});
test.each(['account', 'halt', 'stop'])('last wallet guard catches a %s change after submission preparation', async (change) => {
  s = await ready(); s.ctl.openReview(); await s.ctl.confirm();
  const guard = s.f.sent[0]!.h.beforeWallet; expect(guard).toBeTypeOf('function');
  expect(() => guard!()).not.toThrow();
  if (change === 'account') s.ctl.setAccount({ address: BOB, signer: {} });
  if (change === 'halt') s.setStatus(false);
  if (change === 'stop') s.ctl.stop();
  expect(() => guard!()).toThrow();
});

describe('before a swap can be reviewed', () => {
  test('a new independent endpoint mismatch at confirmation refuses the already reviewed quote', async () => {
    s = await ready(); s.ctl.openReview(); s.f.setCrossCheck({ result: 'mismatch' }); await s.ctl.confirm();
    expect(s.ctl.getSnapshot().review).toBeNull(); expect(s.f.sent).toHaveLength(0);
  });
  test('older heads are ignored and absent or zero reserves cannot be quoted', async () => {
    s = await ready(); s.f.emitHead(9); expect(s.ctl.getSnapshot().head?.number).toBe(10);
    const reserves = vi.spyOn(s.f.session, 'reserves').mockResolvedValueOnce('none'); s.f.emitHead(11); await flush(); expect(s.ctl.getSnapshot().pool).toBe('none');
    reserves.mockResolvedValueOnce([1n, 0n]); s.f.emitHead(12); await flush(); expect(s.ctl.getSnapshot().pool).toBe('empty');
    let release!: () => void; reserves.mockImplementationOnce(async () => { await new Promise<void>((r) => { release = r; }); return [0n, 0n]; });
    s.f.emitHead(13); s.f.emitHead(14); await flush(); release(); await flush(); expect(s.ctl.getSnapshot().head?.number).toBe(14); expect(s.ctl.getSnapshot().pool).toBe('ok');
  });
  test('a quote arriving before any independent check stays blocked', async () => {
    s = setup(); vi.spyOn(s.f.session, 'crossCheck').mockRejectedValue(new Error('offline')); s.f.emitHead(10); s.ctl.setAccount({ address: ALICE, signer: {} }); await flush();
    await typeAndQuote(s, '10'); expect(s.ctl.getSnapshot().quote).not.toBeNull(); expect(s.ctl.getSnapshot().integrity).toBeNull(); s.ctl.openReview(); expect(s.ctl.getSnapshot().review).toBeNull();
  });
  test('exact output approvals preserve the maximum input and record actual-event unavailability', async () => {
    s = await ready(); s.ctl.setKind('exactOut'); await typeAndQuote(s, '1'); s.ctl.openReview(); await s.ctl.confirm();
    expect(s.f.sent[0]?.plan.kind).toBe('exactOut'); expect(s.activity.getSnapshot()[0]?.amounts.inMax).toBeDefined();
    s.f.sent[0]!.h.onIncluded!({ blockHash: TX_HASH, finalized: true, events: [] }); expect(s.ctl.getSnapshot().tx?.result?.kind).toBe('unreadable');
  });
  test('optional review edits and quoting before a head do not create an approval', async () => {
    s = setup(); s.ctl.setAcknowledged(true); s.ctl.setRetyped('1'); await typeAndQuote(s, '1'); s.ctl.openReview();
    expect(s.f.sent).toHaveLength(0); expect(s.ctl.getSnapshot().review).toBeNull();
  });
  test.each(['error', 'no-quote', 'no-pool', 'no-liquidity'] as const)('quote failure %s is reflected without stale prices', async (failure) => {
    s = await ready(); const spy = vi.spyOn(s.f.session, 'quote');
    if (failure === 'error') spy.mockRejectedValue(new Error('offline')); else spy.mockResolvedValue(failure);
    await typeAndQuote(s, '2'); expect(s.ctl.getSnapshot().quote).toBeNull();
    expect(s.ctl.getSnapshot().pool).toBe(failure === 'no-pool' ? 'none' : failure === 'no-liquidity' ? 'empty' : 'ok');
  });
  test('reserve, fee, cross-check and self-check failures remain unavailable', async () => {
    s = setup(); vi.spyOn(s.f.session, 'reserves').mockRejectedValue(new Error('offline')); vi.spyOn(s.f.session, 'crossCheck').mockRejectedValue(new Error('offline'));
    s.f.emitHead(10); await flush(); expect(s.ctl.getSnapshot().pool).toBe('unknown'); expect(s.ctl.getSnapshot().crossCheck).toBeNull();
    s.ctl.stop(); s = await ready(); vi.spyOn(s.f.session, 'estimateFee').mockRejectedValue(new Error('offline'));
    s.ctl.flip(); await typeAndQuote(s, '2'); expect(s.ctl.getSnapshot().fee).toBe('failed');
    vi.spyOn(s.f.session, 'selfCheck').mockRejectedValue(new Error('offline')); s.f.upgrade(); await flush();
    expect(s.ctl.getSnapshot().selfCheckProblems).toEqual(['self-check could not be read']);
  });
  test('a changed call cannot open a review; a fresh quote that fails keeps the review open with the message, never "no price"', async () => {
    s = await ready(); const describe = vi.spyOn(s.f.session, 'describe').mockImplementation(() => { throw new Error('metadata changed'); });
    s.ctl.openReview(); expect(s.ctl.getSnapshot().review).toBeNull(); describe.mockRestore();
    s.ctl.openReview(); vi.spyOn(s.f.session, 'quote').mockRejectedValue(new Error('offline')); await s.ctl.confirm();
    expect(s.ctl.getSnapshot().review).toMatchObject({ notice: 'notConfirmed', checking: false });
    expect(s.ctl.getSnapshot().notice).toBeNull(); expect(s.f.sent).toHaveLength(0);
  });
  test('a fresh quote of "no price" at confirm closes the review and says so', async () => {
    s = await ready(); s.ctl.openReview(); vi.spyOn(s.f.session, 'quote').mockResolvedValue('no-quote'); await s.ctl.confirm();
    expect(s.ctl.getSnapshot().review).toBeNull(); expect(s.ctl.getSnapshot().notice).toBe('swap.noQuote'); expect(s.f.sent).toHaveLength(0);
    s.ctl.dismissNotice(); expect(s.ctl.getSnapshot().notice).toBeNull();
  });
  test('failure to refresh balances never sends on the last displayed balance; the review stays open with the message', async () => {
    s = await ready(); s.ctl.openReview(); vi.spyOn(s.f.session, 'balances').mockRejectedValue(new Error('offline'));
    await s.ctl.confirm(); expect(s.ctl.getSnapshot().review).toMatchObject({ notice: 'notConfirmedBalances', checking: false }); expect(s.f.sent).toHaveLength(0);
  });
  test('prices and balances both unreadable: the notice says the connection is the problem', async () => {
    s = await ready(); s.ctl.openReview(); vi.spyOn(s.f.session, 'balances').mockRejectedValue(new Error('offline')); vi.spyOn(s.f.session, 'quote').mockRejectedValue(new Error('offline'));
    await s.ctl.confirm(); expect(s.ctl.getSnapshot().review).toMatchObject({ notice: 'notConfirmedConnection', checking: false }); expect(s.f.sent).toHaveLength(0);
  });
  test('two missed heads at 12 s blocks (45 s) are not a stall: Confirm goes on (audit MON-20)', async () => {
    s = await ready(); s.ctl.openReview(); s.clock.t += 45_000;
    await s.ctl.confirm(); expect(s.ctl.getSnapshot().review?.notice ?? null).toBeNull(); expect(s.f.sent).toHaveLength(1);
  });
  test('the stall limit follows the block time the network reports (audit MON-20)', async () => {
    s = await ready({ blockTimeMs: 6_000 }); s.ctl.openReview(); s.clock.t += 30_001;
    await s.ctl.confirm(); expect(s.ctl.getSnapshot().review).toMatchObject({ notice: 'notConfirmedStalled' });
  });
  test('no new head for exactly the stall limit is still a live stream: Confirm goes on', async () => {
    s = await ready(); s.ctl.openReview(); s.clock.t += HEAD_STALL_MS;
    await s.ctl.confirm(); expect(s.ctl.getSnapshot().review?.notice ?? null).toBeNull();
  });
  test('no new head for longer than the stall limit: Confirm says the connection looks stalled, reads nothing, signs nothing; a new head lets it go on', async () => {
    s = await ready(); s.ctl.openReview(); const quote = vi.spyOn(s.f.session, 'quote'); quote.mockClear();
    s.clock.t += HEAD_STALL_MS + 1;
    await s.ctl.confirm();
    expect(quote).not.toHaveBeenCalled(); expect(s.f.sent).toHaveLength(0);
    expect(s.ctl.getSnapshot().review).toMatchObject({ notice: 'notConfirmedStalled', checking: false });
    s.f.emitHead(11); await flush(); expect(s.ctl.getSnapshot().review?.notice).toBe('notConfirmedStalled'); // the notice stays until Confirm is pressed again
    await s.ctl.confirm(); expect(quote).toHaveBeenCalled(); expect(s.ctl.getSnapshot().review?.notice ?? null).toBeNull();
  });
  test('a wall-clock jump forward is not a stall: the stall check reads the monotonic clock', async () => {
    const m = { t: 5_000 };
    s = await ready({ mono: () => m.t }); s.ctl.openReview();
    s.clock.t += 3_600_000; m.t += 6_000;
    await s.ctl.confirm(); expect(s.ctl.getSnapshot().review?.notice ?? null).toBeNull();
  });
  test('a silent head stream is a stall even when the wall clock stands still', async () => {
    const m = { t: 5_000 };
    s = await ready({ mono: () => m.t }); s.ctl.openReview();
    m.t += HEAD_STALL_MS + 1;
    await s.ctl.confirm(); expect(s.ctl.getSnapshot().review).toMatchObject({ notice: 'notConfirmedStalled', checking: false });
  });
  test('late quotes, balances, fees and self-checks cannot revive a stopped controller', async () => {
    s = setup();
    const waiters: Array<() => void> = [];
    for (const name of ['quote', 'balances', 'estimateFee', 'selfCheck', 'crossCheck'] as const) {
      const original = s.f.session[name].bind(s.f.session) as (...args: any[]) => Promise<any>;
      vi.spyOn(s.f.session, name).mockImplementation((...args: any[]) => new Promise<any>((resolve) => { waiters.push(() => { void original(...args).then(resolve); }); }) as any);
    }
    s.f.emitHead(10); s.ctl.setAccount({ address: ALICE, signer: {} }); s.ctl.setText('2'); s.timers.runAll(); await flush();
    s.ctl.stop(); for (const finish of waiters) finish(); await flush(); expect(s.f.sent).toHaveLength(0); expect(s.ctl.getSnapshot().quote).toBeNull();
  });
  test('fee failures retry on the next quote, and a late estimate for a changed account is discarded', async () => {
    s = await ready(); let finish!: (fee: bigint) => void;
    vi.spyOn(s.f.session, 'estimateFee').mockImplementation(() => new Promise((r) => { finish = r; }));
    s.ctl.flip(); await typeAndQuote(s, '2'); s.ctl.setAccount(null); finish(1n); await flush(); expect(s.ctl.getSnapshot().fee).toBeNull();
  });
  test('connected, pool read, empty amount: "Enter an amount"; then "Connect a wallet"', async () => {
    s = setup();
    expect(s.ctl.getSnapshot().preflight.issues[0]?.code).toBe('poolUnknown');
    s.f.emitHead(10);
    await flush();
    expect(s.ctl.getSnapshot().pool).toBe('ok');
    expect(s.ctl.getSnapshot().preflight.issues[0]?.code).toBe('empty');
    await typeAndQuote(s, '100');
    const snap = s.ctl.getSnapshot();
    expect(snap.quote?.amountOut).toBe(17_100_388n);
    expect(snap.quoteView).toBe('fresh');
    expect(snap.preflight.issues[0]?.code).toBe('connect');
  });
  test('input is debounced: one quote for a burst of typing', async () => {
    s = setup();
    s.f.emitHead(10);
    await flush();
    const before = s.f.counts.quote;
    s.ctl.setText('1');
    s.ctl.setText('10');
    s.ctl.setText('100');
    expect(s.timers.size()).toBe(1);
    s.timers.runAll();
    await flush();
    expect(s.f.counts.quote - before).toBe(1);
  });
  test('a quote one block old shows "Updating", never the old number as current', async () => {
    s = await ready();
    expect(s.ctl.getSnapshot().quoteView).toBe('fresh');
    const release = s.f.holdQuotes();
    s.f.emitHead(12);
    await flush();
    expect(s.ctl.getSnapshot().quoteView).toBe('updating');
    expect(s.ctl.getSnapshot().preflight.issues[0]?.code).toBe('updating');
    release();
    await flush();
    expect(s.ctl.getSnapshot().quoteView).toBe('fresh');
  });
  test('ready: balances, fee and single-source cross-check read; no issue; Max is E6', async () => {
    s = await ready();
    const snap = s.ctl.getSnapshot();
    expect(snap.fee).toBe(FEE);
    expect(snap.crossCheck?.result).toBe('unavailable');
    expect(snap.integrity?.singleSource).toBe(true);
    expect(snap.preflight.issues).toEqual([]);
    expect(snap.preflight.max).toBe(999n * P - 23_289_600_000n);
    s.ctl.useMax();
    s.timers.runAll();
    await flush();
    expect(s.ctl.getSnapshot().form.text).toBe('998.9767104');
  });
  test('Max works with an empty field: the fee is estimated from a probe quote, and the probe is never shown as a price', async () => {
    s = setup(); s.f.emitHead(10); await flush();
    s.ctl.setAccount({ address: ALICE, signer: { tag: 'signer' } }); await flush();
    const snap = s.ctl.getSnapshot();
    expect(snap.form.text).toBe('');
    expect(snap.quote).toBeNull();
    expect(snap.fee).toBe(FEE);
    expect(snap.preflight.max).toBe(999n * P - 23_289_600_000n);
    s.ctl.useMax(); s.timers.runAll(); await flush();
    expect(s.ctl.getSnapshot().form.text).toBe('998.9767104');
  });
  test('a failed fee estimate on an empty field says so, and retryFee asks again', async () => {
    s = setup(); const spy = vi.spyOn(s.f.session, 'estimateFee').mockRejectedValue(new Error('offline'));
    s.f.emitHead(10); await flush();
    s.ctl.setAccount({ address: ALICE, signer: { tag: 'signer' } }); await flush();
    expect(s.ctl.getSnapshot().fee).toBe('failed'); expect(s.ctl.getSnapshot().preflight.max).toBeNull();
    spy.mockResolvedValue(FEE); s.ctl.retryFee(); await flush();
    expect(s.ctl.getSnapshot().fee).toBe(FEE); expect(s.ctl.getSnapshot().preflight.max).not.toBeNull();
    s.ctl.retryFee(); await flush(); expect(spy).toHaveBeenCalledTimes(2); // a good fee is not asked for again
  });
  test('the probe quote: a failing quote or no quote is a failed fee, and exact-out or an unknown pool never probe', async () => {
    s = setup(); const quote = vi.spyOn(s.f.session, 'quote').mockRejectedValue(new Error('offline'));
    s.f.emitHead(10); await flush();
    s.ctl.setAccount({ address: ALICE, signer: { tag: 'signer' } }); await flush();
    expect(s.ctl.getSnapshot().fee).toBe('failed');
    s.ctl.stop(); s = setup(); const q2 = vi.spyOn(s.f.session, 'quote').mockResolvedValue('no-quote');
    s.f.emitHead(10); await flush();
    s.ctl.setAccount({ address: ALICE, signer: { tag: 'signer' } }); await flush();
    expect(s.ctl.getSnapshot().fee).toBe('failed'); // a probe that finds no price is a failure with a retry, never "working" for ever
    s.ctl.stop(); s = setup(); const q3 = vi.spyOn(s.f.session, 'quote');
    s.ctl.setAccount({ address: ALICE, signer: { tag: 'signer' } }); await flush(); // no head and no pool yet
    expect(q3).not.toHaveBeenCalled(); expect(s.ctl.getSnapshot().fee).toBeNull();
    s.ctl.setKind('exactOut'); s.f.emitHead(10); await flush();
    expect(s.ctl.getSnapshot().fee).toBeNull(); expect(quote).toHaveBeenCalled(); expect(q2).toHaveBeenCalled();
  });
  test('a probe quote that cannot be planned (consistency mismatch) is a failed fee with the retry, not an endless wait', async () => {
    s = setup({ quoteOffset: 1n }); s.f.emitHead(10); await flush();
    s.ctl.setAccount({ address: ALICE, signer: { tag: 'signer' } }); await flush();
    expect(s.ctl.getSnapshot().fee).toBe('failed');
  });
  test('flip() asks for the fee of the new direction at once, without waiting for the next head', async () => {
    s = await ready(); const spy = vi.spyOn(s.f.session, 'estimateFee');
    s.ctl.flip(); expect(s.ctl.getSnapshot().fee).toBeNull();
    await flush();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(s.ctl.getSnapshot().fee).toBe(FEE);
    expect(s.ctl.getSnapshot().preflight.max).not.toBeNull();
  });
  test('status file, approvals off, consistency mismatch, cross-check mismatch and a 6% move all block', async () => {
    s = await ready({ status: false });
    expect(s.ctl.getSnapshot().preflight.issues[0]?.code).toBe('status');
    s.ctl.stop();
    s = await ready({ approvals: false });
    expect(s.ctl.getSnapshot().preflight.issues[0]?.code).toBe('approvalsOff');
    s.ctl.stop();
    s = await ready({ quoteOffset: 1n });
    expect(s.ctl.getSnapshot().preflight.issues[0]?.code).toBe('mismatch');
    s.ctl.stop();
    s = await ready({ crossCheck: { result: 'mismatch' } });
    expect(s.ctl.getSnapshot().preflight.issues[0]?.code).toBe('mismatch');
    s.ctl.stop();
    s = await ready({ crossCheck: { result: 'match', reference: { number: 1, reserves: [R_PDEX, (R_USDT * 94n) / 100n] } } });
    expect(s.ctl.getSnapshot().preflight.issues[0]?.code).toBe('deviationRefuse');
    s.ctl.openReview();
    expect(s.ctl.getSnapshot().review).toBeNull();
  });
  test('a chain that does not match the settings blocks (self-check, FR-G4)', async () => {
    s = await ready({ selfCheck: ['USDT decimals on chain 12, configured 6'] });
    expect(s.ctl.getSnapshot().preflight.issues[0]?.code).toBe('config');
  });
  test('a runtime upgrade that changes an assumed constant blocks swaps too, and a fix unblocks (self-check reruns on runtime change)', async () => {
    s = await ready();
    expect(s.ctl.getSnapshot().preflight.issues[0]?.code).not.toBe('config');
    s.f.setSelfCheck(['PDEX existential deposit on chain is 1, configured 1000000000000']);
    s.f.upgrade(394);
    await flush();
    expect(s.ctl.getSnapshot().preflight.issues[0]?.code).toBe('config');
    s.f.setSelfCheck([]);
    s.f.upgrade(395);
    await flush();
    expect(s.ctl.getSnapshot().preflight.issues[0]?.code).not.toBe('config');
  });
  test('flip and mode reset the amount; keep-alive only applies to PDEX input', async () => {
    s = await ready();
    s.ctl.setKeepAlive(false);
    expect(s.ctl.getSnapshot().form.keepAlive).toBe(false);
    s.ctl.flip();
    expect(s.ctl.getSnapshot().form).toMatchObject({ from: 'USDT', text: '', keepAlive: true });
    s.ctl.setKeepAlive(false);
    expect(s.ctl.getSnapshot().form.keepAlive).toBe(true);
    s.ctl.setKind('exactOut');
    s.ctl.setKind('exactOut');
    expect(s.ctl.getSnapshot().form.kind).toBe('exactOut');
    s.ctl.useMax(); // no Max in exact-out
    expect(s.ctl.getSnapshot().form.text).toBe('');
    await typeAndQuote(s, '50');
    expect(s.ctl.getSnapshot().quote?.amountIn).toBe(9_193_160n); // E3
  });
  test('custom protection above 5% is refused, not rounded', async () => {
    s = await ready();
    s.ctl.setCustom('7');
    expect(s.ctl.getSnapshot()).toMatchObject({ protectionError: 'tooHigh', preflight: { issues: [{ code: 'protection' }] } });
    s.ctl.setCustom('2.5');
    expect(s.ctl.getSnapshot().protectionBps).toBe(250);
    s.ctl.setPreset(100);
    expect(s.ctl.getSnapshot().protectionBps).toBe(100);
  });
  test('an amount with no price says so', async () => {
    s = await ready();
    s.ctl.setKind('exactOut');
    s.f.setReserves([R_PDEX, 10n]); // the pool changed after this head's reserves were read
    await typeAndQuote(s, '0.00002');
    expect(s.ctl.getSnapshot().quoteFailed).toBe(true);
    expect(s.ctl.getSnapshot().preflight.issues[0]?.code).toBe('noQuote');
  });
});

describe('review, approval and the result', () => {
  test('the happy path: review shows E1, the reviewed call goes to the wallet, the event sets the result, Activity records it', async () => {
    s = await ready();
    s.ctl.openReview();
    const r = s.ctl.getSnapshot().review!;
    expect(r.model.minReceive?.amount).toBe(17_014_887n);
    expect(r.model.impactBps).toBe(429);
    expect(r.plan).toMatchObject({ kind: 'exactIn', amountIn: 100n * P, amountOutMin: 17_014_887n, sendTo: ALICE, keepAlive: true });
    expect(r.singleSource).toBe(true);
    expect(s.ctl.getSnapshot().confirmEnabled).toBe(true);
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(1);
    expect(s.f.sent[0]!.callHex).toBe(r.call.callHex);
    expect(s.f.sent[0]!.account.signer).toEqual({ tag: 'signer' });
    const h = s.f.sent[0]!.h;
    expect(s.ctl.getSnapshot().tx?.state.name).toBe('signing');
    h.onSentBlock?.(10);
    h.onTxHash?.(TX_HASH);
    h.emit({ type: 'pool', status: 'Ready' });
    const events = [
      ev('assetConversion', 'SwapExecuted', [me, me, c(100n * P), c(17_100_390n), [['Native', 1], [{ WithId: '777001' }, 2]]]),
      ev('transactionPayment', 'TransactionFeePaid', ['w', c(19_000_000_000n), c(0)]),
    ];
    h.onIncluded?.({ blockHash: `0x${'11'.repeat(32)}`, finalized: false, events });
    h.emit({ type: 'inBlock', blockHash: `0x${'11'.repeat(32)}`, outcome: { ok: true } });
    let tx = s.ctl.getSnapshot().tx!;
    expect(tx.state.name).toBe('inBlock');
    expect(tx.result).toEqual({ kind: 'amounts', paid: 100n * P, received: 17_100_390n });
    expect(tx.feePaid).toBe(19_000_000_000n);
    h.emit({ type: 'finalized', blockHash: `0x${'11'.repeat(32)}`, outcome: { ok: true } });
    tx = s.ctl.getSnapshot().tx!;
    expect(tx.state.name).toBe('finalized');
    const rec = s.activity.getSnapshot()[0]!;
    expect(rec).toMatchObject({ state: 'finalized', account: ALICE, supportCode: TX_HASH.slice(0, 10), pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' } });
    expect(rec.legs[0]).toMatchObject({ txHash: TX_HASH, sentBlock: 10, blockHash: `0x${'11'.repeat(32)}` });
    expect(rec.amounts).toMatchObject({ in: String(100n * P), outMin: '17014887', outActual: '17100390', feePaid: '19000000000' });
    s.ctl.resetTx();
    expect(s.ctl.getSnapshot()).toMatchObject({ tx: null, form: { text: '' } });
  });
  test('a fee swap before the user swap in the same events: the result is the user swap, matched on the plan amount (audit MON-17)', async () => {
    s = await ready();
    s.ctl.openReview();
    await s.ctl.confirm();
    const h = s.f.sent[0]!.h;
    h.onSentBlock?.(10); h.onTxHash?.(TX_HASH); h.emit({ type: 'pool', status: 'Ready' });
    h.onIncluded?.({ blockHash: `0x${'11'.repeat(32)}`, finalized: false, events: [
      ev('assetConversion', 'SwapExecuted', [me, me, c(4n), c(17_100_390n), [['Native', 4], [{ WithId: '777001' }, 2]]]),
      ev('assetConversion', 'SwapExecuted', [me, me, c(100n * P), c(17_100_388n), [['Native', 1], [{ WithId: '777001' }, 2]]]),
    ] });
    expect(s.ctl.getSnapshot().tx!.result).toEqual({ kind: 'amounts', paid: 100n * P, received: 17_100_388n });
  });
  test('S8-2: a swap with the plan amount by another account, or for the other direction, is not the result; the signer\'s swap is', async () => {
    s = await ready();
    s.ctl.openReview();
    await s.ctl.confirm();
    const h = s.f.sent[0]!.h;
    h.onSentBlock?.(10); h.onTxHash?.(TX_HASH); h.emit({ type: 'pool', status: 'Ready' });
    h.onIncluded?.({ blockHash: `0x${'11'.repeat(32)}`, finalized: false, events: [
      ev('assetConversion', 'SwapExecuted', [someoneElse, me, c(100n * P), c(1n), [['Native', 1], [{ WithId: '777001' }, 2]]]),
      ev('assetConversion', 'SwapExecuted', [me, me, c(100n * P), c(2n), [[{ WithId: '777001' }, 1], ['Native', 2]]]),
      ev('assetConversion', 'SwapExecuted', [me, me, c(100n * P), c(17_100_388n), [['Native', 1], [{ WithId: '777001' }, 2]]]),
    ] });
    expect(s.ctl.getSnapshot().tx!.result).toEqual({ kind: 'amounts', paid: 100n * P, received: 17_100_388n });
  });
  test('a fresh price review keeps the original route check', async () => {
    s = await ready();
    let allowed = true;
    s.ctl.openReview(() => allowed);
    s.f.setReserves([R_PDEX, (R_USDT * 99n) / 100n]);
    s.f.emitHead(11);
    await flush();
    await s.ctl.confirm();
    expect(s.ctl.getSnapshot().review?.notice).toBe('priceChanged');
    allowed = false;
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0);
    expect(s.ctl.getSnapshot()).toMatchObject({ notice: 'move.paused', review: null });
  });
  test('the price moved more than 0.1% before the wallet: the review re-opens with "The price changed"', async () => {
    s = await ready();
    s.ctl.openReview();
    s.f.setReserves([R_PDEX, (R_USDT * 99n) / 100n]);
    s.f.emitHead(11);
    await flush();
    await s.ctl.confirm();
    const r = s.ctl.getSnapshot().review!;
    expect(r.notice).toBe('priceChanged');
    expect(s.f.sent).toHaveLength(0);
    expect(r.model.receive.amount < 17_100_388n).toBe(true);
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(1);
    expect((s.f.sent[0]!.plan as typeof r.plan).amountOutMin).toBe(r.plan.amountOutMin);
  });
  test('exact-out: a cheaper fresh quote does not hide that the balance must cover the signed most-you-pay; the review re-opens (audit MON-16)', async () => {
    s = await ready();
    s.ctl.setKind('exactOut'); await typeAndQuote(s, '1');
    const routeAllows = () => true;
    s.ctl.openReview(routeAllows);
    const reviewed = s.ctl.getSnapshot().review!;
    const signedMax = reviewed.plan.amountInMax;
    // Cheaper now: the fresh most-you-pay is about 1% lower than the one in the reviewed call.
    s.f.setReserves([R_PDEX, (R_USDT * 101n) / 100n]);
    // The balance covers the fresh figure, not the signed one (1 PDEX minimum and the buffered fee kept).
    s.f.setBalances({ native: { free: 10n ** 12n + feeWithBuffer(reviewed.model.networkFee!.amount, TESTNET.limits.feeBufferBps) + signedMax - 1n, reserved: 0n, frozen: 0n }, usdt: { balance: 50_000_000n, status: 'Liquid' } });
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0);
    const r = s.ctl.getSnapshot().review!;
    expect(r.routeAllows).toBe(routeAllows);
    expect(r.id).not.toBe(reviewed.id);
    expect(r.notice).toBe('priceChanged');
    expect(r.plan.amountInMax < signedMax).toBe(true);
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(1);
    expect((s.f.sent[0]!.plan as typeof r.plan).amountInMax).toBe(r.plan.amountInMax);
  });
  test('heads land during every confirm quote: the reviewed swap is still signed once, quoted at the head of the press', async () => {
    for (const kind of ['exactIn', 'exactOut'] as const) {
      s = await ready();
      if (kind === 'exactOut') { s.ctl.setKind('exactOut'); await typeAndQuote(s, '1'); }
      s.ctl.openReview();
      const r = s.ctl.getSnapshot().review!;
      const f = s.f; const original = f.session.quote; let emitted = 0;
      const spy = vi.spyOn(f.session, 'quote').mockImplementation(async (req, at) => { const q = await original(req, at); if (emitted++ < 20) f.emitHead(); return q; });
      await s.ctl.confirm();
      await flush();
      expect(s.f.sent).toHaveLength(1);
      expect(s.f.sent[0]!.callHex).toBe(r.call.callHex);
      expect(spy.mock.calls[0]![1].number).toBe(10);
      expect(s.ctl.getSnapshot().head!.number).toBeGreaterThan(12);
      s.ctl.stop();
    }
    s = null;
  });
  test('Confirm again after the message reads afresh: a moved price re-opens the review (nothing signed), the next Confirm signs once with the new limits', async () => {
    s = await ready();
    s.ctl.openReview();
    vi.spyOn(s.f.session, 'quote').mockRejectedValueOnce(new Error('offline'));
    await s.ctl.confirm();
    expect(s.ctl.getSnapshot().review?.notice).toBe('notConfirmed');
    s.f.setReserves([R_PDEX, (R_USDT * 99n) / 100n]);
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0);
    const r = s.ctl.getSnapshot().review!;
    expect(r.notice).toBe('priceChanged');
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(1);
    expect((s.f.sent[0]!.plan as typeof r.plan).amountOutMin).toBe(r.plan.amountOutMin);
  });
  test('a 3% move against the finalized reference: one look, then it may go', async () => {
    s = await ready({ crossCheck: { result: 'match', agreeing: 1, reference: { number: 1, reserves: [R_PDEX, (R_USDT * 97n) / 100n] } } });
    s.ctl.openReview();
    const r = s.ctl.getSnapshot().review!;
    expect(r.deviationShown).toBe(true);
    expect(r.deviationBps).toBeGreaterThanOrEqual(300);
    expect(r.singleSource).toBe(false);
    s.clock.t += 7_000;
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(1);
  });
  test('deviation that appears after the review: re-review once, then it may go', async () => {
    s = await ready({ crossCheck: { result: 'match', agreeing: 1 } });
    s.ctl.openReview();
    s.f.setCrossCheck({ reference: { number: 2, reserves: [R_PDEX, (R_USDT * 97n) / 100n] } });
    s.clock.t += 7_000;
    await s.ctl.confirm();
    expect(s.ctl.getSnapshot().review?.notice).toBe('deviation');
    expect(s.f.sent).toHaveLength(0);
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(1);
  });
  test('the status file closing between review and wallet stops it (fail closed)', async () => {
    s = await ready();
    s.ctl.openReview();
    s.setStatus(false);
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0);
    expect(s.ctl.getSnapshot().review).toBeNull();
    expect(s.ctl.getSnapshot().preflight.issues[0]?.code).toBe('status');
  });
  test('balances that changed before the wallet are checked again', async () => {
    s = await ready();
    s.ctl.openReview();
    s.f.setBalances({ native: { free: 50n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'none' } });
    s.f.emitHead(11);
    await flush();
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0);
    expect(s.ctl.getSnapshot().preflight.issues[0]?.code).toBe('notEnough');
  });
  test('price change at 15%: acknowledge and type the amount again (J3)', async () => {
    s = await ready({ balances: { native: { free: 10_000n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'none' } } });
    await typeAndQuote(s, '1000');
    s.ctl.openReview();
    expect(s.ctl.getSnapshot().review?.model.impactLevel).toBe('confirm');
    expect(s.ctl.getSnapshot().confirmEnabled).toBe(false);
    s.ctl.setAcknowledged(true);
    expect(s.ctl.getSnapshot().confirmEnabled).toBe(false);
    s.ctl.setRetyped('100');
    expect(s.ctl.getSnapshot().confirmEnabled).toBe(false);
    s.ctl.setRetyped('1000');
    expect(s.ctl.getSnapshot().confirmEnabled).toBe(true);
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(1);
  });
  test('refresh() with the same extension (a new signer object) keeps the review; another extension for the same address closes it', async () => {
    s = await ready();
    s.ctl.setAccount({ address: ALICE, source: 'talisman', signer: { tag: 'first enable' } }); await flush(); s.ctl.dismissNotice();
    s.ctl.openReview();
    s.ctl.setAccount({ address: ALICE, source: 'talisman', signer: { tag: 'second enable' } });
    expect(s.ctl.getSnapshot().review).not.toBeNull();
    expect(s.ctl.getSnapshot().notice).toBeNull();
    s.ctl.setAccount({ address: ALICE, source: 'subwallet-js', signer: { tag: 'another extension' } });
    expect(s.ctl.getSnapshot()).toMatchObject({ review: null, notice: 'swap.accountChanged' });
    expect(s.f.sent).toHaveLength(0);
  });
  test('account change and runtime upgrade close the review; nothing is sent', async () => {
    s = await ready();
    s.ctl.openReview();
    s.ctl.setAccount({ address: BOB, signer: {} });
    expect(s.ctl.getSnapshot()).toMatchObject({ review: null, notice: 'swap.accountChanged' });
    s.ctl.dismissNotice();
    s.ctl.setAccount({ address: ALICE, signer: {} });
    await flush();
    s.ctl.openReview();
    expect(s.ctl.getSnapshot().review).not.toBeNull();
    s.f.upgrade();
    await flush();
    expect(s.ctl.getSnapshot()).toMatchObject({ review: null, notice: 'conn.upgraded' });
    expect(s.f.sent).toHaveLength(0);
  });
  test('the call changed under the review (runtime upgrade at the last moment): nothing sent, said plainly', async () => {
    s = await ready();
    s.ctl.openReview();
    s.f.failSend(new CallChangedError());
    await s.ctl.confirm();
    expect(s.ctl.getSnapshot()).toMatchObject({ tx: null, notice: 'swap.callChanged' });
  });
  test('any other throw from send is a failed transaction, not a crash', async () => {
    s = await ready();
    s.ctl.openReview();
    s.f.failSend(new Error('weird'));
    await s.ctl.confirm();
    expect(s.ctl.getSnapshot().tx?.state.name).toBe('failed');
  });
  test('wallet says no: neutral "Approval cancelled", the record says rejected', async () => {
    s = await ready();
    s.ctl.openReview();
    await s.ctl.confirm();
    s.f.sent[0]!.h.emit({ type: 'walletRejected' });
    expect(s.ctl.getSnapshot().tx?.state.name).toBe('rejected');
    expect(s.activity.getSnapshot()[0]?.state).toBe('rejected');
  });
  test('price protection hit: failed with the pallet error recorded once final; before that it waits (audit MON-6)', async () => {
    s = await ready();
    s.ctl.openReview();
    await s.ctl.confirm();
    const outcome = { ok: false, failure: { code: 'assetConversion.ProvidedMinimumNotSufficientForSwap' } } as const;
    s.f.sent[0]!.h.emit({ type: 'pool', status: 'Ready' });
    s.f.sent[0]!.h.emit({ type: 'inBlock', blockHash: '0xb', outcome });
    expect(s.activity.getSnapshot()[0]!).toMatchObject({ state: 'unconfirmed', legs: [{ note: 'failedInBlock' }] });
    expect(s.activity.getSnapshot()[0]!.legs[0].error).toBeUndefined();
    s.f.sent[0]!.h.emit({ type: 'finalized', blockHash: '0xb', outcome });
    const rec = s.activity.getSnapshot()[0]!;
    expect(rec.state).toBe('failed');
    expect(rec.legs[0].error).toEqual({ code: 'assetConversion.ProvidedMinimumNotSufficientForSwap', copyKey: 'err.priceMoved.main' });
    expect(rec.legs[0].blockHash).toBeUndefined(); // '0xb' is not a real hash and is not stored
  });
  test('a retraction is not a failure; the tracker remembers it', async () => {
    s = await ready();
    s.ctl.openReview();
    await s.ctl.confirm();
    const h = s.f.sent[0]!.h;
    h.emit({ type: 'pool', status: 'Ready' });
    h.emit({ type: 'inBlock', blockHash: '0xb', outcome: { ok: true } });
    h.emit({ type: 'pool', status: 'Retracted' });
    expect(s.ctl.getSnapshot().tx).toMatchObject({ retracted: true, state: { name: 'broadcast' } });
    s.ctl.resetTx(); // not allowed while still in flight
    expect(s.ctl.getSnapshot().tx).not.toBeNull();
    h.onTxHash?.('0xnothex'); // ignored
    expect(s.ctl.getSnapshot().tx?.record.legs[0].txHash).toBeUndefined();
  });
  test('storage that refuses writes: the swap goes on, the screen says it was not saved', async () => {
    const broken = { getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: () => {}, m: new Map<string, string>() };
    s = await ready({ storage: broken });
    s.ctl.openReview();
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(1);
    expect(s.ctl.getSnapshot().notice).toBe('activity.notSaved');
  });
  test('the finalized reference is stored for the next session and read back', async () => {
    const storage = memoryStorage();
    s = await ready({ storage, crossCheck: { result: 'match', agreeing: 1, reference: { number: 5, reserves: [R_PDEX, R_USDT] } } });
    expect(JSON.parse(storage.getItem('polkapool:v1:polkadex-testnet:reference')!)).toEqual({ number: 5, pdex: R_PDEX.toString(), usdt: R_USDT.toString(), savedMs: 1_000 });
    s.ctl.stop();
    // Next session: the stored reference is 4% away, so the first quote asks for one look.
    storage.setItem('polkapool:v1:polkadex-testnet:reference', JSON.stringify({ number: 5, pdex: R_PDEX.toString(), usdt: ((R_USDT * 96n) / 100n).toString(), savedMs: 900 }));
    s = await ready({ storage, crossCheck: { result: 'match', agreeing: 1, reference: null } });
    s.ctl.openReview();
    expect(s.ctl.getSnapshot().review?.deviationShown).toBe(true);
    s.ctl.stop();
    const far = ((R_USDT * 96n) / 100n).toString();
    const tooOld = 1_000 - STORED_REFERENCE_MAX_AGE_MS - 1;
    for (const bad of ['{', '{"number":"x"}', '{"number":1,"pdex":"-1","usdt":"2"}',
      // No age (the old format), too old, or from the future: never used.
      JSON.stringify({ number: 5, pdex: R_PDEX.toString(), usdt: far }),
      JSON.stringify({ number: 5, pdex: R_PDEX.toString(), usdt: far, savedMs: tooOld }),
      JSON.stringify({ number: 5, pdex: R_PDEX.toString(), usdt: far, savedMs: 5_000 })]) {
      storage.setItem('polkapool:v1:polkadex-testnet:reference', bad);
      s = await ready({ storage, crossCheck: { result: 'match', agreeing: 1, reference: null } });
      s.ctl.openReview();
      expect(s.ctl.getSnapshot().review?.deviationShown).toBe(false);
      s.ctl.stop();
    }
  });
  test('a stored reference that ages past the limit during the session stops being used', async () => {
    const storage = memoryStorage();
    storage.setItem('polkapool:v1:polkadex-testnet:reference', JSON.stringify({ number: 5, pdex: R_PDEX.toString(), usdt: ((R_USDT * 96n) / 100n).toString(), savedMs: 1_000 }));
    s = await ready({ storage, crossCheck: { result: 'match', agreeing: 1, reference: null } });
    expect(s.ctl.getSnapshot().integrity?.review).toBe(true);
    s.clock.t += STORED_REFERENCE_MAX_AGE_MS + 1;
    s.ctl.dismissNotice(); // re-derives at the new time
    expect(s.ctl.getSnapshot().integrity?.review).toBe(false);
  });
  test('connection state follows the session; stop ends every subscription', async () => {
    s = setup();
    s.f.setState('reconnecting');
    expect(s.ctl.getSnapshot().conn).toBe('reconnecting');
    expect(s.ctl.getSnapshot().preflight.issues[0]?.code).toBe('offline');
    expect(s.f.headCount()).toBe(1);
    s.ctl.stop();
    expect(s.f.headCount()).toBe(0);
    s.ctl.start(); // StrictMode mounts twice: start after stop works again
    expect(s.f.headCount()).toBe(1);
  });
});

describe('M2 review fixes', () => {
  const UNKNOWN = { ok: null, reason: 'internalError' } as const;
  async function sentAndIncluded(o: Parameters<typeof setup>[0] = {}) {
    const st = await ready(o);
    st.ctl.openReview();
    await st.ctl.confirm();
    const h = st.f.sent[0]!.h;
    h.onSentBlock?.(10);
    h.onTxHash?.(TX_HASH);
    h.emit({ type: 'pool', status: 'Ready' });
    return { st, h };
  }
  test('included with unreadable events: "checking on chain", never success; settled by hash', async () => {
    const { st, h } = await sentAndIncluded();
    s = st;
    st.f.session.verify = async () => ({
      found: true, blockHash: `0x${'33'.repeat(32)}`, blockNumber: 11, finalized: true, outcome: { ok: true },
      swap: { amountIn: 100n * P, amountOut: 17_100_390n, pathFirst: 'Native', pathLast: { WithId: '777001' } }, liquidity: null, feePaid: 19_000_000_000n,
    });
    h.emit({ type: 'inBlock', blockHash: `0x${'33'.repeat(32)}`, outcome: UNKNOWN });
    let tx = st.ctl.getSnapshot().tx!;
    expect(tx.state).toMatchObject({ name: 'unconfirmed', note: 'outcomeUnknown' });
    expect(txSucceeded(tx.state)).toBe(false);
    expect(txLine(tx.state, tx.retracted).copyKey).toBe('tx.checkingChain');
    expect(st.activity.getSnapshot()[0]?.legs[0]).toMatchObject({ state: 'unconfirmed', note: 'outcomeUnknown' });
    await flush();
    tx = st.ctl.getSnapshot().tx!;
    expect(tx.state.name).toBe('finalized');
    expect(tx.result).toEqual({ kind: 'amounts', paid: 100n * P, received: 17_100_390n });
    const rec = st.activity.getSnapshot()[0]!;
    expect(rec.state).toBe('finalized');
    expect(rec.legs[0].note).toBeUndefined();
    expect(rec.amounts).toMatchObject({ outActual: '17100390', feePaid: '19000000000' });
  });
  test('signed, then no answer from the node: "check Activity", never "nothing spent", and settled by hash', async () => {
    const { st, h } = await sentAndIncluded();
    s = st;
    let asked = 0;
    st.f.session.verify = async () => {
      asked += 1;
      return { found: true, blockHash: `0x${'33'.repeat(32)}`, blockNumber: 11, finalized: true, outcome: { ok: true },
        swap: { amountIn: 100n * P, amountOut: 17_100_390n, pathFirst: 'Native', pathLast: { WithId: '777001' } }, liquidity: null, feePaid: 19_000_000_000n };
    };
    h.emit({ type: 'sendUnknown' });
    let tx = st.ctl.getSnapshot().tx!;
    expect(tx.state).toEqual({ name: 'unconfirmed', note: 'sendUnknown' });
    const line = txLine(tx.state, tx.retracted);
    expect(line.copyKey).toBe('tx.sendUnknown');
    expect(line.error).toBeNull();
    expect(st.activity.getSnapshot()[0]?.legs[0]).toMatchObject({ state: 'unconfirmed', note: 'sendUnknown', txHash: TX_HASH });
    await flush();
    expect(asked).toBe(1);
    tx = st.ctl.getSnapshot().tx!;
    expect(tx.state.name).toBe('finalized');
  });
  test('the best head passes the sending window: never "nothing happened" from that alone, settled by hash on final blocks (audit MON-14)', async () => {
    const { st, h } = await sentAndIncluded();
    s = st;
    let asked = 0;
    st.f.session.verify = async () => {
      asked += 1;
      return { found: true, blockHash: `0x${'33'.repeat(32)}`, blockNumber: 74, finalized: true, outcome: { ok: true },
        swap: { amountIn: 100n * P, amountOut: 17_100_390n, pathFirst: 'Native', pathLast: { WithId: '777001' } }, liquidity: null, feePaid: 19_000_000_000n };
    };
    h.emit({ type: 'eraExpired' });
    expect(st.ctl.getSnapshot().tx!.state).toEqual({ name: 'unconfirmed', note: 'expiryCheck' });
    expect(st.activity.getSnapshot()[0]?.legs[0]).toMatchObject({ state: 'unconfirmed', note: 'expiryCheck' });
    await flush();
    expect(asked).toBe(1);
    expect(st.ctl.getSnapshot().tx!.state.name).toBe('finalized');
  });
  test('included with no events and nothing found by hash yet: stays "checking", the record says so', async () => {
    const { st, h } = await sentAndIncluded();
    s = st;
    h.emit({ type: 'inBlock', blockHash: `0x${'33'.repeat(32)}`, outcome: { ok: null, reason: 'noEvents' } });
    h.emit({ type: 'finalized', blockHash: `0x${'33'.repeat(32)}`, outcome: { ok: null, reason: 'noEvents' } });
    await flush();
    const tx = st.ctl.getSnapshot().tx!;
    expect(tx.state).toMatchObject({ name: 'unconfirmed', note: 'outcomeUnknown' });
    expect(txSucceeded(tx.state)).toBe(false);
    expect(st.activity.getSnapshot()[0]).toMatchObject({ state: 'unconfirmed', legs: [{ note: 'outcomeUnknown', txHash: TX_HASH }] });
  });
  test('a by-hash check that also cannot read the outcome is asked once, not in a loop', async () => {
    const { st, h } = await sentAndIncluded();
    s = st;
    let calls = 0;
    st.f.session.verify = async () => {
      calls++;
      return { found: true, blockHash: `0x${'33'.repeat(32)}`, blockNumber: 11, finalized: true, outcome: { ok: null, reason: 'noEvents' }, swap: null, liquidity: null, feePaid: null };
    };
    h.emit({ type: 'inBlock', blockHash: `0x${'33'.repeat(32)}`, outcome: UNKNOWN });
    await flush(20);
    expect(calls).toBe(1);
    expect(st.ctl.getSnapshot().tx?.state).toMatchObject({ name: 'unconfirmed', note: 'outcomeUnknown' });
  });
  test('the cross-check runs again on every re-quote, however recent the last one', async () => {
    s = await ready();
    s.ctl.openReview();
    const before = s.f.counts.crossCheck;
    await s.ctl.confirm();
    expect(s.f.counts.crossCheck).toBeGreaterThan(before);
    expect(s.f.sent).toHaveLength(1);
  });
  test('balances are read again on re-quote even with no new head', async () => {
    s = await ready();
    s.ctl.openReview();
    s.f.setBalances({ native: { free: 50n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'none' } });
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0);
    expect(s.ctl.getSnapshot().review).toBeNull();
  });
  test('"Updating" never hides the balance check: the full pre-flight runs on the fresh quote', async () => {
    s = await ready();
    s.ctl.openReview();
    s.clock.t += 20_000; // the shown quote is now "Updating" by age
    s.f.setBalances({ native: { free: 50n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'none' } });
    s.f.emitHead(11);
    await flush();
    expect(s.ctl.getSnapshot().preflight.issues[0]?.code).toBe('updating');
    expect(s.ctl.getSnapshot().confirmEnabled).toBe(true);
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0);
  });
  test('confirm acts only on the review it was started for: cancel and reopen, nothing is sent', async () => {
    s = await ready();
    s.ctl.openReview();
    const first = s.ctl.getSnapshot().review!.id;
    const release = s.f.holdQuotes();
    const pending = s.ctl.confirm();
    s.ctl.cancelReview();
    s.ctl.openReview();
    const second = s.ctl.getSnapshot().review!;
    expect(second.id).not.toBe(first);
    release();
    await pending;
    await flush();
    expect(s.f.sent).toHaveLength(0);
    expect(s.ctl.getSnapshot().review).toMatchObject({ id: second.id, checking: false });
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(1);
  });
  test('a big gap against a finalized reference more than 20 blocks behind says "confirmed state is behind"', async () => {
    s = await ready({ crossCheck: { result: 'match', agreeing: 1, reference: { number: 1, reserves: [R_PDEX, (R_USDT * 94n) / 100n] } } });
    expect(s.ctl.getSnapshot().preflight.issues[0]?.code).toBe('deviationRefuse'); // quote at 10, reference at 1
    s.f.emitHead(30);
    await flush();
    expect(s.ctl.getSnapshot().preflight.issues[0]).toMatchObject({ code: 'referenceStale', copyKey: 'quote.referenceStale.main' });
  });
});

describe('missing state refuses the action instead of trusting an assertion', () => {
  test('a review with no fee or no balances on record is refused with a clear notice', async () => {
    for (const field of ['fee', 'balances'] as const) {
      s = await ready(); (s.ctl as any)[field] = null;
      s.ctl.openReview();
      expect(s.ctl.getSnapshot().review).toBeNull(); expect(s.ctl.getSnapshot().notice).toBe('action.refused');
      s.ctl.stop();
    }
  });
  test('confirming without a current head refuses before any wallet request', async () => {
    s = await ready(); s.ctl.openReview(); expect(s.ctl.getSnapshot().confirmEnabled).toBe(true);
    (s.ctl as any).head = null;
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0); expect(s.ctl.getSnapshot().review).toBeNull(); expect(s.ctl.getSnapshot().notice).toBe('action.refused');
  });
  test('a reviewed swap with no network fee on record is refused and leaves no Activity record', async () => {
    s = await ready(); s.ctl.openReview();
    const r = (s.ctl as any).review; (s.ctl as any).review = { ...r, model: { ...r.model, networkFee: null } };
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0); expect(s.ctl.getSnapshot().tx).toBeNull(); expect(s.activity.getSnapshot()).toHaveLength(0);
    expect(s.ctl.getSnapshot().notice).toBe('action.refused');
  });
});


test('unsupported signing closes review, blocks another review, and recovers without losing the amount', async () => {
  s = await ready();
  s.ctl.openReview(); expect(s.ctl.getSnapshot().review).not.toBeNull();
  const caps = s.f.session.capabilities();
  s.f.session.capabilities = () => ({ ...caps, signing: { ok: false, reason: 'runtime.approvalsUnavailable' } });
  s.f.upgrade(); await flush();
  expect(s.ctl.getSnapshot().preflight.issues[0]?.copyKey).toBe('runtime.approvalsUnavailable');
  s.ctl.openReview(); await s.ctl.confirm();
  expect(s.ctl.getSnapshot().review).toBeNull(); expect(s.f.sent).toHaveLength(0);
  s.f.session.capabilities = () => caps; s.f.upgrade(395); await flush();
  expect(s.ctl.getSnapshot().form.text).not.toBe('');
  s.ctl.openReview(); expect(s.ctl.getSnapshot().review).not.toBeNull();
});


test('an upgrade while the confirmation quote is loading cancels that approval', async () => {
  s = await ready(); s.ctl.openReview();
  const release = s.f.holdQuotes(), pending = s.ctl.confirm();
  const caps = s.f.session.capabilities();
  s.f.session.capabilities = () => ({ ...caps, signing: { ok: false, reason: 'runtime.checking' } });
  s.f.upgrade(); release(); await pending;
  expect(s.f.sent).toHaveLength(0); expect(s.ctl.getSnapshot().review).toBeNull();
  expect(s.ctl.getSnapshot().preflight.issues[0]?.copyKey).toBe('runtime.checking');
});

test('a quote started before a round trip cannot match the retyped amount', async () => {
  s = await ready();
  const release = s.f.holdQuotes(), calls = s.f.counts.quote;
  await typeAndQuote(s, '8');
  expect(s.f.counts.quote).toBeGreaterThan(calls);
  s.ctl.selectLocal('USDT');
  s.ctl.selectLocal('PDEX');
  s.ctl.setText('8');
  release(); await flush();
  expect(s.ctl.getSnapshot().quote).toBeNull();
  s.timers.runAll(); await flush();
  expect(s.ctl.getSnapshot().quote).toBeTruthy();
});

test('a fresh reversal does not inherit the failure of an earlier quote', async () => {
  s = await ready();
  vi.spyOn(s.f.session, 'quote').mockResolvedValueOnce('no-quote');
  await typeAndQuote(s, '8');
  expect(s.ctl.getSnapshot().quoteFailed).toBe(true);
  s.ctl.selectLocal('USDT');
  s.ctl.selectLocal('PDEX');
  s.ctl.setText('8');
  expect(s.ctl.getSnapshot().quoteFailed).toBe(false);
});

test('local pair selection cannot retarget a review or pending submission', async () => {
  s = await ready(); s.ctl.openReview();
  const reviewed = s.ctl.getSnapshot();
  expect(reviewed.review).toBeTruthy();
  s.ctl.selectLocal('USDT');
  expect(s.ctl.getSnapshot()).toBe(reviewed);
  await s.ctl.confirm();
  const pending = s.ctl.getSnapshot();
  expect(pending.tx).toBeTruthy();
  s.ctl.selectLocal('USDT');
  expect(s.ctl.getSnapshot()).toBe(pending);
  expect(s.f.sent).toHaveLength(1);
});

// #123: the explorer needs the block number with the hash, and the pair must always describe one block.
test('the record keeps the number of the block that holds the transaction, never one from an earlier block', async () => {
  s = await ready(); s.ctl.openReview(); await s.ctl.confirm();
  const h = s.f.sent[0]!.h, first = `0x${'11'.repeat(32)}`, second = `0x${'22'.repeat(32)}`, leg = () => s!.activity.getSnapshot()[0]!.legs[0];
  h.onSentBlock?.(10); h.onTxHash?.(TX_HASH); h.emit({ type: 'pool', status: 'Ready' });
  h.emit({ type: 'inBlock', blockHash: first, blockNumber: 11, outcome: { ok: true } });
  expect(leg()).toMatchObject({ blockHash: first, blockNumber: 11 });
  h.emit({ type: 'pool', status: 'Retracted' });
  h.emit({ type: 'inBlock', blockHash: second, outcome: { ok: true } });
  expect(leg().blockHash).toBe(second); expect(leg()).not.toHaveProperty('blockNumber');
  h.emit({ type: 'finalized', blockHash: second, blockNumber: 12, outcome: { ok: true } });
  expect(leg()).toMatchObject({ blockHash: second, blockNumber: 12, state: 'finalized' });
});

// Independent review of #123: a check that started in a block the chain later dropped must not rewrite the final one.
test.each([['another block', '11', 11, '22', 12], ['the same block', '22', 12, '22', 12]] as const)('a late by-hash answer about %s keeps the final block', async (_which, seen, n, final, m) => {
  s = await ready(); s.ctl.openReview(); await s.ctl.confirm();
  const h = s.f.sent[0]!.h, at = (b: string) => `0x${b.repeat(32)}`; let answer!: (v: unknown) => void;
  s.f.session.verify = (() => new Promise(done => { answer = done; })) as never;
  h.onSentBlock?.(10); h.onTxHash?.(TX_HASH); h.emit({ type: 'pool', status: 'Ready' });
  h.emit({ type: 'inBlock', blockHash: at('11'), blockNumber: 11, outcome: { ok: null, reason: 'internalError' } }); await flush();
  h.emit({ type: 'finalized', blockHash: at(final), blockNumber: m, outcome: { ok: true } });
  answer({ found: true, blockHash: at(seen), blockNumber: n, finalized: false, outcome: { ok: true }, swap: null, liquidity: null, feePaid: 19_000_000_000n }); await flush();
  const record = s.activity.getSnapshot()[0]!;
  expect(record.legs[0]).toMatchObject({ state: 'finalized', blockHash: at('22'), blockNumber: 12 });
  expect(record.amounts.feePaid).toBe(seen === final ? '19000000000' : undefined);
});
