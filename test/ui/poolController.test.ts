// The Pool controller end to end against the fake session: the one-block
// pool read on each head, the linked deposit, the withdrawal choices, the
// pre-flight, the review, the replay of the reviewed call before the wallet,
// the status gate (deposits only), the call that goes to the wallet,
// lifecycle, results from LiquidityAdded / LiquidityRemoved, the position
// after, and the Activity record.

import { headStallMs } from '../../src/core/swap/confirmNotice.ts';

const HEAD_STALL_MS = headStallMs(12_000); // five block times on the testnet's 12 s blocks (audit MON-20)
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { PoolController } from '../../src/features/pool/controller.ts';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { CallChangedError } from '../../src/chain/swapSession.ts';
import type { AddPlan, RemovePlan } from '../../src/core/pool/plan.ts';
import { FEE, LP_SUPPLY, P, R_PDEX, R_USDT, TX_HASH, fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';

const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const ALICE = encodeSs58(Uint8Array.from({ length: 32 }, () => 7), hash);
const BOB = encodeSs58(Uint8Array.from({ length: 32 }, () => 8), hash);
const ev = (section: string, method: string, data: unknown[] = []) => ({ event: { section, method, data } });
const c = (v: unknown) => ({ toString: () => String(v) });
const POOL_ID = ['Native', { WithId: '777001' }];
const BLOCK = `0x${'11'.repeat(32)}`;

function setup(o: Parameters<typeof fakeSession>[0] & { status?: boolean; storage?: ReturnType<typeof memoryStorage> | null; net?: typeof TESTNET; refreshStatus?: () => Promise<boolean>; mono?: () => number } = {}) {
  const f = fakeSession(o);
  const timers = manualTimers();
  const clock = { t: 1_000 };
  const storage = o.storage === undefined ? memoryStorage() : o.storage;
  const activity = new ActivityStore(storage, 'polkadex-testnet');
  let status = o.status ?? true;
  let n = 0;
  const ctl = new PoolController({
    session: f.session, net: o.net ?? TESTNET, configOk: true, approvalsAllowed: true, statusAllowsAdd: () => status, activity,
    ...(o.refreshStatus ? { refreshStatus: o.refreshStatus } : {}),
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout, now: () => clock.t, ...(o.mono ? { mono: o.mono } : {}), randomId: () => `${(++n).toString(16).padStart(8, '0')}cafe`, appCommit: 'abc123', hash,
  });
  ctl.start();
  return { f, ctl, timers, clock, activity, storage, setStatus: (v: boolean) => { status = v; } };
}

test('picker access rechecks current deposit status, keeping withdrawal independent', async () => {
  const s = setup();
  s.f.emitHead(10); await flush();
  s.ctl.setAddText('USDT', '10');
  expect(s.ctl.getSnapshot().add.issues[0]?.code).toBe('connect');
  expect(s.ctl).toHaveProperty('walletStepReady', expect.any(Function));
  expect(s.ctl.walletStepReady('add')).toBe(true);
  s.setStatus(false);
  expect(s.ctl.walletStepReady('add')).toBe(false);
  expect(s.ctl.getSnapshot().add.issues[0]?.code).toBe('status');
  s.ctl.setTab('remove');
  s.ctl.setPercent(25);
  expect(s.ctl.walletStepReady('add')).toBe(false);
  expect(s.ctl.walletStepReady('remove')).toBe(true);
  s.setStatus(true);
  expect(s.ctl.walletStepReady('add')).toBe(false);
  s.ctl.stop();
});

async function connected(o: Parameters<typeof setup>[0] = {}) {
  const s = setup(o);
  s.f.emitHead(10);
  await flush();
  s.ctl.setAccount({ address: ALICE, signer: { tag: 'signer' } });
  await flush();
  return s;
}

async function readyAdd(o: Parameters<typeof setup>[0] = {}) {
  const s = await connected(o);
  s.ctl.setAddText('USDT', '10');
  await flush();
  return s;
}

let s: Awaited<ReturnType<typeof connected>> | null = null;
beforeEach(() => { s = null; });
afterEach(() => { s?.ctl.stop(); });

test.each(['halt', 'unreachable'])('fresh %s status stops a pool deposit', async (mode) => {
  const refreshStatus = vi.fn(async () => { if (mode === 'unreachable') throw new Error('offline'); return false; });
  s = await readyAdd({ refreshStatus }); s.ctl.openReview(); expect(s.ctl.getSnapshot().confirmEnabled).toBe(true);
  await s.ctl.confirm(); expect(refreshStatus).toHaveBeenCalledOnce(); expect(s.f.sent).toHaveLength(0);
});
test('cancellation during the status fetch does not send a pool deposit', async () => {
  let release!: (v: boolean) => void;
  const refreshStatus = vi.fn(() => new Promise<boolean>((r) => { release = r; }));
  s = await readyAdd({ refreshStatus }); s.ctl.openReview(); const pending = s.ctl.confirm(); await flush();
  expect(refreshStatus).toHaveBeenCalledOnce(); s.ctl.cancelReview(); release(true); await pending; expect(s.f.sent).toHaveLength(0);
  refreshStatus.mockResolvedValue(true); s.ctl.openReview(); await s.ctl.confirm(); expect(s.f.sent).toHaveLength(1);
});
test.each(['account', 'halt', 'stop'])('pool last wallet guard refuses a %s change', async (change) => {
  s = await readyAdd(); s.ctl.openReview(); await s.ctl.confirm();
  const guard = s.f.sent[0]!.h.beforeWallet; expect(guard).toBeTypeOf('function'); expect(() => guard!()).not.toThrow();
  if (change === 'account') s.ctl.setAccount({ address: BOB, signer: {} });
  if (change === 'halt') s.setStatus(false);
  if (change === 'stop') s.ctl.stop();
  expect(() => guard!()).toThrow();
});

describe('the pool read', () => {
  test('a missing USDT configuration, failed cross-check and failed reads remain unavailable', async () => {
    s = setup({ net: { ...TESTNET, assets: { ...TESTNET.assets, USDT: null } } }); s.ctl.setAddText('USDT', '1');
    vi.spyOn(s.f.session, 'poolState').mockRejectedValue(new Error('offline')); vi.spyOn(s.f.session, 'balances').mockRejectedValue(new Error('offline'));
    vi.spyOn(s.f.session, 'crossCheck').mockRejectedValue(new Error('offline')); vi.spyOn(s.f.session, 'selfCheck').mockRejectedValue(new Error('offline'));
    s.ctl.setAccount({ address: ALICE, signer: {} }); s.f.emitHead(10); s.f.upgrade(); await flush();
    expect(s.ctl.getSnapshot()).toMatchObject({ pool: 'unknown', balances: null, crossCheck: null, selfCheckProblems: ['self-check could not be read'] });
  });
  test('a late fee estimate and cross-check after stop do not change known values', async () => {
    s = await connected(); let fee!: (v: bigint) => void, cross!: () => void;
    vi.spyOn(s.f.session, 'estimateFee').mockImplementation(() => new Promise((r) => { fee = r; }));
    const original = s.f.session.crossCheck; vi.spyOn(s.f.session, 'crossCheck').mockImplementation(async () => { await new Promise<void>((r) => { cross = r; }); return original(); });
    s.clock.t = 100000; s.f.emitHead(11); s.ctl.setAddText('PDEX', '10'); await flush(); s.ctl.stop(); fee(1n); cross(); await flush();
    expect(s.ctl.getSnapshot().fee).toBeNull();
  });
  test('a missing holding does not project a zero starting balance in a single-source review', async () => {
    s = await connected(); s.f.setCrossCheck({ reference: null }); s.clock.t = 100000;
    const original = s.f.session.poolState; vi.spyOn(s.f.session, 'poolState').mockImplementation(async (...args) => ({ ...await original(...args), held: null }));
    s.f.emitHead(11); await flush(); s.ctl.setAddText('PDEX', '10'); await flush(); s.ctl.openReview();
    expect(s.ctl.getSnapshot().review).toMatchObject({ singleSource: true, shareAfterBps: null });
  });
  test('a failed read on account change cannot bring the prior holdings into a new deposit review', async () => {
    s = await readyAdd({ held: LP_SUPPLY / 100n });
    s.ctl.openReview();
    expect(s.ctl.getSnapshot().review?.shareAfterBps).toBe(341);
    vi.spyOn(s.f.session, 'poolState').mockRejectedValueOnce(new Error('offline'));
    s.ctl.setAccount({ address: BOB, signer: {} });
    await flush();
    expect(s.ctl.getSnapshot()).toMatchObject({ held: null, review: null });
    s.ctl.openReview();
    expect(s.ctl.getSnapshot().review).toMatchObject({ plan: { mintTo: BOB }, held: 0n, shareAfterBps: null });
    s.ctl.cancelReview();
    s.f.setHeld(0n);
    s.f.emitHead(11);
    await flush();
    s.ctl.openReview();
    expect(s.ctl.getSnapshot().review).toMatchObject({ plan: { mintTo: BOB }, shareAfterBps: 244 });
    expect(s.f.sent).toHaveLength(0);
  });
  test('nothing is known until the first head; then reserves, supply, position at that head', async () => {
    s = setup();
    let snap = s.ctl.getSnapshot();
    expect(snap.pool).toBe('unknown');
    expect(snap.state).toBeNull();
    expect(snap.add.issues[0]?.code).toBe('poolUnknown');
    s.f.emitHead(10);
    await flush();
    snap = s.ctl.getSnapshot();
    expect(snap.pool).toBe('ok');
    expect(snap.state).toEqual({ reservePdex: R_PDEX, reserveUsdt: R_USDT, lpSupply: LP_SUPPLY });
    expect(snap.held).toBeNull(); // no account asked for
    expect(snap.add.issues[0]?.code).toBe('empty');
    s.ctl.setAccount({ address: ALICE, signer: {} });
    await flush();
    snap = s.ctl.getSnapshot();
    expect(snap.held).toBe(0n);
    expect(snap.position).toMatchObject({ shares: 0n, shareBps: 0 });
  });
  test('a new head makes the read one block old (Updating) until it is read again', async () => {
    s = await readyAdd();
    const release = s.f.holdPool();
    s.f.emitHead(11);
    expect(s.ctl.getSnapshot().fresh).toBe(false);
    expect(s.ctl.getSnapshot().add.issues[0]?.code).toBe('updating');
    release();
    await flush();
    expect(s.ctl.getSnapshot().fresh).toBe(true);
  });
  test('an older head is ignored; an empty pool and a missing pool are named', async () => {
    s = setup({ lpSupply: 0n });
    s.f.emitHead(10);
    await flush();
    s.f.emitHead(9);
    expect(s.ctl.getSnapshot().head?.number).toBe(10);
    expect(s.ctl.getSnapshot().pool).toBe('empty');
    expect(s.ctl.getSnapshot().add.issues[0]?.code).toBe('emptyPool');
    s.f.setLpSupply(null);
    s.f.emitHead(11);
    await flush();
    expect(s.ctl.getSnapshot().pool).toBe('none');
  });
  test('typing costs no network read: the other side is computed from the read', async () => {
    s = await connected();
    const reads = s.f.counts.poolState;
    s.ctl.setAddText('USDT', '1');
    s.ctl.setAddText('USDT', '10');
    await flush();
    expect(s.f.counts.poolState).toBe(reads);
    const plan = s.ctl.getSnapshot().add.plan as AddPlan;
    expect([plan.pdexDesired, plan.usdtDesired, plan.expectedShares]).toEqual([55_804_710_573_197n, 10_000_000n, 23_622_779_938n]);
    s.ctl.setAddText('PDEX', '55.804710573197'); // editing the other field makes it the typed one
    expect((s.ctl.getSnapshot().add.plan as AddPlan).usdtDesired).toBe(9_999_999n);
  });
});

describe('deposit: review and approve', () => {
  test('fee from paymentInfo for the deposit; review shows the exact call and the share after', async () => {
    s = await readyAdd();
    const snap = s.ctl.getSnapshot();
    expect(snap.fee).toBe(FEE);
    expect(snap.add.issues).toEqual([]);
    s.ctl.openReview();
    const r = s.ctl.getSnapshot().review;
    expect(r?.plan.kind).toBe('add');
    expect(r?.call.method).toBe('addLiquidity');
    expect(r?.call.callHex.startsWith('0x2e01')).toBe(true);
    expect(r?.shareAfterBps).toBe(244);
    expect(r?.protectionBps).toBe(50);
    expect(r?.singleSource).toBe(true); // testnet: one connection
    expect(s.ctl.getSnapshot().confirmEnabled).toBe(true);
  });
  test('confirm reads again, replays the reviewed call, sends it byte for byte, and records it', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    const reviewed = s.ctl.getSnapshot().review!;
    const before = s.f.counts.poolState;
    await s.ctl.confirm();
    expect(s.f.counts.poolState).toBe(before + 1); // a fresh read at the head
    expect(s.f.sent).toHaveLength(1);
    expect(s.f.sent[0]!.callHex).toBe(reviewed.call.callHex);
    expect((s.f.sent[0]!.plan as AddPlan).mintTo).toBe(ALICE);
    const tx = s.ctl.getSnapshot().tx!;
    expect(tx.state.name).toBe('signing');
    const rec = s.activity.getSnapshot()[0]!;
    expect(rec.kind).toBe('poolAdd');
    expect(rec.legs[0].kind).toBe('poolAdd');
    expect(rec.pair).toBeUndefined();
    expect(rec.amounts).toMatchObject({ pdex: '55804710573197', usdt: '9999999', pdexMin: '55525687020332', usdtMin: '9950000', shares: '23622779938', fee: String(FEE) });
  });
  test('the result is the event’s amounts; the share is read in the including block; Activity gets the actuals', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    await s.ctl.confirm();
    const h = s.f.sent[0]!.h;
    s.f.setHeld(23_622_779_938n);
    h.onSentBlock?.(10);
    h.onTxHash?.(TX_HASH);
    h.emit({ type: 'pool', status: 'Ready' });
    h.onIncluded?.({ blockHash: BLOCK, finalized: false, events: [
      ev('assetConversion', 'LiquidityAdded', ['w', 'm', POOL_ID, c(55_804_710_573_197n), c(9_999_999n), c(256008), c(23_622_779_938n)]),
      ev('transactionPayment', 'TransactionFeePaid', ['w', c(19_000_000_000n), c(0n)]),
    ] });
    h.emit({ type: 'inBlock', blockHash: BLOCK, outcome: { ok: true } });
    await flush();
    const tx = s.ctl.getSnapshot().tx!;
    expect(tx.result).toEqual({ kind: 'amounts', pdex: 55_804_710_573_197n, usdt: 9_999_999n, shares: 23_622_779_938n });
    expect(tx.feePaid).toBe(19_000_000_000n);
    expect(tx.after).toMatchObject({ shares: 23_622_779_938n, shareBps: 250 }); // of the old supply in this fake (the read is what it is)
    expect(s.ctl.getSnapshot().position?.shares).toBe(23_622_779_938n); // the screen was read again too
    const rec = s.activity.getSnapshot()[0]!;
    expect(rec.amounts).toMatchObject({ pdexActual: '55804710573197', usdtActual: '9999999', sharesActual: '23622779938', feePaid: '19000000000' });
    expect(rec.supportCode).toBe(TX_HASH.slice(0, 10));
    expect(rec.state).toBe('inBlock');
    h.emit({ type: 'finalized', blockHash: BLOCK, outcome: { ok: true } });
    expect(s.ctl.getSnapshot().tx?.state.name).toBe('finalized');
    s.ctl.resetTx();
    expect(s.ctl.getSnapshot().tx).toBeNull();
    expect(s.ctl.getSnapshot().form.text).toBe('');
  });
  test('an event for another pool is not shown as this result', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    await s.ctl.confirm();
    const h = s.f.sent[0]!.h;
    h.onIncluded?.({ blockHash: BLOCK, finalized: false, events: [ev('assetConversion', 'LiquidityAdded', ['w', 'm', ['Native', { WithId: '6' }], c(1n), c(1n), c(256009), c(1n)])] });
    h.emit({ type: 'inBlock', blockHash: BLOCK, outcome: { ok: true } });
    expect(s.ctl.getSnapshot().tx?.result).toEqual({ kind: 'unreadable' });
  });
  test('a pallet refusal is a failure with its copy (price protection), nothing more', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    await s.ctl.confirm();
    const h = s.f.sent[0]!.h;
    const outcome = { ok: false, failure: { code: 'assetConversion.AssetTwoDepositDidNotMeetMinimum' } } as const;
    h.emit({ type: 'inBlock', blockHash: BLOCK, outcome });
    expect(s.activity.getSnapshot()[0]!.state).toBe('unconfirmed');
    h.emit({ type: 'finalized', blockHash: BLOCK, outcome });
    const rec = s.activity.getSnapshot()[0]!;
    expect(rec.state).toBe('failed');
    expect(rec.legs[0].error).toEqual({ code: 'assetConversion.AssetTwoDepositDidNotMeetMinimum', copyKey: 'err.addPriceMoved.main' });
  });
  test('the wallet says no: rejected, then back to the form', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    await s.ctl.confirm();
    s.f.sent[0]!.h.emit({ type: 'walletRejected' });
    expect(s.ctl.getSnapshot().tx?.state.name).toBe('rejected');
    s.ctl.resetTx();
    expect(s.ctl.getSnapshot().tx).toBeNull();
  });
  test('while in flight, the form cannot be reset', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    await s.ctl.confirm();
    s.ctl.resetTx();
    expect(s.ctl.getSnapshot().tx).not.toBeNull();
  });
});

describe('before the wallet opens', () => {
  test('a tiny move keeps the reviewed call; a move past 0.1% re-opens the review; past protection says it would fail', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    s.f.setReserves([R_PDEX, R_USDT + R_USDT / 100_000n]);
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(1);

    const t = await readyAdd();
    t.ctl.openReview();
    t.f.setReserves([R_PDEX, R_USDT + R_USDT / 400n]);
    await t.ctl.confirm();
    expect(t.f.sent).toHaveLength(0);
    expect(t.ctl.getSnapshot().review?.notice).toBe('changed');
    expect((t.ctl.getSnapshot().review?.plan as AddPlan).pdexDesired).not.toBe(55_804_710_573_197n); // the new figures
    await t.ctl.confirm(); // reviewed again: now it goes
    expect(t.f.sent).toHaveLength(1);
    t.ctl.stop();
  });
  test('the reviewed call that the fresh pool would refuse: review again with the new amounts', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    s.f.setReserves([R_PDEX, R_USDT - R_USDT / 100n]); // 1%: past the 0.5% protection, under the 2% deviation line
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0);
    expect(s.ctl.getSnapshot().review?.notice).toBe('wouldFail');
  });
  test('the status file is asked again for a deposit: closed, nothing sent', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    s.setStatus(false);
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0);
    expect(s.ctl.getSnapshot().review).toBeNull();
    expect(s.ctl.getSnapshot().add.issues[0]?.code).toBe('status');
  });
  test('balances that no longer cover the reviewed call close the review', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    s.f.setBalances({ native: { free: 1000n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 5_000_000n, status: 'Liquid' } });
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0);
    expect(s.ctl.getSnapshot().review).toBeNull();
  });
  test('a read that fails: nothing is sent on a guess, and the review stays open saying the figures could not be checked', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    s.f.session.poolState = async () => { throw new Error('down'); };
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0);
    expect(s.ctl.getSnapshot().review).toMatchObject({ notice: 'notConfirmed', checking: false });
  });
  test('cancelled while checking: nothing sent', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    const release = s.f.holdPool();
    const p = s.ctl.confirm();
    s.ctl.cancelReview();
    release();
    await p;
    expect(s.f.sent).toHaveLength(0);
  });
  test('a price move against the confirmed state shows the deviation; a new one at confirm re-opens the review', async () => {
    s = await connected({ crossCheck: { reference: { number: 9, reserves: [R_PDEX, (R_USDT * 97n) / 100n] } } });
    s.ctl.setAddText('USDT', '10');
    await flush();
    s.ctl.openReview();
    expect(s.ctl.getSnapshot().review?.deviationBps).toBe(310); // 1 / 0.97 - 1, rounded up
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(1); // shown once: it may go

    const t = await readyAdd();
    t.ctl.openReview();
    t.f.setCrossCheck({ reference: { number: 9, reserves: [R_PDEX, (R_USDT * 97n) / 100n] } });
    t.clock.t += 10_000;
    await t.ctl.confirm();
    expect(t.f.sent).toHaveLength(0);
    expect(t.ctl.getSnapshot().review?.notice).toBe('changed');
    t.ctl.stop();
  });
  test('the call changed under the review (runtime): nothing sent, said so', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    s.f.failSend(new CallChangedError());
    await s.ctl.confirm();
    expect(s.ctl.getSnapshot().tx).toBeNull();
    expect(s.ctl.getSnapshot().notice).toBe('swap.callChanged');
  });
  test('a send that throws otherwise is a failed attempt with a support code', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    s.f.failSend(new Error('boom'));
    await s.ctl.confirm();
    expect(s.ctl.getSnapshot().tx?.state.name).toBe('failed');
    expect(s.activity.getSnapshot()[0]?.legs[0].error?.code).toBe('pool.Other');
  });
  test('a new signer object from the same extension keeps an open review; another extension for the same address closes it', async () => {
    s = await readyAdd();
    s.ctl.setAccount({ address: ALICE, source: 'talisman', signer: { tag: 'first enable' } }); await flush(); s.ctl.dismissNotice();
    s.ctl.openReview();
    s.ctl.setAccount({ address: ALICE, source: 'talisman', signer: { tag: 'second enable' } });
    expect(s.ctl.getSnapshot().review).not.toBeNull();
    s.ctl.setAccount({ address: ALICE, source: 'subwallet-js', signer: { tag: 'another extension' } });
    expect(s.ctl.getSnapshot().review).toBeNull();
    expect(s.ctl.getSnapshot().notice).toBe('swap.accountChanged');
    await flush();
  });
  test('an account change or a runtime upgrade closes an open review', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    s.ctl.setAccount({ address: BOB, signer: {} });
    expect(s.ctl.getSnapshot().review).toBeNull();
    expect(s.ctl.getSnapshot().notice).toBe('swap.accountChanged');
    await flush();
    s.ctl.dismissNotice();
    s.ctl.openReview();
    expect(s.ctl.getSnapshot().review).not.toBeNull();
    s.f.upgrade();
    expect(s.ctl.getSnapshot().review).toBeNull();
    expect(s.ctl.getSnapshot().notice).toBe('conn.upgraded');
  });
  test('openReview does nothing while there is an issue; confirm does nothing without a review', async () => {
    s = await connected();
    s.ctl.openReview();
    expect(s.ctl.getSnapshot().review).toBeNull();
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0);
  });
});

describe('withdrawal', () => {
  test('25/50/75/100% or exact shares; expected and least out; the status file is never asked', async () => {
    s = await connected({ held: LP_SUPPLY / 100n, status: false });
    expect(s.ctl.getSnapshot().add.issues[0]?.code).toBe('status'); // deposits are paused
    s.ctl.setTab('remove');
    expect(s.ctl.getSnapshot().remove.issues[0]?.code).toBe('empty');
    s.ctl.setPercent(25);
    await flush();
    expect(s.ctl.getSnapshot().remove.shares).toBe(LP_SUPPLY / 400n);
    s.ctl.setPercent(100);
    await flush();
    const plan = s.ctl.getSnapshot().remove.plan as RemovePlan;
    expect([plan.shares, plan.expectedPdex, plan.expectedUsdt, plan.pdexMin, plan.usdtMin]).toEqual([9_428_090_415n, 22_272_222_220_285n, 3_991_100n, 22_160_861_109_184n, 3_971_145n]);
    expect(s.ctl.getSnapshot().remove.issues).toEqual([]);
    s.ctl.setSharesText('2363');
    expect(s.ctl.getSnapshot().form.percent).toBeNull();
    expect(s.ctl.getSnapshot().remove.plan?.expectedUsdt).toBe(1n);
    s.ctl.setPercent(100);
    expect(s.ctl.getSnapshot().form.sharesText).toBe('');
    s.ctl.openReview();
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(1);
    expect((s.f.sent[0]!.plan as RemovePlan).withdrawTo).toBe(ALICE);
    const h = s.f.sent[0]!.h;
    h.onIncluded?.({ blockHash: BLOCK, finalized: false, events: [ev('assetConversion', 'LiquidityRemoved', ['w', 't', POOL_ID, c(22_272_222_220_285n), c(3_991_100n), c(256008), c(9_428_090_415n), c(0)])] });
    h.emit({ type: 'inBlock', blockHash: BLOCK, outcome: { ok: true } });
    expect(s.ctl.getSnapshot().tx?.result).toEqual({ kind: 'amounts', pdex: 22_272_222_220_285n, usdt: 3_991_100n, shares: 9_428_090_415n });
    const rec = s.activity.getSnapshot()[0]!;
    expect(rec.kind).toBe('poolRemove');
    expect(rec.amounts).toMatchObject({ shares: '9428090415', pdexActual: '22272222220285' });
  });
  test('the pool is never emptied: the sole holder is stopped before the wallet, with the most that can leave', async () => {
    s = await connected({ held: LP_SUPPLY - 100n });
    s.ctl.setTab('remove');
    s.ctl.setPercent(100);
    expect(s.ctl.getSnapshot().remove.issues[0]).toMatchObject({ code: 'reserveLeft', vars: { max: { text: '942,385,729,964' } } });
    expect(s.ctl.getSnapshot().remove.maxShares).toBe(942_385_729_964n);
    s.ctl.openReview();
    expect(s.ctl.getSnapshot().review).toBeNull();
  });
  test('no shares: said; more than held: said', async () => {
    s = await connected();
    s.ctl.setTab('remove');
    expect(s.ctl.getSnapshot().remove.issues[0]?.code).toBe('noShares');
    s.f.setHeld(10_000n);
    s.f.emitHead(11);
    await flush();
    s.ctl.setSharesText('10001');
    expect(s.ctl.getSnapshot().remove.issues[0]?.code).toBe('moreThanHeld');
  });
  test('holding shrank before the wallet: closed, nothing sent', async () => {
    s = await connected({ held: LP_SUPPLY / 100n });
    s.ctl.setTab('remove');
    s.ctl.setPercent(100);
    await flush();
    s.ctl.openReview();
    s.f.setHeld(LP_SUPPLY / 200n);
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0);
    // Not a silent close: the review re-opens on what is held now, and says the old one would not go through.
    expect(s.ctl.getSnapshot().review).toMatchObject({ notice: 'wouldFail', plan: { shares: LP_SUPPLY / 200n } });
  });
});

describe('settled by hash when the events could not be read', () => {
  test('included with no events: checked on the network; the pool event gives the result', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    await s.ctl.confirm();
    let calls = 0;
    s.f.session.verify = async () => {
      calls++;
      return { found: true, blockHash: BLOCK, blockNumber: 12, finalized: true, outcome: { ok: true }, swap: null,
        liquidity: { kind: 'added', amount1: 5n, amount2: 6n, shares: 700n, pool: ['Native', { WithId: '777001' }], lpToken: '256008' }, feePaid: 7n };
    };
    const h = s.f.sent[0]!.h;
    h.onSentBlock?.(10);
    h.onTxHash?.(TX_HASH);
    h.emit({ type: 'inBlock', blockHash: BLOCK, outcome: { ok: null, reason: 'noEvents' } });
    await flush();
    expect(calls).toBe(1);
    const tx = s.ctl.getSnapshot().tx!;
    expect(tx.state.name).toBe('finalized');
    expect(tx.result).toEqual({ kind: 'amounts', pdex: 5n, usdt: 6n, shares: 700n });
    expect(s.activity.getSnapshot()[0]?.amounts.feePaid).toBe('7');
  });
  test('not found yet: stays checking', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    await s.ctl.confirm();
    const h = s.f.sent[0]!.h;
    h.onSentBlock?.(10);
    h.onTxHash?.(TX_HASH);
    h.emit({ type: 'inBlock', blockHash: BLOCK, outcome: { ok: null, reason: 'noEvents' } });
    await flush();
    expect(s.ctl.getSnapshot().tx?.state).toMatchObject({ name: 'unconfirmed', note: 'outcomeUnknown' });
  });
  test('send outcome unknown after a transport failure: checked on the network by hash', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    await s.ctl.confirm();
    let calls = 0;
    s.f.session.verify = async () => { calls++; return null as never; };
    const h = s.f.sent[0]!.h;
    h.onSentBlock?.(10);
    h.onTxHash?.(TX_HASH);
    h.emit({ type: 'sendUnknown' });
    await flush();
    expect(calls).toBe(1);
    expect(s.ctl.getSnapshot().tx?.state).toMatchObject({ name: 'unconfirmed', note: 'sendUnknown' });
  });
});

describe('settings, Max and the rest', () => {
  test('price protection presets and custom; a bad custom value blocks', async () => {
    s = await readyAdd();
    s.ctl.setPreset(100);
    expect((s.ctl.getSnapshot().add.plan as AddPlan).usdtMin).toBe(9_900_000n); // ceil(9,999,999 x 0.99)
    s.ctl.setCustom('9');
    expect(s.ctl.getSnapshot().add.issues[0]?.code).toBe('protection');
    s.ctl.setCustom('0');
    expect((s.ctl.getSnapshot().add.plan as AddPlan).usdtMin).toBe(9_999_999n);
  });
  test('Max fills the largest amount both balances cover; nothing while unknown', async () => {
    s = setup();
    s.ctl.useMax('USDT');
    expect(s.ctl.getSnapshot().form.text).toBe('');
    s.ctl.stop();
    s = await readyAdd();
    s.ctl.useMax('USDT');
    expect(s.ctl.getSnapshot().form).toMatchObject({ side: 'USDT', text: '49.999999' });
    expect(s.ctl.getSnapshot().add.issues).toEqual([]);
    s.ctl.useMax('PDEX');
    expect(s.ctl.getSnapshot().form.side).toBe('PDEX');
    expect(s.ctl.getSnapshot().add.issues).toEqual([]);
  });
  test('the fee estimate follows the tab; a failed estimate blocks with its copy', async () => {
    s = await connected({ held: LP_SUPPLY / 100n });
    s.ctl.setTab('remove');
    s.ctl.setTab('remove');
    s.ctl.setPercent(50);
    await flush();
    expect(s.ctl.getSnapshot().fee).toBe(FEE);
    s.f.session.estimateFee = async () => { throw new Error('x'); };
    s.ctl.setTab('add');
    s.ctl.setAddText('USDT', '10');
    await flush();
    expect(s.ctl.getSnapshot().fee).toBe('failed');
    expect(s.ctl.getSnapshot().add.issues[0]?.code).toBe('feeFailed');
  });
  test('retryFee asks for the estimate again after a failure, and a good fee is not asked for twice', async () => {
    s = await connected();
    const spy = vi.spyOn(s.f.session, 'estimateFee').mockRejectedValue(new Error('offline'));
    s.ctl.setAddText('USDT', '10'); await flush();
    expect(s.ctl.getSnapshot().fee).toBe('failed'); expect(spy).toHaveBeenCalledTimes(1);
    spy.mockResolvedValue(FEE); s.ctl.retryFee(); await flush();
    expect(spy).toHaveBeenCalledTimes(2); expect(s.ctl.getSnapshot().fee).toBe(FEE);
    s.ctl.retryFee(); await flush(); expect(spy).toHaveBeenCalledTimes(2);
  });
  test('a self-check problem blocks both tabs as a settings problem', async () => {
    s = await connected({ selfCheck: ['pool share token on chain 1, configured 256008'] });
    expect(s.ctl.getSnapshot().add.issues[0]?.code).toBe('config');
    s.ctl.setTab('remove');
    expect(s.ctl.getSnapshot().remove.issues[0]?.code).toBe('config');
  });
  test('a runtime upgrade that changes a constant the maths assumes blocks both tabs; a later fix unblocks (self-check reruns on runtime change)', async () => {
    s = await connected({ held: LP_SUPPLY / 100n });
    s.ctl.setAddText('USDT', '10');
    await flush();
    expect(s.ctl.getSnapshot().add.issues).toEqual([]);
    s.f.setSelfCheck(['pool withdrawal fee on chain is 5000 per million, the app assumes 0']);
    s.f.upgrade(394);
    await flush();
    expect(s.ctl.getSnapshot().selfCheckProblems).toEqual(['pool withdrawal fee on chain is 5000 per million, the app assumes 0']);
    expect(s.ctl.getSnapshot().add.issues[0]?.code).toBe('config');
    s.ctl.setTab('remove');
    s.ctl.setPercent(50);
    expect(s.ctl.getSnapshot().remove.issues[0]?.code).toBe('config');
    s.f.setSelfCheck([]);
    s.f.upgrade(395);
    await flush();
    expect(s.ctl.getSnapshot().remove.issues[0]?.code).not.toBe('config');
  });
  test('first deposit by a wallet at the consumer limit is stopped before the wallet opens; a holder of shares is not', async () => {
    const atLimit = { native: { free: 1000n * P, reserved: 0n, frozen: 0n, consumers: 16 }, usdt: { balance: 50_000_000n, status: 'Liquid' as const } };
    s = await readyAdd({ held: 0n, balances: atLimit });
    expect(s.ctl.getSnapshot().add.issues[0]).toMatchObject({ code: 'consumerLimit', copyKey: 'pool.consumerLimit' });
    s.ctl.openReview();
    expect(s.ctl.getSnapshot().review).toBeNull();
    s.ctl.stop();
    // The count is read again at confirm: a review opened one block earlier is closed, nothing is sent.
    s = await readyAdd({ held: 0n });
    s.ctl.openReview();
    expect(s.ctl.getSnapshot().review).not.toBeNull();
    s.f.setBalances(atLimit);
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0);
    expect(s.ctl.getSnapshot().review).toBeNull();
    s.ctl.stop();
    s = await readyAdd({ held: 5n, balances: atLimit });
    expect(s.ctl.getSnapshot().add.issues).toEqual([]);
    s.ctl.stop();
    s = await readyAdd({ held: 0n, balances: atLimit, maxConsumers: 32 });
    expect(s.ctl.getSnapshot().add.issues).toEqual([]);
  });
  test('no share token configured (mainnet today): the pool is unavailable, not zero', async () => {
    s = await connected({ net: { ...TESTNET, pool: { lpTokenId: null, account: null } } });
    expect(s.ctl.getSnapshot().add.issues[0]?.code).toBe('capability');
  });
  test('connection state is followed; stop ends the head stream', async () => {
    s = setup();
    s.f.setState('reconnecting');
    expect(s.ctl.getSnapshot().add.issues[0]?.code).toBe('offline');
    s.ctl.stop();
    expect(s.f.headCount()).toBe(0);
  });
  test('a storage that cannot save says so, and the deposit still goes', async () => {
    const broken = { getItem: () => null, setItem: () => { throw new Error('full'); }, removeItem: () => {}, m: new Map() };
    s = await readyAdd({ storage: broken });
    s.ctl.openReview();
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(1);
    expect(s.ctl.getSnapshot().notice).toBe('activity.notSaved');
  });
});

describe('reads only while the Pool page is on screen', () => {
  test('hidden: heads are followed but nothing is read; shown: read at once and on each head; hidden again: no reads', async () => {
    const f = fakeSession();
    const t2 = manualTimers();
    const ctl = new PoolController({
      session: f.session, net: TESTNET, configOk: true, approvalsAllowed: true, statusAllowsAdd: () => true, activity: new ActivityStore(memoryStorage(), 'polkadex-testnet'),
      setTimeout: t2.setTimeout, clearTimeout: t2.clearTimeout, now: () => 1, randomId: () => 'aaaaaaaa', appCommit: 'x', hash, startActive: false,
    });
    ctl.start();
    f.emitHead(10);
    await flush();
    expect(f.counts.poolState).toBe(0);
    expect(ctl.getSnapshot().head?.number).toBe(10);
    ctl.setActive(true);
    ctl.setActive(true);
    await flush();
    expect(f.counts.poolState).toBe(1);
    expect(ctl.getSnapshot().pool).toBe('ok');
    f.emitHead(11);
    await flush();
    expect(f.counts.poolState).toBe(2);
    ctl.setActive(false);
    f.emitHead(12);
    await flush();
    expect(f.counts.poolState).toBe(2);
    ctl.stop();
  });
});

describe('reads that cross', () => {
  test('a head that arrives while confirming is read too; the review is not dropped', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    const release = s.f.holdPool();
    const p = s.ctl.confirm();
    s.f.emitHead(11); // a newer head while the confirm read is held
    release();
    await p;
    await flush();
    expect(s.f.sent).toHaveLength(1);
  });
  test('an older read landing after a newer one does not replace it', async () => {
    s = await connected();
    const original = s.f.session.poolState;
    let release!: () => void;
    vi.spyOn(s.f.session, 'poolState').mockImplementationOnce(async (...args) => {
      const result = await original(...args); await new Promise<void>((r) => { release = r; }); return result;
    });
    s.f.emitHead(11);
    await flush(); s.f.setHeld(100n);
    s.f.emitHead(12);
    await flush(); expect(s.ctl.getSnapshot().held).toBe(100n);
    release();
    await flush();
    expect(s.ctl.getSnapshot().fresh).toBe(true);
    expect(s.ctl.getSnapshot().held).toBe(100n);
    expect(s.ctl.getSnapshot().head?.number).toBe(12);
  });
  test('the account changed while a read was out: that read is dropped', async () => {
    s = await connected();
    const release = s.f.holdPool();
    s.f.emitHead(11);
    s.ctl.setAccount({ address: BOB, signer: {} });
    release();
    await flush();
    expect(s.ctl.getSnapshot().account).toBe(BOB);
    expect(s.ctl.getSnapshot().held).toBe(0n);
  });
});

describe('a new head during confirm: the review never vanishes silently', () => {
  /** Every pool read lets a new head land before it answers (at most `cap` heads), as on a slow runner with fast blocks. */
  function headOnEveryRead(t: NonNullable<typeof s>, cap = 20) {
    const original = t.f.session.poolState;
    let emitted = 0;
    return vi.spyOn(t.f.session, 'poolState').mockImplementation(async (at, address) => {
      const r = await original(at, address);
      if (emitted++ < cap) t.f.emitHead();
      return r;
    });
  }
  test('heads land during every confirm read: the reviewed deposit is still signed once, read at the head of the press', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    const reviewed = s.ctl.getSnapshot().review!.call.callHex;
    const spy = headOnEveryRead(s);
    await s.ctl.confirm();
    await flush();
    expect(s.f.sent).toHaveLength(1);
    expect(s.f.sent[0]!.callHex).toBe(reviewed);
    expect(spy.mock.calls[0]![0].number).toBe(10); // one consistent block: the head current when Confirm was pressed
    expect(s.ctl.getSnapshot().head!.number).toBeGreaterThan(12);
  });
  test('the same for a withdrawal', async () => {
    s = await connected({ held: LP_SUPPLY / 100n });
    s.ctl.setTab('remove'); s.ctl.setPercent(50); await flush();
    s.ctl.openReview();
    headOnEveryRead(s);
    await s.ctl.confirm();
    await flush();
    expect(s.f.sent).toHaveLength(1);
    expect((s.f.sent[0]!.plan as RemovePlan).shares).toBe(LP_SUPPLY / 200n);
  });
  test('balances that cannot be read: the review stays open with the message, nothing is signed', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    vi.spyOn(s.f.session, 'balances').mockRejectedValueOnce(new Error('offline'));
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0);
    expect(s.ctl.getSnapshot().review).toMatchObject({ notice: 'notConfirmedBalances', checking: false });
    expect(s.ctl.getSnapshot().confirmEnabled).toBe(true);
  });
  test('pool and balances both unreadable: the notice says the connection is the problem', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    s.f.session.poolState = async () => { throw new Error('down'); };
    vi.spyOn(s.f.session, 'balances').mockRejectedValue(new Error('offline'));
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0);
    expect(s.ctl.getSnapshot().review).toMatchObject({ notice: 'notConfirmedConnection', checking: false });
  });
  test('two missed heads at 12 s blocks (45 s) are not a stall: Confirm goes on (audit MON-20)', async () => {
    s = await readyAdd(); s.ctl.openReview(); s.clock.t += 45_000;
    await s.ctl.confirm(); expect(s.ctl.getSnapshot().review?.notice ?? null).toBeNull();
  });
  test('no new head for exactly the stall limit is still a live stream: Confirm goes on', async () => {
    s = await readyAdd(); s.ctl.openReview(); s.clock.t += HEAD_STALL_MS;
    await s.ctl.confirm(); expect(s.ctl.getSnapshot().review?.notice ?? null).toBeNull();
  });
  test('no new head for longer than the stall limit: Confirm says the connection looks stalled, reads nothing, signs nothing; a new head lets it go on', async () => {
    s = await readyAdd(); s.ctl.openReview();
    const state = vi.spyOn(s.f.session, 'poolState'); state.mockClear();
    s.clock.t += HEAD_STALL_MS + 1;
    await s.ctl.confirm();
    expect(state).not.toHaveBeenCalled(); expect(s.f.sent).toHaveLength(0);
    expect(s.ctl.getSnapshot().review).toMatchObject({ notice: 'notConfirmedStalled', checking: false });
    s.f.emitHead(11); await flush(); expect(s.ctl.getSnapshot().review?.notice).toBe('notConfirmedStalled');
    await s.ctl.confirm(); expect(state).toHaveBeenCalled(); expect(s.ctl.getSnapshot().review?.notice ?? null).toBeNull();
  });
  test('a wall-clock jump forward is not a stall: the stall check reads the monotonic clock', async () => {
    const m = { t: 5_000 };
    s = await readyAdd({ mono: () => m.t }); s.ctl.openReview();
    s.clock.t += 3_600_000; m.t += 6_000;
    await s.ctl.confirm(); expect(s.ctl.getSnapshot().review?.notice ?? null).toBeNull();
  });
  test('a silent head stream is a stall even when the wall clock stands still', async () => {
    const m = { t: 5_000 };
    s = await readyAdd({ mono: () => m.t }); s.ctl.openReview();
    m.t += HEAD_STALL_MS + 1;
    await s.ctl.confirm(); expect(s.ctl.getSnapshot().review).toMatchObject({ notice: 'notConfirmedStalled', checking: false });
  });
  test('Confirm again after the message reads afresh: a moved pool re-opens the review with new limits (nothing signed), the next Confirm signs once with them', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    const first = s.ctl.getSnapshot().review!.call.callHex;
    vi.spyOn(s.f.session, 'poolState').mockRejectedValueOnce(new Error('offline'));
    await s.ctl.confirm();
    expect(s.ctl.getSnapshot().review?.notice).toBe('notConfirmed');
    s.f.setReserves([R_PDEX, R_USDT - R_USDT / 100n]); // past the protection, under the deviation line
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0); // never signed straight after a re-read that changed the figures
    const again = s.ctl.getSnapshot().review!;
    expect(again.notice).toBe('wouldFail');
    expect(again.call.callHex).not.toBe(first);
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(1);
    expect(s.f.sent[0]!.callHex).toBe(again.call.callHex);
  });
  test('Confirm again after the message, nothing moved: signs once with the reviewed call', async () => {
    s = await readyAdd();
    s.ctl.openReview();
    const reviewed = s.ctl.getSnapshot().review!.call.callHex;
    vi.spyOn(s.f.session, 'poolState').mockRejectedValueOnce(new Error('offline'));
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0);
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(1);
    expect(s.f.sent[0]!.callHex).toBe(reviewed);
    expect(s.ctl.getSnapshot().review).toBeNull();
  });
});

describe('missing pool state refuses the action instead of trusting an assertion', () => {
  test('a review with no fee or no pool read on record is refused with a clear notice', async () => {
    for (const field of ['fee', 'read'] as const) {
      s = await readyAdd(); (s.ctl as any)[field] = null;
      s.ctl.openReview();
      expect(s.ctl.getSnapshot().review).toBeNull(); expect(s.ctl.getSnapshot().notice).toBe('action.refused');
      s.ctl.stop();
    }
  });
  test('confirming without a current head refuses before any wallet request', async () => {
    s = await readyAdd(); s.ctl.openReview(); expect(s.ctl.getSnapshot().confirmEnabled).toBe(true);
    (s.ctl as any).head = null;
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0); expect(s.ctl.getSnapshot().review).toBeNull(); expect(s.ctl.getSnapshot().notice).toBe('action.refused');
  });
  test('a reviewed change with no network fee on record is refused and leaves no Activity record', async () => {
    s = await readyAdd(); s.ctl.openReview();
    (s.ctl as any).review = { ...(s.ctl as any).review, fee: null };
    await s.ctl.confirm();
    expect(s.f.sent).toHaveLength(0); expect(s.ctl.getSnapshot().tx).toBeNull(); expect(s.activity.getSnapshot()).toHaveLength(0);
    expect(s.ctl.getSnapshot().notice).toBe('action.refused');
  });
  test('tracking without a head skips the follow-up reads instead of throwing', async () => {
    s = await readyAdd(); s.ctl.openReview(); await s.ctl.confirm();
    const h = s.f.sent[0]!.h, reads = s.f.counts.poolState;
    (s.ctl as any).head = null;
    expect(() => h.emit({ type: 'inBlock', blockHash: BLOCK, outcome: { ok: true } })).not.toThrow();
    await flush();
    expect(s.ctl.getSnapshot().tx?.state.name).toBe('inBlock'); expect(s.f.counts.poolState).toBe(reads);
  });
});


test('unsupported signing blocks both deposits and withdrawals before review', async () => {
  s = await readyAdd({ held: LP_SUPPLY / 10n });
  s.ctl.openReview(); expect(s.ctl.getSnapshot().review).not.toBeNull();
  const caps = s.f.session.capabilities();
  s.f.session.capabilities = () => ({ ...caps, signing: { ok: false, reason: 'runtime.approvalsUnavailable' } });
  s.f.upgrade(); await flush();
  expect(s.ctl.getSnapshot().add.issues[0]?.copyKey).toBe('runtime.approvalsUnavailable');
  expect(s.ctl.getSnapshot().remove.issues[0]?.copyKey).toBe('runtime.approvalsUnavailable');
  s.ctl.openReview(); await s.ctl.confirm();
  expect(s.ctl.getSnapshot().review).toBeNull(); expect(s.f.sent).toHaveLength(0);
  s.f.session.capabilities = () => caps; s.f.upgrade(395); s.f.emitHead(11); await flush();
  s.ctl.openReview(); expect(s.ctl.getSnapshot().review).not.toBeNull();
});

// #123: the explorer needs the block number with the hash, and the pair must always describe one block.
test('the record keeps the number of the block that holds the transaction, never one from an earlier block', async () => {
  s = await readyAdd(); s.ctl.openReview(); await s.ctl.confirm();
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
  s = await readyAdd(); s.ctl.openReview(); await s.ctl.confirm();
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
