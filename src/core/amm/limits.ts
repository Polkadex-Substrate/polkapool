// Size limits that come from the pool maths. Import-free.

import { U128_MAX, maxBig, minBig } from '../amounts/rounding.ts';
import { getAmountOut, LP_FEE_PER_MILLE, PER_MILLE } from './formula.ts';
import { minReceived } from './protection.ts';

const FEE_FACTOR = PER_MILLE - LP_FEE_PER_MILLE; // 997

/**
 * Largest exact-in amount the pallet can compute without `Overflow` under
 * u128 intermediates. Every checked step of getAmountOut must fit:
 * x*997 <= MAX, x*997*R_out <= MAX, R_in*1000 + x*997 <= MAX.
 * Returns 0n when even 1 base unit overflows.
 */
export function swapOverflowLimit(reserveIn: bigint, reserveOut: bigint): bigint {
  if (reserveIn <= 0n || reserveOut <= 0n) return 0n;
  const scaledIn = reserveIn * PER_MILLE;
  if (scaledIn > U128_MAX) return 0n;
  const byFee = U128_MAX / FEE_FACTOR;
  const byNumerator = U128_MAX / (FEE_FACTOR * reserveOut);
  const byDenominator = (U128_MAX - scaledIn) / FEE_FACTOR;
  return minBig(minBig(byFee, byNumerator), byDenominator);
}

/**
 * Largest exact-out amount without `Overflow` in getAmountIn's numerator
 * (R_in * y * 1000 <= MAX), also below the reserve (else AmountOutTooHigh).
 */
export function exactOutOverflowLimit(reserveIn: bigint, reserveOut: bigint): bigint {
  if (reserveIn <= 0n || reserveOut <= 0n) return 0n;
  const byNumerator = U128_MAX / (reserveIn * PER_MILLE);
  return minBig(byNumerator, reserveOut - 1n);
}

/**
 * The most a swap can take out of the pool. The pallet pays the output with
 * keep_alive (credit_swap, Preservation::Preserve), so the pool keeps the out
 * token's minimum or the swap fails with token.NotExpendable (DECISIONS 256).
 */
export function poolOutLimit(reserveOut: bigint, minOut: bigint): bigint {
  return maxBig(reserveOut - minOut, 0n);
}

/**
 * Smallest exact-in amount whose minimum received (at `protectionBps`) is at
 * least `targetOut`. Binary search over the pallet formula, so it is exact.
 * null when no input can reach it (the pool does not hold that much).
 */
export function smallestInputForMinReceived(
  targetOut: bigint, protectionBps: number, reserveIn: bigint, reserveOut: bigint,
): bigint | null {
  if (targetOut <= 0n) return 0n;
  const meets = (x: bigint): boolean => {
    const r = getAmountOut(x, reserveIn, reserveOut);
    return r.ok && minReceived(r.value, protectionBps) >= targetOut;
  };
  let hi = swapOverflowLimit(reserveIn, reserveOut);
  if (hi === 0n || !meets(hi)) return null;
  let lo = 0n; // invariant: !meets(lo) (0 never meets a positive target), meets(hi)
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    if (meets(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** Largest exact-in amount whose output is at most `maxOut`: one below the smallest input that gives more, else the overflow bound. */
export function largestInputForOut(maxOut: bigint, reserveIn: bigint, reserveOut: bigint): bigint {
  const over = smallestInputForMinReceived(maxOut + 1n, 0, reserveIn, reserveOut);
  return over === null ? swapOverflowLimit(reserveIn, reserveOut) : over - 1n;
}
