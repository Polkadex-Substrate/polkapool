// Price protection ("slippage" is never said to users). Import-free.
//
// Every rounding goes against the user's exposure (LLD 6.1):
// - minimum received rounds UP: the user never accepts less than (1 - p) of the quote;
// - maximum sold rounds DOWN: the user never pays more than (1 + p) of the quote.

import { BPS_DENOMINATOR } from '../amounts/rounding.ts';

function checkBps(protectionBps: number): bigint {
  if (!Number.isInteger(protectionBps) || protectionBps < 0 || protectionBps >= 10_000) {
    throw new RangeError('protectionBps must be an integer in [0, 10000)');
  }
  return BigInt(protectionBps);
}

/** ceil(q * (10000 - p) / 10000). */
export function minReceived(quoteOut: bigint, protectionBps: number): bigint {
  if (quoteOut < 0n) throw new RangeError('quote must not be negative');
  const p = checkBps(protectionBps);
  const n = quoteOut * (BPS_DENOMINATOR - p);
  return (n + BPS_DENOMINATOR - 1n) / BPS_DENOMINATOR;
}

/** floor(q * (10000 + p) / 10000). */
export function maxSold(quoteIn: bigint, protectionBps: number): bigint {
  if (quoteIn < 0n) throw new RangeError('quote must not be negative');
  const p = checkBps(protectionBps);
  return (quoteIn * (BPS_DENOMINATOR + p)) / BPS_DENOMINATOR;
}

/**
 * Smallest quote whose minimum received is at least `target`. Used by the
 * "a Polkadex wallet must keep at least 1 PDEX" guard (LLD 6.2 E5).
 * Exact inverse of minReceived's ceiling.
 */
export function smallestQuoteForMinReceived(target: bigint, protectionBps: number): bigint {
  if (target <= 0n) return 0n;
  const p = checkBps(protectionBps);
  return ((target - 1n) * BPS_DENOMINATOR) / (BPS_DENOMINATOR - p) + 1n;
}
