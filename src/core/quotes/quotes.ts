// Quote integrity rules (LLD 3.5, 3.5a). Import-free.

import { getAmountIn, getAmountOut, type AmmError } from '../amm/formula.ts';

export type QuoteKind = 'exactIn' | 'exactOut';

export interface QuoteLimits {
  quoteMaxAgeBlocks: number;
  quoteMaxAgeMs: number;
}

export interface QuoteStamp {
  atBlock: number; // best head number the quote was read at
  fetchedAtMs: number;
}

/**
 * A displayed quote older than the allowed number of blocks or milliseconds is
 * stale: the UI shows "Updating" instead of the number (never the old number
 * in normal style), and signing needs a fresh quote at the current head.
 */
export function isStale(q: QuoteStamp, head: number, nowMs: number, l: QuoteLimits): boolean {
  if (head - q.atBlock > l.quoteMaxAgeBlocks) return true;
  if (nowMs - q.fetchedAtMs > l.quoteMaxAgeMs) return true;
  return nowMs < q.fetchedAtMs; // clock went backwards: do not trust the age
}

/** Must the quote be re-read before opening the wallet? Only a quote at the current head may be signed. */
export function isSignable(q: QuoteStamp, head: number, nowMs: number, l: QuoteLimits): boolean {
  return q.atBlock === head && !isStale(q, head, nowMs, l);
}

export type LocalQuote = { ok: true; value: bigint } | { ok: false; error: AmmError };

/** Recomputes what the runtime API should have answered, from reserves read at the same block. */
export function localQuote(kind: QuoteKind, amount: bigint, reserveIn: bigint, reserveOut: bigint): LocalQuote {
  return kind === 'exactIn' ? getAmountOut(amount, reserveIn, reserveOut) : getAmountIn(amount, reserveIn, reserveOut);
}

export type Consistency = 'match' | 'mismatch';

/**
 * Runtime API quote vs the local formula, same block hash. Equal to the base
 * unit is a match. A runtime None while the local maths has an answer (or the
 * reverse) is a mismatch; both None is consistent "no quote".
 */
export function checkConsistency(runtimeQuote: bigint | null, local: LocalQuote): Consistency {
  if (runtimeQuote === null) return local.ok ? 'mismatch' : 'match';
  return local.ok && local.value === runtimeQuote ? 'match' : 'mismatch';
}

/**
 * Deviation in basis points between two mid prices given as reserves
 * (quote reserve / base reserve), rounded UP. |a - b| / b.
 */
export function deviationBps(aBase: bigint, aQuote: bigint, bBase: bigint, bQuote: bigint): number {
  if (aBase <= 0n || aQuote <= 0n || bBase <= 0n || bQuote <= 0n) throw new RangeError('reserves must be positive');
  const a = aQuote * bBase; // a/b compared as (aQuote/aBase) / (bQuote/bBase)
  const b = bQuote * aBase;
  const diff = a > b ? a - b : b - a;
  return Number((diff * 10_000n + b - 1n) / b);
}

export type DeviationVerdict = 'ok' | 'review' | 'refuse';

export function deviationVerdict(bps: number, reviewBps: number, refuseBps: number): DeviationVerdict {
  if (bps >= refuseBps) return 'refuse';
  if (bps >= reviewBps) return 'review';
  return 'ok';
}

/** True when the fresh pre-sign quote is worse for the user than the reviewed one by more than `bps`. */
export function worseThanReviewed(kind: QuoteKind, reviewed: bigint, fresh: bigint, bps: number): boolean {
  if (kind === 'exactIn') {
    // user receives: worse means less
    return fresh * 10_000n < reviewed * BigInt(10_000 - bps);
  }
  // user pays: worse means more
  return fresh * 10_000n > reviewed * BigInt(10_000 + bps);
}
