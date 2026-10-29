// Quote integrity with one RPC operator (LLD 3.5a, PRD NFR-22). Import-free.
//
// The chain layer gathers facts; these functions decide.
// 1. Cross-check: our endpoint and every independent endpoint report their
//    finalized head; the lowest number among those that answered is the
//    shared block. Every endpoint that answered must report the same hash at
//    that number and the same reserves at that hash, to the base unit.
//    Disagreement is 'mismatch' (signing refused). No independent endpoint
//    answering is 'unavailable' (single-source mode, labelled, capped).
// 2. Deviation guard: the mid price of the quote's reserves (best head)
//    against the mid price of the finalized reference: at or above the review
//    line the review re-opens, at or above the refuse line signing is refused.
//    When the reference is older than referenceMaxAgeBlocks (the finalized
//    head is lagging the best head), a large deviation says the confirmed
//    state is behind, not that the price is moving fast; the refusal names that.
// 3. A locally stored reference (the user's last finalized reserves) is a
//    backstop for the first quote of a session. It is not a source of truth:
//    it can ask for a second look, never refuse on its own.

import { deviationBps, deviationVerdict, type DeviationVerdict } from './quotes.ts';

export type CrossCheck = 'match' | 'mismatch' | 'unavailable';

/** Reserves always in pool order [PDEX, USDT] so mid prices compare directly. */
export type PoolReserves = readonly [bigint, bigint];

export interface FinalizedReport { endpoint: string; finalized: number | null }

/** The shared finalized block: the lowest finalized number among endpoints that answered; null if ours did not. */
export function sharedFinalized(primary: FinalizedReport, others: readonly FinalizedReport[]): number | null {
  if (primary.finalized === null) return null;
  let n = primary.finalized;
  for (const o of others) if (o.finalized !== null && o.finalized < n) n = o.finalized;
  return n;
}

export interface ReservesReport {
  endpoint: string;
  /** null = this endpoint did not answer (excluded, never counted as agreement). */
  hash: string | null;
  /** 'none' = the endpoint says there is no pool at that hash. */
  reserves: PoolReserves | 'none' | null;
}

export interface CrossCheckVerdict {
  result: CrossCheck;
  /** Finalized reserves to measure the deviation against; null when ours did not answer. */
  reference: { number: number; reserves: PoolReserves } | null;
  agreeing: number; // independent endpoints that matched ours
}

const answered = (r: ReservesReport): boolean => r.hash !== null && r.reserves !== null;

function sameReserves(a: PoolReserves | 'none', b: PoolReserves | 'none'): boolean {
  if (a === 'none' || b === 'none') return a === b;
  return a[0] === b[0] && a[1] === b[1];
}

export function judgeCrossCheck(n: number | null, primary: ReservesReport, others: readonly ReservesReport[]): CrossCheckVerdict {
  if (n === null || !answered(primary)) return { result: 'unavailable', reference: null, agreeing: 0 };
  const mine = primary.reserves as PoolReserves | 'none';
  const reference = mine === 'none' ? null : { number: n, reserves: mine };
  const live = others.filter(answered);
  if (live.length === 0) return { result: 'unavailable', reference, agreeing: 0 };
  for (const o of live) {
    if (o.hash !== primary.hash || !sameReserves(o.reserves as PoolReserves | 'none', mine)) {
      return { result: 'mismatch', reference, agreeing: 0 };
    }
  }
  return { result: 'match', reference, agreeing: live.length };
}

/** Mid-price deviation of the quote's reserves from a reference, in bps (rounded up); null without a usable reference. */
export function quoteDeviationBps(quoteReserves: PoolReserves, reference: PoolReserves | null): number | null {
  if (!reference) return null;
  if (quoteReserves[0] <= 0n || quoteReserves[1] <= 0n || reference[0] <= 0n || reference[1] <= 0n) return null;
  return deviationBps(quoteReserves[0], quoteReserves[1], reference[0], reference[1]);
}

export interface IntegrityLimits { deviationReviewBps: number; deviationRefuseBps: number; referenceMaxAgeBlocks: number }

export interface IntegrityInput {
  consistency: 'match' | 'mismatch';
  crossCheck: CrossCheck;
  /** Against the finalized reference read just now (cross-checked, or ours alone in single-source mode). */
  deviationBps: number | null;
  /** Against the locally stored reference (first quote of a session). */
  storedDeviationBps: number | null;
  /** Quote block number minus the finalized reference's block number; null without a reference. */
  referenceAgeBlocks: number | null;
}

export interface IntegrityVerdict {
  block: null | 'mismatch' | 'deviationRefuse' | 'referenceStale';
  review: boolean; // the review sheet must be (re)opened before the wallet
  singleSource: boolean;
  deviation: DeviationVerdict;
  shownDeviationBps: number | null;
}

export function integrityVerdict(i: IntegrityInput, l: IntegrityLimits): IntegrityVerdict {
  const singleSource = i.crossCheck === 'unavailable';
  const live = i.deviationBps === null ? 'ok' : deviationVerdict(i.deviationBps, l.deviationReviewBps, l.deviationRefuseBps);
  const stored = i.storedDeviationBps === null ? 'ok' : deviationVerdict(i.storedDeviationBps, l.deviationReviewBps, l.deviationRefuseBps);
  const shown = live !== 'ok' ? i.deviationBps : stored !== 'ok' ? i.storedDeviationBps : i.deviationBps;
  if (i.consistency === 'mismatch' || i.crossCheck === 'mismatch') {
    return { block: 'mismatch', review: false, singleSource, deviation: live, shownDeviationBps: shown };
  }
  if (live === 'refuse') {
    const stale = i.referenceAgeBlocks !== null && i.referenceAgeBlocks > l.referenceMaxAgeBlocks;
    return { block: stale ? 'referenceStale' : 'deviationRefuse', review: false, singleSource, deviation: live, shownDeviationBps: shown };
  }
  const review = live === 'review' || stored !== 'ok';
  return { block: null, review, singleSource, deviation: review ? 'review' : 'ok', shownDeviationBps: shown };
}

/** Puts reserves read as (in, out) into pool order [PDEX, USDT]. */
export function toPoolOrder(fromIsPdex: boolean, reserveIn: bigint, reserveOut: bigint): PoolReserves {
  return fromIsPdex ? [reserveIn, reserveOut] : [reserveOut, reserveIn];
}

/** USDT size of a swap for the single-source cap: the USDT side of the trade (quote side for the side not typed). */
export function usdtSideOf(fromIsPdex: boolean, amountIn: bigint, amountOut: bigint): bigint {
  return fromIsPdex ? amountOut : amountIn;
}
