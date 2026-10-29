// pallet-asset-conversion swap maths, exactly as the runtime computes it.
// Import-free.
//
// Polkadex runtime: LPFee = ConstU32<3>, i.e. 3 per mille of the INPUT stays in
// the pool (0.3%). HigherPrecisionBalance = u128, so every intermediate product
// is checked against 2^128 and an overflow is the pallet's `Overflow` error.
// The pallet code (get_amount_out / get_amount_in) is mirrored step by step,
// including where each checked operation can fail, so a local recompute and
// the runtime API agree to the base unit (reference vectors in the tests).

import { U128_MAX } from '../amounts/rounding.ts';

/** LPFee = ConstU32<3>: per mille of the input. */
export const LP_FEE_PER_MILLE = 3n;
export const PER_MILLE = 1000n;

export type AmmError = 'ZeroLiquidity' | 'AmountOutTooHigh' | 'Overflow';
export type AmmResult = { ok: true; value: bigint } | { ok: false; error: AmmError };

const ok = (value: bigint): AmmResult => ({ ok: true, value });
const err = (error: AmmError): AmmResult => ({ ok: false, error });

function checked(v: bigint): bigint | null {
  return v < 0n || v > U128_MAX ? null : v;
}

function assertInputs(...xs: bigint[]): void {
  for (const x of xs) if (x < 0n || x > U128_MAX) throw new RangeError('amounts and reserves must be u128');
}

/**
 * Exact-in: how much comes out for `amountIn`.
 * floor(amountIn*(1000-f)*reserveOut / (reserveIn*1000 + amountIn*(1000-f)))
 */
export function getAmountOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint): AmmResult {
  assertInputs(amountIn, reserveIn, reserveOut);
  if (reserveIn === 0n || reserveOut === 0n) return err('ZeroLiquidity');
  const withFee = checked(amountIn * (PER_MILLE - LP_FEE_PER_MILLE));
  if (withFee === null) return err('Overflow');
  const numerator = checked(withFee * reserveOut);
  if (numerator === null) return err('Overflow');
  const scaledIn = checked(reserveIn * PER_MILLE);
  if (scaledIn === null) return err('Overflow');
  const denominator = checked(scaledIn + withFee);
  if (denominator === null) return err('Overflow');
  return ok(numerator / denominator);
}

/**
 * Exact-out: how much must go in to get `amountOut`.
 * floor(reserveIn*amountOut*1000 / ((reserveOut-amountOut)*(1000-f))) + 1
 */
export function getAmountIn(amountOut: bigint, reserveIn: bigint, reserveOut: bigint): AmmResult {
  assertInputs(amountOut, reserveIn, reserveOut);
  if (reserveIn === 0n || reserveOut === 0n) return err('ZeroLiquidity');
  if (amountOut >= reserveOut) return err('AmountOutTooHigh');
  const a = checked(reserveIn * amountOut);
  if (a === null) return err('Overflow');
  const numerator = checked(a * PER_MILLE);
  if (numerator === null) return err('Overflow');
  const denominator = checked((reserveOut - amountOut) * (PER_MILLE - LP_FEE_PER_MILLE));
  if (denominator === null) return err('Overflow');
  // The pallet's checked_add(1) cannot overflow here: numerator <= u128 max
  // and denominator >= 997, so the quotient is far below u128 max.
  return ok(numerator / denominator + 1n);
}

/** Pool fee shown to the user, in the input token: ceil(amountIn * 3 / 1000). Display only. */
export function lpFee(amountIn: bigint): bigint {
  if (amountIn < 0n) throw new RangeError('amountIn must not be negative');
  return (amountIn * LP_FEE_PER_MILLE + PER_MILLE - 1n) / PER_MILLE;
}
