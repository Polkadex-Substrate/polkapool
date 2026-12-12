import { needsRecheck, type ActivityRecord } from '../../core/activity/activity.ts';
import { txStep } from '../../core/lifecycle/txMachine.ts';
import { mapFailureCode } from '../../core/errors/polkadexErrors.ts';
import { poolResult } from '../../core/pool/plan.ts';
import { swapResult } from '../../core/swap/review.ts';
import type { SwapWant } from '../../chain/events.ts';
import type { VerifyResult } from '../../chain/verifyTx.ts';
import { decodeAnySs58, sameAccount } from '../../core/encoding/ss58.ts';
import type { AppServicesValue } from '../../ui/AppServices.tsx';

export type ActivityCheckResult = 'found' | 'notFound' | 'expired' | 'error' | 'stale' | 'unchanged';
type CheckServices = Pick<AppServicesValue, 'session' | 'activity' | 'net' | 'factories' | 'hash'>;
type Check = { record: ActivityRecord; session: CheckServices['session']; token: object; promise: Promise<ActivityCheckResult> };
const pending = new WeakMap<CheckServices['activity'], Map<string, Check>>();

/** The reads in flight for one Activity store, by record id. */
function checksOf(activity: CheckServices['activity']): Map<string, Check> {
  let checks = pending.get(activity);
  if (!checks) { checks = new Map(); pending.set(activity, checks); }
  return checks;
}

/**
 * Automatic and manual reads of the same stored record share a request. A newer record always wins.
 * The page's later reads pass `from`, the block their walk starts at, and `answer`, which gets the
 * network's answer while the record is still the stored one (DECISIONS 276).
 */
export function recheckActivity(svc: CheckServices, r: ActivityRecord, from?: number, answer?: (v: VerifyResult) => void): Promise<ActivityCheckResult> {
  const { activity, session } = svc, leg = r.legs[0];
  if (!session || !leg.txHash || leg.sentBlock === undefined) return Promise.resolve('error');
  if (activity.getSnapshot().find((v) => v.id === r.id) !== r) return Promise.resolve('stale');
  const checks = checksOf(activity);
  const previous = checks.get(r.id);
  if (previous?.record === r && previous.session === session) return previous.promise;
  const token = {};
  const current = () => checks.get(r.id)?.token === token && activity.getSnapshot().find((v) => v.id === r.id) === r;
  const promise = read(svc, r, current, from, answer).finally(() => { if (checks.get(r.id)?.token === token) checks.delete(r.id); });
  checks.set(r.id, { record: r, session, token, promise });
  return promise;
}

/** The Activity page's re-checks of the records still in progress. */
export interface RecheckLoop {
  /** The page's services and records now. A record in progress seen for the first time is read at once. */
  update(svc: CheckServices | null, list: readonly ActivityRecord[]): void;
  /** Leaving the page clears the timer, and nothing is read until the next update. */
  pause(): void;
}

/** Failed reads of one record in a row after which the page stops reading it (DECISIONS 276). */
export const RECHECK_FAILURE_LIMIT = 4;

/**
 * Re-checks the records still in progress until each is settled (DECISIONS 276, which supersedes the
 * once per visit rule of 50). A record is read when it first appears, then once a block (the session's
 * block time) until it is final or a read says its transaction can no longer be included. Each later
 * read starts at the first block that was not final, or not served, at the read before. A read that
 * fails, or whose walk meets a block the node does not serve, makes the next one wait 2, then 4, then 8
 * blocks, and after RECHECK_FAILURE_LIMIT of them in a row the page stops reading the record. A record is
 * never read while a read of it, by hand or by the page, is in flight.
 */
export function recheckLoop(): RecheckLoop {
  let svc: CheckServices | null = null, list: readonly ActivityRecord[] = [], cancel: (() => void) | null = null, block = 0;
  const seen = new Set<string>(), over = new Set<string>();
  // Per transaction: the block its next walk starts at, its failed reads in a row, and the block its next read waits for.
  const walks = new Map<string, { from: number | undefined; failures: number; due: number }>();
  const walkOf = (r: ActivityRecord) => {
    const key = `${r.id} ${r.legs[0].txHash} ${r.legs[0].sentBlock}`;
    let w = walks.get(key);
    if (!w) walks.set(key, (w = { from: undefined, failures: 0, due: 0 }));
    return w;
  };
  // A record with no sending block cannot be read, so it has no Check button and is not re-checked either.
  const open = (r: ActivityRecord): boolean => needsRecheck(r) && r.legs[0].sentBlock !== undefined && !over.has(r.id);
  const start = (s: CheckServices, r: ActivityRecord): void => {
    const w = walkOf(r);
    // Not while a read of the record is out, even one of an older copy that another tab or screen replaced since.
    if (checksOf(s.activity).has(r.id) || block < w.due) return;
    let served = false;
    const answer = (v: VerifyResult): void => {
      served = v.found || !v.missing;
      if (!v.found) w.from = v.resumeFrom;
    };
    void recheckActivity(s, r, w.from, answer).then((res) => {
      // A read of an older copy says nothing about the stored one, which the next block reads.
      if (res === 'stale') return;
      // Every block of its window was readable and final and none held it, so it can no longer be included.
      if (res === 'expired' || res === 'unchanged') over.add(r.id);
      else if (res !== 'error' && served) w.failures = 0;
      else if (++w.failures < RECHECK_FAILURE_LIMIT) w.due = block + 2 ** w.failures;
      else over.add(r.id);
    });
  };
  const pause = (): void => { cancel?.(); cancel = null; };
  const arm = (): void => {
    if (!svc?.session || !list.some(open)) { pause(); return; }
    if (cancel) return;
    const f = svc.factories, timer = f.setTimeout(tick, svc.session.blockTimeMs());
    cancel = () => f.clearTimeout(timer);
  };
  function tick(): void {
    cancel = null; block++;
    for (const r of list) if (open(r)) start(svc!, r);
    arm();
  }
  return {
    update(s, records) {
      svc = s; list = records;
      if (s?.session) for (const r of records) if (open(r) && !seen.has(r.id)) { seen.add(r.id); start(s, r); }
      arm();
    },
    pause,
  };
}

/**
 * A swap record's own SwapExecuted (audit MON-17, roadmap S8-2): by and to
 * the record's account, for its pair, with the plan amount on its exact side.
 * Null for pool changes, and for a swap whose pair, exact amount, account key
 * or USDT asset is unknown here: such a check reads the outcome only and
 * saves no result amounts.
 */
function swapWantOf(svc: CheckServices, r: ActivityRecord): SwapWant | null {
  const exact = r.pair?.kind === 'exactIn' ? r.amounts.in : r.amounts.out;
  const usdt = svc.net.assets.USDT;
  if (r.kind !== 'swap' || !r.pair || exact === undefined || !usdt || !svc.hash) return null;
  const key = decodeAnySs58(r.account, svc.hash);
  if (!key.ok) return null;
  const kindOf = (a: 'PDEX' | 'USDT') => (a === 'PDEX' ? svc.net.assets.PDEX.kind : usdt.kind);
  return { kind: r.pair.kind, amount: BigInt(exact), account: key.publicKey, path: [kindOf(r.pair.from), kindOf(r.pair.to)] };
}

async function read(svc: CheckServices, r: ActivityRecord, current: () => boolean, from?: number, answer?: (v: VerifyResult) => void): Promise<ActivityCheckResult> {
  const leg = r.legs[0];
  try {
    const want = swapWantOf(svc, r), s = svc.session!, tx = leg.txHash!, sent = leg.sentBlock!;
    // A press and the page's first read walk the whole window. The page's later reads start at `from`.
    const v = await (from !== undefined ? s.verify(tx, sent, want ?? undefined, from) : want ? s.verify(tx, sent, want) : s.verify(tx, sent));
    if (!current()) return 'stale';
    answer?.(v);
    if (r.unverified) {
      // The search window also came from the file. Absence cannot prove a drop.
      if (!v.found) return v.eraExpired ? 'unchanged' : 'notFound';
      if (!v.finalized) return 'notFound';
      const method = r.kind === 'poolAdd' ? 'addLiquidity' : r.kind === 'poolRemove' ? 'removeLiquidity'
        : r.pair?.kind === 'exactIn' ? 'swapExactTokensForTokens' : 'swapTokensForExactTokens';
      if (!v.call || v.call.section !== 'assetConversion' || v.call.method !== method ||
          !svc.hash || !sameAccount(v.call.signer, r.account, svc.hash) || v.outcome.ok === null) return 'error';
    }
    const state0 = { name: r.state, ...(leg.note ? { note: leg.note } : {}) };
    const ev = v.found
      ? { type: 'recheck' as const, result: { found: true as const, finalized: v.finalized, blockHash: v.blockHash, outcome: v.outcome } }
      : { type: 'recheck' as const, result: { found: false as const, eraExpired: v.eraExpired } };
    // A record left in 'signing' (the page closed while the wallet was open) is treated as sent.
    const base = state0.name === 'signing' ? { name: 'broadcast' as const } : state0;
    const next = txStep(base, ev);
    const amounts = { ...r.amounts };
    // The live path's pair rule (audit MON-17): an event for another pair is not this swap's result.
    if (v.found && v.swap && want) {
      const res = swapResult({ requested: { from: want.path[0], to: want.path[1] }, executed: v.swap });
      if (res.kind === 'amounts') { amounts.inActual = res.paid.toString(); amounts.outActual = res.received.toString(); }
    }
    if (v.found && v.liquidity && r.kind !== 'swap') {
      const res = poolResult({ kind: r.kind === 'poolAdd' ? 'add' : 'remove', pair: [svc.net.assets.PDEX.kind, svc.net.assets.USDT?.kind ?? 'Native'], lpTokenId: svc.net.pool.lpTokenId }, v.liquidity);
      if (res.kind === 'amounts') { amounts.pdexActual = res.pdex.toString(); amounts.usdtActual = res.usdt.toString(); amounts.sharesActual = res.shares.toString(); }
    }
    // Imported receipts were discarded. A successful call also needs the
    // corresponding swap or pool event for this pair at the matched index.
    if (r.unverified && v.found && v.outcome.ok && (r.kind === 'swap' ? amounts.inActual : amounts.sharesActual) === undefined) return 'error';
    if (v.found && v.feePaid !== null) amounts.feePaid = v.feePaid.toString();
    const { note: _was, ...legRest } = leg;
    const legNext = { ...legRest, state: next.name, ...(next.note ? { note: next.note } : {}), ...(v.found ? { blockHash: v.blockHash, blockNumber: v.blockNumber } : {}),
      ...(next.failure ? { error: { code: next.failure.code, copyKey: mapFailureCode(next.failure.code).main } } : {}) };
    const { unverified: _claim, ...record } = r;
    const after: ActivityRecord = { ...record, state: next.name, legs: [legNext], amounts };
    // Each save writes the whole history to browser storage, so a read that changes nothing saves nothing.
    if (canonical(after) !== canonical(r)) svc.activity.upsert({ ...after, updatedMs: svc.factories.now() });
    return v.found ? 'found' : v.eraExpired ? next.ignored ? 'unchanged' : 'expired' : 'notFound';
  } catch {
    return 'error';
  }
}

/** The record as JSON with the keys of every object in one order, so copies with the same content compare equal. */
function canonical(r: ActivityRecord): string {
  const keys = new Set<string>();
  JSON.stringify(r, (key: string, value: unknown) => { keys.add(key); return value; });
  return JSON.stringify(r, [...keys].sort());
}

