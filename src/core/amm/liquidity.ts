// Pool deposits and withdrawals, mirroring pallet-asset-conversion's
// add_liquidity / remove_liquidity arithmetic. Import-free. Used by Pool (M3);
// written now so the maths is tested with the rest of the AMM.

import { isqrt, minBig } from '../amounts/rounding.ts';

/** MintMinLiquidity = 100 base units of pool share locked on the first deposit. */
export const MINT_MIN_LIQUIDITY = 100n;

/** Pallet `quote`: floor(amount * reserveOther / reserveThis). */
export function quoteOtherSide(amount: bigint, reserveThis: bigint, reserveOther: bigint): bigint {
  if (reserveThis <= 0n || reserveOther < 0n || amount < 0n) throw new RangeError('invalid reserves or amount');
  return (amount * reserveOther) / reserveThis;
}

export type AddAmounts =
  | { ok: true; amount1: bigint; amount2: bigint; lpMinted: bigint }
  | { ok: false; error: 'OptimalAmountLessThanDesired' | 'InsufficientLiquidityMinted' | 'ZeroAmount' };

/**
 * What the pallet actually takes and mints for a deposit into an existing pool
 * (reserves and supply > 0): it keeps one side as desired and takes the other
 * side's optimal amount, then mints min(a1*S/R1, a2*S/R2).
 * For an empty pool: takes both as given and mints isqrt(a1*a2) - 100.
 */
export function addLiquidityAmounts(
  a1Desired: bigint, a2Desired: bigint, reserve1: bigint, reserve2: bigint, lpSupply: bigint,
): AddAmounts {
  if (a1Desired <= 0n || a2Desired <= 0n) return { ok: false, error: 'ZeroAmount' };
  if (reserve1 === 0n && reserve2 === 0n) {
    const root = isqrt(a1Desired * a2Desired);
    if (root <= MINT_MIN_LIQUIDITY) return { ok: false, error: 'InsufficientLiquidityMinted' };
    return { ok: true, amount1: a1Desired, amount2: a2Desired, lpMinted: root - MINT_MIN_LIQUIDITY };
  }
  let amount1: bigint;
  let amount2: bigint;
  const amount2Optimal = quoteOtherSide(a1Desired, reserve1, reserve2);
  if (amount2Optimal <= a2Desired) {
    amount1 = a1Desired;
    amount2 = amount2Optimal;
  } else {
    const amount1Optimal = quoteOtherSide(a2Desired, reserve2, reserve1);
    // Mirrors the pallet's ensure!(amount1_optimal <= amount1_desired). It
    // cannot fail when reached: amount2Optimal > a2Desired implies
    // a2Desired * r1 / r2 < a1Desired. Kept as the pallet keeps it.
    /* v8 ignore next */
    if (amount1Optimal > a1Desired) return { ok: false, error: 'OptimalAmountLessThanDesired' };
    amount1 = amount1Optimal;
    amount2 = a2Desired;
  }
  const lpMinted = minBig((amount1 * lpSupply) / reserve1, (amount2 * lpSupply) / reserve2);
  if (lpMinted === 0n) return { ok: false, error: 'InsufficientLiquidityMinted' };
  return { ok: true, amount1, amount2, lpMinted };
}

/** Remove: each side out = floor(burn * reserve / supply); 0% withdrawal fee on Polkadex. */
export function removeLiquidityAmounts(
  lpBurn: bigint, reserve1: bigint, reserve2: bigint, lpSupply: bigint,
): { amount1: bigint; amount2: bigint } {
  if (lpSupply <= 0n || lpBurn < 0n || lpBurn > lpSupply) throw new RangeError('invalid burn or supply');
  return { amount1: (lpBurn * reserve1) / lpSupply, amount2: (lpBurn * reserve2) / lpSupply };
}
