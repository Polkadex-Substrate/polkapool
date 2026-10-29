// When a quote may be shown, and what happens right before the wallet opens
// (PRD FR-S1, LLD 3.5 refresh rules). Import-free.
//
// - A displayed quote older than one block (or the time limit) shows
//   "Updating" in place of the number, never the old number in normal style.
// - Immediately before the wallet opens the quote is read again at the
//   current head. The call that is approved is the one built at review time
//   (its minimum received / maximum paid are what the user saw); the fresh
//   quote only decides whether that call may still go out:
//     refuse   prices do not add up, or the price is moving too fast;
//     reReview the fresh quote is worse than the reviewed one by more than
//              reconfirmIfWorseBps, or the deviation guard asks for a look
//              that the confirmed review did not already give;
//     proceed  otherwise.

import { isStale, worseThanReviewed, type QuoteKind, type QuoteLimits, type QuoteStamp } from './quotes.ts';
import type { IntegrityVerdict } from './integrity.ts';

export type QuoteView = 'none' | 'fresh' | 'updating';

export function quoteView(q: QuoteStamp | null, head: number | null, nowMs: number, l: QuoteLimits): QuoteView {
  if (!q) return 'none';
  if (head === null) return 'updating';
  return isStale(q, head, nowMs, l) ? 'updating' : 'fresh';
}

export interface ReviewedTerms {
  kind: QuoteKind;
  amountIn: bigint;
  amountOut: bigint;
  /** The review the user just confirmed already showed the deviation line; one look is enough. */
  deviationShown: boolean;
}

export type PresignDecision =
  | { action: 'proceed' }
  | { action: 'reReview'; reason: 'priceChanged' | 'deviation' }
  | { action: 'refuse'; reason: 'mismatch' | 'deviationRefuse' | 'referenceStale' | 'noQuote' };

export function presignDecision(
  reviewed: ReviewedTerms,
  fresh: { kind: QuoteKind; amountIn: bigint; amountOut: bigint } | null,
  integrity: Pick<IntegrityVerdict, 'block' | 'review'> | null,
  reconfirmIfWorseBps: number,
): PresignDecision {
  if (!fresh || !integrity) return { action: 'refuse', reason: 'noQuote' };
  if (fresh.kind !== reviewed.kind) return { action: 'refuse', reason: 'noQuote' };
  // The fresh quote must be for the same typed amount, or it says nothing about this call.
  const sameTyped = reviewed.kind === 'exactIn' ? fresh.amountIn === reviewed.amountIn : fresh.amountOut === reviewed.amountOut;
  if (!sameTyped) return { action: 'refuse', reason: 'noQuote' };
  if (integrity.block) return { action: 'refuse', reason: integrity.block };
  const reviewedValue = reviewed.kind === 'exactIn' ? reviewed.amountOut : reviewed.amountIn;
  const freshValue = fresh.kind === 'exactIn' ? fresh.amountOut : fresh.amountIn;
  if (worseThanReviewed(reviewed.kind, reviewedValue, freshValue, reconfirmIfWorseBps)) return { action: 'reReview', reason: 'priceChanged' };
  if (integrity.review && !reviewed.deviationShown) return { action: 'reReview', reason: 'deviation' };
  return { action: 'proceed' };
}
