// Reference pool maths for the e2e fake chain, written from the
// pallet-asset-conversion 27.0.0 sources (the version the Polkadex runtime
// pins), NOT imported from src/core/amm: a fake that reused the app's maths
// would agree with any mistake in it, and the app's "runtime quote equals the
// local recompute" check could never fail against it.
// test/e2eSupport/fakeNode.test.ts compares the two on many random inputs.
//
// Pallet functions mirrored (names as in the Rust source):
//   get_amount_out, get_amount_in   (LPFee = 3 per mille of the input)
//   quote                            (amount * reserve_other / reserve_this)
//   do_add_liquidity, do_remove_liquidity (LiquidityWithdrawalFee = 0,
//   MintMinLiquidity = 100)
// Every product is u128 checked (HigherPrecisionBalance = u128): a value that
// does not fit is the pallet's Overflow error.

export const LP_FEE = 3n;
export const MINT_MIN_LIQUIDITY = 100n;
const U128 = (1n << 128n) - 1n;

export type PalletError =
  | 'ZeroLiquidity' | 'AmountOutTooHigh' | 'Overflow' | 'ZeroAmount' | 'WrongDesiredAmount'
  | 'AssetOneDepositDidNotMeetMinimum' | 'AssetTwoDepositDidNotMeetMinimum'
  | 'AssetOneWithdrawalDidNotMeetMinimum' | 'AssetTwoWithdrawalDidNotMeetMinimum'
  | 'OptimalAmountLessThanDesired' | 'InsufficientLiquidityMinted' | 'ReserveLeftLessThanMinimal'
  | 'AmountOneLessThanMinimal' | 'AmountTwoLessThanMinimal'
  | 'ProvidedMinimumNotSufficientForSwap' | 'ProvidedMaximumNotSufficientForSwap';

export type Res<T> = { ok: true; v: T } | { ok: false; e: PalletError };

const fits = (x: bigint): boolean => x >= 0n && x <= U128;
const fail = <T>(e: PalletError): Res<T> => ({ ok: false, e });

/** get_amount_out: amount_in * (1000 - fee) * r_out / (r_in * 1000 + amount_in * (1000 - fee)). */
export function amountOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint): Res<bigint> {
  if (reserveIn === 0n || reserveOut === 0n) return fail('ZeroLiquidity');
  const inWithFee = amountIn * (1000n - LP_FEE);
  const num = inWithFee * reserveOut;
  const den = reserveIn * 1000n + inWithFee;
  if (![inWithFee, num, reserveIn * 1000n, den].every(fits)) return fail('Overflow');
  return { ok: true, v: num / den };
}

/** get_amount_in: r_in * amount_out * 1000 / ((r_out - amount_out) * (1000 - fee)) + 1. */
export function amountIn(amountOutWanted: bigint, reserveIn: bigint, reserveOut: bigint): Res<bigint> {
  if (reserveIn === 0n || reserveOut === 0n) return fail('ZeroLiquidity');
  if (amountOutWanted >= reserveOut) return fail('AmountOutTooHigh');
  const num = reserveIn * amountOutWanted * 1000n;
  const den = (reserveOut - amountOutWanted) * (1000n - LP_FEE);
  if (![reserveIn * amountOutWanted, num, den].every(fits)) return fail('Overflow');
  return { ok: true, v: num / den + 1n };
}

/** quote: the other side at the pool price, no fee. */
export function quote(amount: bigint, reserveThis: bigint, reserveOther: bigint): Res<bigint> {
  if (reserveThis === 0n || reserveOther === 0n) return fail('ZeroLiquidity');
  const num = amount * reserveOther;
  if (!fits(num)) return fail('Overflow');
  return { ok: true, v: num / reserveThis };
}

function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) { x = y; y = (x + n / x) / 2n; }
  return x;
}

export interface AddInput {
  desired1: bigint; desired2: bigint; min1: bigint; min2: bigint;
  reserve1: bigint; reserve2: bigint; supply: bigint;
  /** minimum_balance of asset1 and asset2 (PDEX existential deposit, the asset's min_balance). */
  minBalance1: bigint; minBalance2: bigint;
}

/** do_add_liquidity, in the pallet's order of checks. Returns what is taken and minted. */
export function addLiquidity(a: AddInput): Res<{ amount1: bigint; amount2: bigint; minted: bigint }> {
  if (a.desired1 === 0n || a.desired2 === 0n) return fail('WrongDesiredAmount');
  let amount1: bigint;
  let amount2: bigint;
  if (a.reserve1 === 0n || a.reserve2 === 0n) {
    amount1 = a.desired1;
    amount2 = a.desired2;
  } else {
    const opt2 = quote(a.desired1, a.reserve1, a.reserve2);
    if (!opt2.ok) return opt2;
    if (opt2.v <= a.desired2) {
      if (opt2.v < a.min2) return fail('AssetTwoDepositDidNotMeetMinimum');
      amount1 = a.desired1;
      amount2 = opt2.v;
    } else {
      const opt1 = quote(a.desired2, a.reserve2, a.reserve1);
      if (!opt1.ok) return opt1;
      if (opt1.v > a.desired1) return fail('OptimalAmountLessThanDesired');
      if (opt1.v < a.min1) return fail('AssetOneDepositDidNotMeetMinimum');
      amount1 = opt1.v;
      amount2 = a.desired2;
    }
  }
  if (amount1 + a.reserve1 < a.minBalance1) return fail('AmountOneLessThanMinimal');
  if (amount2 + a.reserve2 < a.minBalance2) return fail('AmountTwoLessThanMinimal');
  let minted: bigint;
  if (a.supply === 0n) {
    const product = amount1 * amount2;
    if (!fits(product)) return fail('Overflow');
    const root = isqrt(product);
    // calc_lp_amount_for_zero_supply: sqrt(a1 * a2).checked_sub(MintMinLiquidity), else Overflow.
    if (root < MINT_MIN_LIQUIDITY) return fail('Overflow');
    minted = root - MINT_MIN_LIQUIDITY;
  } else {
    const m1 = amount1 * a.supply;
    const m2 = amount2 * a.supply;
    if (!fits(m1) || !fits(m2)) return fail('Overflow');
    minted = m1 / a.reserve1 < m2 / a.reserve2 ? m1 / a.reserve1 : m2 / a.reserve2;
  }
  if (minted <= MINT_MIN_LIQUIDITY) return fail('InsufficientLiquidityMinted');
  return { ok: true, v: { amount1, amount2, minted } };
}

export interface RemoveInput {
  burn: bigint; min1: bigint; min2: bigint; reserve1: bigint; reserve2: bigint; supply: bigint;
  minBalance1: bigint; minBalance2: bigint;
}

/** do_remove_liquidity with a 0 withdrawal fee, in the pallet's order of checks. */
export function removeLiquidity(r: RemoveInput): Res<{ amount1: bigint; amount2: bigint }> {
  if (r.burn === 0n) return fail('ZeroLiquidity');
  const a1 = quote(r.burn, r.supply, r.reserve1);
  if (!a1.ok) return a1;
  const a2 = quote(r.burn, r.supply, r.reserve2);
  if (!a2.ok) return a2;
  if (a1.v === 0n || a1.v < r.min1) return fail('AssetOneWithdrawalDidNotMeetMinimum');
  if (a2.v === 0n || a2.v < r.min2) return fail('AssetTwoWithdrawalDidNotMeetMinimum');
  if (r.reserve1 - a1.v < r.minBalance1) return fail('ReserveLeftLessThanMinimal');
  if (r.reserve2 - a2.v < r.minBalance2) return fail('ReserveLeftLessThanMinimal');
  return { ok: true, v: { amount1: a1.v, amount2: a2.v } };
}
