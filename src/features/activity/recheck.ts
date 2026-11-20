import type { ActivityRecord } from '../../core/activity/activity.ts';
import { txStep } from '../../core/lifecycle/txMachine.ts';
import { mapFailureCode } from '../../core/errors/polkadexErrors.ts';
import { poolResult } from '../../core/pool/plan.ts';
import { swapResult } from '../../core/swap/review.ts';
import type { SwapWant } from '../../chain/events.ts';
import { decodeAnySs58 } from '../../core/encoding/ss58.ts';
import type { AppServicesValue } from '../../ui/AppServices.tsx';

export type ActivityCheckResult = 'found' | 'notFound' | 'expired' | 'error' | 'stale' | 'unchanged';
type CheckServices = Pick<AppServicesValue, 'session' | 'activity' | 'net' | 'factories' | 'hash'>;
type Check = { record: ActivityRecord; session: CheckServices['session']; token: object; promise: Promise<ActivityCheckResult> };
const pending = new WeakMap<CheckServices['activity'], Map<string, Check>>();

/** Automatic and manual reads of the same stored record share a request. A newer record always wins. */
export function recheckActivity(svc: CheckServices, r: ActivityRecord): Promise<ActivityCheckResult> {
  const { activity, session } = svc, leg = r.legs[0];
  if (!session || !leg.txHash || leg.sentBlock === undefined) return Promise.resolve('error');
  if (activity.getSnapshot().find((v) => v.id === r.id) !== r) return Promise.resolve('stale');
  let checks = pending.get(activity);
  if (!checks) { checks = new Map(); pending.set(activity, checks); }
  const previous = checks.get(r.id);
  if (previous?.record === r && previous.session === session) return previous.promise;
  const token = {};
  const current = () => checks.get(r.id)?.token === token && activity.getSnapshot().find((v) => v.id === r.id) === r;
  const promise = read(svc, r, current).finally(() => { if (checks.get(r.id)?.token === token) checks.delete(r.id); });
  checks.set(r.id, { record: r, session, token, promise });
  return promise;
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

async function read(svc: CheckServices, r: ActivityRecord, current: () => boolean): Promise<ActivityCheckResult> {
  const leg = r.legs[0];
  try {
    const want = swapWantOf(svc, r);
    const v = await (want ? svc.session!.verify(leg.txHash!, leg.sentBlock!, want) : svc.session!.verify(leg.txHash!, leg.sentBlock!));
    if (!current()) return 'stale';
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
    if (v.found && v.feePaid !== null) amounts.feePaid = v.feePaid.toString();
    const { note: _was, ...legRest } = leg;
    const legNext = { ...legRest, state: next.name, ...(next.note ? { note: next.note } : {}), ...(v.found ? { blockHash: v.blockHash, blockNumber: v.blockNumber } : {}),
      ...(next.failure ? { error: { code: next.failure.code, copyKey: mapFailureCode(next.failure.code).main } } : {}) };
    svc.activity.upsert({ ...r, state: next.name, updatedMs: svc.factories.now(), legs: [legNext], amounts });
    return v.found ? 'found' : v.eraExpired ? next.ignored ? 'unchanged' : 'expired' : 'notFound';
  } catch {
    return 'error';
  }
}

