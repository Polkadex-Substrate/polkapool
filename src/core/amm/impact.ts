// "Price change from your trade" (the PRD's name for price impact). Import-free.
//
// The shortfall of the trade's average price against the pool's current
// price, EXCLUDING the 0.3% pool fee (shown as its own line, LLD 6.1):
//   1 - (y * R_in * 1000) / (x * (1000 - f) * R_out)
// in basis points, rounded UP so the user sees the worse figure.

import { LP_FEE_PER_MILLE, PER_MILLE } from './formula.ts';

export function priceImpactBps(amountIn: bigint, amountOut: bigint, reserveIn: bigint, reserveOut: bigint): number {
  if (amountIn <= 0n || reserveIn <= 0n || reserveOut <= 0n) throw new RangeError('amountIn and reserves must be positive');
  if (amountOut < 0n) throw new RangeError('amountOut must not be negative');
  const ideal = amountIn * (PER_MILLE - LP_FEE_PER_MILLE) * reserveOut; // x(1000-f)R_out
  const actual = amountOut * reserveIn * PER_MILLE; // y R_in 1000
  if (actual >= ideal) return 0;
  const num = (ideal - actual) * 10_000n;
  const bps = (num + ideal - 1n) / ideal;
  return Number(bps);
}

/**
 * Mid price of a pool as a rational (quote token per base token), for
 * comparisons by cross-multiplication. Never a float.
 */
export interface Ratio { num: bigint; den: bigint }

export function midPrice(reserveBase: bigint, reserveQuote: bigint): Ratio {
  if (reserveBase <= 0n || reserveQuote <= 0n) throw new RangeError('reserves must be positive');
  return { num: reserveQuote, den: reserveBase };
}

/**
 * The largest input size whose price change (the figure above, before the
 * pool fee) reaches `targetBps`. From the swap formula the shortfall is
 * 997x / (1000R + 997x), so x = bps * 1000 * R / (997 * (10000 - bps)),
 * rounded down. Used for the depth line (FR-P3).
 */
export function sellSizeForImpactBps(reserveIn: bigint, targetBps: number): bigint {
  if (reserveIn <= 0n) throw new RangeError('reserve must be positive');
  if (!Number.isInteger(targetBps) || targetBps <= 0 || targetBps >= 10_000) throw new RangeError('target must be between 1 and 9999 basis points');
  const bps = BigInt(targetBps);
  return (bps * PER_MILLE * reserveIn) / ((PER_MILLE - LP_FEE_PER_MILLE) * (10_000n - bps));
}
