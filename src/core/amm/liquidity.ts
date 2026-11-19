// Pool deposits and withdrawals, mirroring pallet-asset-conversion 27.0.0's
// do_add_liquidity / do_remove_liquidity arithmetic (the version the Polkadex
// runtime pins). Import-free. Used by Pool (M3).

import { isqrt, minBig, U128_MAX } from '../amounts/rounding.ts';

/** MintMinLiquidity = 100 base units of pool share locked on the first deposit. */
export const MINT_MIN_LIQUIDITY = 100n;

/** Pallet `quote`: floor(amount * reserveOther / reserveThis). */
export function quoteOtherSide(amount: bigint, reserveThis: bigint, reserveOther: bigint): bigint {
  if (reserveThis <= 0n || reserveOther < 0n || amount < 0n) throw new RangeError('invalid reserves or amount');
  return (amount * reserveOther) / reserveThis;
}

/**
 * The pallet's mul_div: floor(a * b / c) in HigherPrecisionBalance, which is
 * u128 on Polkadex, so a product above 2^128 - 1 is the pallet's Overflow
 * (audit MON-21; formula.ts does the same for swaps). null on overflow.
 */
export function mulDivChecked(a: bigint, b: bigint, c: bigint): bigint | null {
  const product = a * b;
  return product > U128_MAX ? null : product / c;
}

export type AddAmounts =
  | { ok: true; amount1: bigint; amount2: bigint; lpMinted: bigint }
  | { ok: false; error: 'OptimalAmountLessThanDesired' | 'InsufficientLiquidityMinted' | 'ZeroAmount' | 'Overflow' };

/**
 * What the pallet actually takes and mints for a deposit into an existing pool
 * (reserves and supply > 0): it keeps one side as desired and takes the other
 * side's optimal amount, then mints min(a1*S/R1, a2*S/R2).
 * For an empty pool: takes both as given and mints isqrt(a1*a2) - 100.
 * Either way the pallet refuses a deposit that would give 100 pool shares or
 * fewer (`ensure!(lp_token_amount > MintMinLiquidity)`, InsufficientLiquidityMinted).
 */
export function addLiquidityAmounts(
  a1Desired: bigint, a2Desired: bigint, reserve1: bigint, reserve2: bigint, lpSupply: bigint,
): AddAmounts {
  if (a1Desired <= 0n || a2Desired <= 0n) return { ok: false, error: 'ZeroAmount' };
  if (reserve1 === 0n && reserve2 === 0n) {
    if (a1Desired * a2Desired > U128_MAX) return { ok: false, error: 'Overflow' };
    const root = isqrt(a1Desired * a2Desired);
    if (root <= MINT_MIN_LIQUIDITY || root - MINT_MIN_LIQUIDITY <= MINT_MIN_LIQUIDITY) return { ok: false, error: 'InsufficientLiquidityMinted' };
    return { ok: true, amount1: a1Desired, amount2: a2Desired, lpMinted: root - MINT_MIN_LIQUIDITY };
  }
  let amount1: bigint;
  let amount2: bigint;
  const amount2Optimal = mulDivChecked(a1Desired, reserve2, reserve1);
  if (amount2Optimal === null) return { ok: false, error: 'Overflow' };
  if (amount2Optimal <= a2Desired) {
    amount1 = a1Desired;
    amount2 = amount2Optimal;
  } else {
    // Fits u128: a2Desired * r1 < a1Desired * r2, which fitted above.
    const amount1Optimal = quoteOtherSide(a2Desired, reserve2, reserve1);
    // Mirrors the pallet's ensure!(amount1_optimal <= amount1_desired). It
    // cannot fail when reached: amount2Optimal > a2Desired implies
    // a2Desired * r1 / r2 < a1Desired. Kept as the pallet keeps it (DECISIONS 252).
    /* v8 ignore if -- @preserve */
    if (amount1Optimal > a1Desired) return { ok: false, error: 'OptimalAmountLessThanDesired' };
    amount1 = amount1Optimal;
    amount2 = a2Desired;
  }
  const shares1 = mulDivChecked(amount1, lpSupply, reserve1);
  const shares2 = mulDivChecked(amount2, lpSupply, reserve2);
  if (shares1 === null || shares2 === null) return { ok: false, error: 'Overflow' };
  const lpMinted = minBig(shares1, shares2);
  if (lpMinted <= MINT_MIN_LIQUIDITY) return { ok: false, error: 'InsufficientLiquidityMinted' };
  return { ok: true, amount1, amount2, lpMinted };
}

/** Remove: each side out = floor(burn * reserve / supply); 0% withdrawal fee on Polkadex. */
export function removeLiquidityAmounts(
  lpBurn: bigint, reserve1: bigint, reserve2: bigint, lpSupply: bigint,
): { amount1: bigint; amount2: bigint } {
  if (lpSupply <= 0n || lpBurn < 0n || lpBurn > lpSupply) throw new RangeError('invalid burn or supply');
  return { amount1: (lpBurn * reserve1) / lpSupply, amount2: (lpBurn * reserve2) / lpSupply };
}

/**
 * The largest burn that leaves at least `min1` and `min2` in the pool
 * (pallet 27.0.0: reserve_left >= minimum_balance(asset), else
 * ReserveLeftLessThanMinimal). For side i the burn b must satisfy
 * floor(b * R_i / S) <= R_i - min_i, i.e. b <= floor(((R_i - min_i + 1) * S - 1) / R_i).
 * 0 when no burn fits (a reserve already at or below its minimum).
 */
export function maxBurnForReserveLeft(reserve1: bigint, reserve2: bigint, lpSupply: bigint, min1: bigint, min2: bigint): bigint {
  if (lpSupply <= 0n || reserve1 <= 0n || reserve2 <= 0n || min1 < 0n || min2 < 0n) throw new RangeError('invalid reserves, supply or minimums');
  const side = (r: bigint, m: bigint): bigint => (r < m ? 0n : ((r - m + 1n) * lpSupply - 1n) / r);
  return minBig(minBig(side(reserve1, min1), side(reserve2, min2)), lpSupply);
}
