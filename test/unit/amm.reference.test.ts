// Reference vectors: the two swaps executed on testnet on 2026-10-28 (testnet
// note), reproduced from the pre-swap reserves to the base unit, plus the
// LLD 6.2 worked examples E1 to E10.

import { describe, expect, test } from 'vitest';
import { getAmountIn, getAmountOut, lpFee, LP_FEE_PER_MILLE } from '../../src/core/amm/formula.ts';
import { priceImpactBps, midPrice } from '../../src/core/amm/impact.ts';
import { maxSold, minReceived, smallestQuoteForMinReceived } from '../../src/core/amm/protection.ts';
import { exactOutOverflowLimit, smallestInputForMinReceived, swapOverflowLimit } from '../../src/core/amm/limits.ts';
import { addLiquidityAmounts, quoteOtherSide, removeLiquidityAmounts, MINT_MIN_LIQUIDITY } from '../../src/core/amm/liquidity.ts';
import { isqrt, U128_MAX } from '../../src/core/amounts/rounding.ts';

const P = 10n ** 12n;
// Seeding reserves (before the first test swap).
const SEED_PDEX = 2_222_222_222_222_222n;
const SEED_USDT = 400_000_000n;
// Post-seeding reserves after both test swaps (LLD 6, used by E1 to E10).
const R_PDEX = 2_227_222_222_222_222n;
const R_USDT = 399_110_075n;

const value = (r: ReturnType<typeof getAmountOut>): bigint => {
  if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
  return r.value;
};

describe('testnet reference swaps (TSI)', () => {
  test('LP fee is 3 per mille of the input (LPFee = ConstU32<3>)', () => {
    expect(LP_FEE_PER_MILLE).toBe(3n);
  });

  test('swap 1: sell exactly 10 PDEX -> 1,786,584 base units tUSDT', () => {
    expect(value(getAmountOut(10n * P, SEED_PDEX, SEED_USDT))).toBe(1_786_584n);
  });

  test('swap 2: buy exactly 5 PDEX -> costs 896,659 base units tUSDT', () => {
    // Reserves after swap 1: PDEX +10, tUSDT -1,786,584.
    const usdtAfter1 = SEED_USDT - 1_786_584n;
    const pdexAfter1 = SEED_PDEX + 10n * P;
    expect(usdtAfter1).toBe(398_213_416n);
    expect(value(getAmountIn(5n * P, usdtAfter1, pdexAfter1))).toBe(896_659n);
  });

  test('the reserves after both swaps are the LLD post-seeding reserves', () => {
    expect(SEED_PDEX + 10n * P - 5n * P).toBe(R_PDEX);
    expect(SEED_USDT - 1_786_584n + 896_659n).toBe(R_USDT);
  });

  test('LLD 5.2 protection numbers: min 1,777,652 at 0.5%, max 901,142 at 0.5%', () => {
    expect(minReceived(1_786_584n, 50)).toBe(1_777_652n);
    expect(maxSold(896_659n, 50)).toBe(901_142n);
  });
});

describe('LLD 6.2 worked examples', () => {
  test('E1 sell 100 PDEX', () => {
    const q = value(getAmountOut(100n * P, R_PDEX, R_USDT));
    expect(q).toBe(17_100_388n);
    expect(minReceived(q, 50)).toBe(17_014_887n);
    expect(priceImpactBps(100n * P, q, R_PDEX, R_USDT)).toBe(429);
    expect(lpFee(100n * P)).toBe(300_000_000_000n);
  });
  test('E2 sell 1,000 PDEX', () => {
    const q = value(getAmountOut(1000n * P, R_PDEX, R_USDT));
    expect(q).toBe(123_413_560n);
    expect(minReceived(q, 50)).toBe(122_796_493n);
    expect(priceImpactBps(1000n * P, q, R_PDEX, R_USDT)).toBe(3093);
  });
  test('E3 receive exactly 50 PDEX', () => {
    const pay = value(getAmountIn(50n * P, R_USDT, R_PDEX));
    expect(pay).toBe(9_193_160n);
    expect(maxSold(pay, 50)).toBe(9_239_125n);
    expect(priceImpactBps(pay, 50n * P, R_USDT, R_PDEX)).toBe(225);
  });
  test('E4 spend 10 tUSDT', () => {
    const q = value(getAmountOut(10_000_000n, R_USDT, R_PDEX));
    expect(q).toBe(54_281_317_797_146n);
    expect(minReceived(q, 50)).toBe(54_009_911_208_161n);
    expect(priceImpactBps(10_000_000n, q, R_USDT, R_PDEX)).toBe(244);
  });
  test('E5 smallest spend that keeps a new wallet at 1 PDEX is 0.180721 tUSDT', () => {
    expect(smallestInputForMinReceived(P, 50, R_USDT, R_PDEX)).toBe(180_721n);
    const q = value(getAmountOut(180_721n, R_USDT, R_PDEX));
    expect(minReceived(q, 50) >= P).toBe(true);
    const qLess = value(getAmountOut(180_720n, R_USDT, R_PDEX));
    expect(minReceived(qLess, 50) < P).toBe(true);
    // The LLD's ceil(1e12 / 0.995) is one above the exact inverse of the ceiling.
    expect(smallestQuoteForMinReceived(P, 50)).toBe(1_005_025_125_628n);
  });
  test('E7 add 10 tUSDT: pairs with 55.804710573197 PDEX; pallet takes 9,999,999; mints 23,622,779,938', () => {
    const other = quoteOtherSide(10_000_000n, R_USDT, R_PDEX);
    expect(other).toBe(55_804_710_573_197n);
    expect(minReceived(other, 50)).toBe(55_525_687_020_332n);
    expect(minReceived(10_000_000n, 50)).toBe(9_950_000n);
    const S = isqrt(SEED_PDEX * SEED_USDT);
    expect(S).toBe(942_809_041_582n);
    expect(addLiquidityAmounts(other, 10_000_000n, R_PDEX, R_USDT, S)).toEqual({ ok: true, amount1: other, amount2: 9_999_999n, lpMinted: 23_622_779_938n });
  });
  test('E8 remove 1% of the pool share supply', () => {
    const S = 942_809_041_582n;
    const out = removeLiquidityAmounts(S / 100n, R_PDEX, R_USDT, S);
    expect(S / 100n).toBe(9_428_090_415n);
    expect(out.amount1 / 10n ** 6n).toBe(22_272_222n); // about 22.272222 PDEX
    expect(out.amount2).toBe(3_991_100n);
  });
  test('E9 overflow bound is unreachable on testnet and exact at the boundary', () => {
    const limit = swapOverflowLimit(R_PDEX, R_USDT);
    expect(limit / P).toBe(855_168_303_577_085n); // about 8.55e14 PDEX
    expect(getAmountOut(limit, R_PDEX, R_USDT).ok).toBe(true);
    expect(getAmountOut(limit + 1n, R_PDEX, R_USDT)).toEqual({ ok: false, error: 'Overflow' });
    const usdtLimit = swapOverflowLimit(R_USDT, R_PDEX);
    expect(usdtLimit / 10n ** 6n).toBe(153_243_031_778_720n); // about 1.53e14 tUSDT
  });
  test('E9 mainnet shape: 12-decimal USDT and 5,000,000 PDEX reserve; 100,000 USDT fails', () => {
    const rPdex = 5_000_000n * P;
    const rUsdt = 50_000n * P;
    expect(getAmountOut(100_000n * P, rUsdt, rPdex)).toEqual({ ok: false, error: 'Overflow' });
    expect(swapOverflowLimit(rUsdt, rPdex) < 100_000n * P).toBe(true);
  });
  test('E10 depth: a trade whose average price is 2% worse (fee excluded) is about 8.17 tUSDT', () => {
    // shortfall = 997x / (1000 R + 997x) = 0.02  =>  x = 200 * 1000 R / (997 * 9800)
    const x = (200n * 1000n * R_USDT) / (997n * 9800n);
    expect((x + 5_000n) / 10_000n).toBe(817n); // 8.17 tUSDT to two places
    const out = value(getAmountOut(x, R_USDT, R_PDEX));
    expect(priceImpactBps(x, out, R_USDT, R_PDEX)).toBe(200); // shown rounded up
    // Rounding the shown figure UP means the 2% line is reached a little earlier.
    const smaller = x - 50_000n;
    expect(priceImpactBps(smaller, value(getAmountOut(smaller, R_USDT, R_PDEX)), R_USDT, R_PDEX)).toBe(199);
  });
});

describe('pallet error semantics', () => {
  test('zero reserves: ZeroLiquidity; exact-out at or above the reserve: AmountOutTooHigh', () => {
    expect(getAmountOut(1n, 0n, 1n)).toEqual({ ok: false, error: 'ZeroLiquidity' });
    expect(getAmountIn(1n, 1n, 0n)).toEqual({ ok: false, error: 'ZeroLiquidity' });
    expect(getAmountIn(R_PDEX, R_USDT, R_PDEX)).toEqual({ ok: false, error: 'AmountOutTooHigh' });
  });
  test('exact-out numerator overflow at the boundary', () => {
    const limit = exactOutOverflowLimit(R_USDT, R_PDEX);
    expect(getAmountIn(limit, R_USDT, R_PDEX).ok).toBe(true);
    // Reserves where the numerator bound binds below the out reserve.
    const rIn = 10n ** 30n;
    const rOut = 10n ** 33n;
    const l2 = exactOutOverflowLimit(rIn, rOut);
    expect(l2 < rOut - 1n).toBe(true);
    expect(getAmountIn(l2, rIn, rOut).ok).toBe(true);
    expect(getAmountIn(l2 + 1n, rIn, rOut)).toEqual({ ok: false, error: 'Overflow' });
    expect(U128_MAX > 0n).toBe(true);
  });
  test('limits are 0 for an empty pool; inputs outside u128 throw', () => {
    expect(swapOverflowLimit(0n, 1n)).toBe(0n);
    expect(exactOutOverflowLimit(1n, 0n)).toBe(0n);
    expect(() => getAmountOut(-1n, 1n, 1n)).toThrow(RangeError);
    expect(() => getAmountOut(U128_MAX + 1n, 1n, 1n)).toThrow(RangeError);
    expect(swapOverflowLimit(U128_MAX, 1n)).toBe(0n);
  });
  test('smallestInputForMinReceived is null when the pool cannot pay that much', () => {
    expect(smallestInputForMinReceived(R_PDEX, 50, R_USDT, R_PDEX)).toBeNull();
    expect(smallestInputForMinReceived(0n, 50, R_USDT, R_PDEX)).toBe(0n);
  });
  test('liquidity edge cases', () => {
    expect(addLiquidityAmounts(0n, 1n, 1n, 1n, 1n)).toEqual({ ok: false, error: 'ZeroAmount' });
    expect(addLiquidityAmounts(100n, 100n, 0n, 0n, 0n)).toEqual({ ok: false, error: 'InsufficientLiquidityMinted' });
    expect(addLiquidityAmounts(10_000n, 10_000n, 0n, 0n, 0n)).toEqual({ ok: true, amount1: 10_000n, amount2: 10_000n, lpMinted: 10_000n - MINT_MIN_LIQUIDITY });
    // second side binds: amount1 optimal from amount2
    expect(addLiquidityAmounts(1000n, 10n, 100n, 100n, 100n)).toEqual({ ok: false, error: 'InsufficientLiquidityMinted' }); // 10 shares: not more than 100 (pallet 27.0.0)
    expect(addLiquidityAmounts(1000n, 200n, 100n, 100n, 100n)).toEqual({ ok: true, amount1: 200n, amount2: 200n, lpMinted: 200n });
    expect(addLiquidityAmounts(101n, 101n, 100n, 100n, 100n)).toEqual({ ok: true, amount1: 101n, amount2: 101n, lpMinted: 101n });
    expect(addLiquidityAmounts(100n, 100n, 100n, 100n, 100n)).toEqual({ ok: false, error: 'InsufficientLiquidityMinted' }); // exactly 100: refused
    expect(addLiquidityAmounts(200n, 200n, 0n, 0n, 0n)).toEqual({ ok: false, error: 'InsufficientLiquidityMinted' }); // first deposit: 200 - 100 = 100, not more than 100
    expect(addLiquidityAmounts(201n, 201n, 0n, 0n, 0n)).toEqual({ ok: true, amount1: 201n, amount2: 201n, lpMinted: 101n });
    expect(addLiquidityAmounts(1n, 1n, 1_000_000n, 1n, 1n)).toEqual({ ok: false, error: 'InsufficientLiquidityMinted' });
    expect(() => removeLiquidityAmounts(2n, 1n, 1n, 1n)).toThrow(RangeError);
    expect(() => quoteOtherSide(1n, 0n, 1n)).toThrow(RangeError);
  });
  test('price impact input checks and mid price', () => {
    expect(() => priceImpactBps(0n, 1n, 1n, 1n)).toThrow(RangeError);
    expect(() => priceImpactBps(1n, -1n, 1n, 1n)).toThrow(RangeError);
    expect(priceImpactBps(1000n, 0n, 1000n, 1000n)).toBe(10_000);
    expect(midPrice(R_PDEX, R_USDT)).toEqual({ num: R_USDT, den: R_PDEX });
    expect(() => midPrice(0n, 1n)).toThrow(RangeError);
    expect(() => lpFee(-1n)).toThrow(RangeError);
  });
  test('protection input checks', () => {
    expect(() => minReceived(1n, -1)).toThrow(RangeError);
    expect(() => minReceived(1n, 10_000)).toThrow(RangeError);
    expect(() => maxSold(-1n, 10)).toThrow(RangeError);
    expect(() => minReceived(-1n, 10)).toThrow(RangeError);
    expect(smallestQuoteForMinReceived(0n, 50)).toBe(0n);
  });
});

describe('overflow at every checked step (pallet get_amount_out / get_amount_in)', () => {
  test('exact in: input x 997, reserve x 1000, and the denominator sum', () => {
    expect(getAmountOut(U128_MAX, 1n, 1n)).toEqual({ ok: false, error: 'Overflow' });
    expect(getAmountOut(1n, U128_MAX, 1n)).toEqual({ ok: false, error: 'Overflow' });
    const rIn = U128_MAX / 1000n;
    const x = (U128_MAX / 997n) - 10n;
    expect(getAmountOut(x, rIn, 1n)).toEqual({ ok: false, error: 'Overflow' });
  });
  test('exact out: reserve x amount, x 1000, and the denominator', () => {
    expect(getAmountIn(2n ** 100n, 2n ** 100n, 2n ** 101n)).toEqual({ ok: false, error: 'Overflow' });
    expect(getAmountIn(2n ** 7n, 2n ** 120n, 2n ** 8n)).toEqual({ ok: false, error: 'Overflow' });
    expect(getAmountIn(1n, 1n, U128_MAX)).toEqual({ ok: false, error: 'Overflow' });
  });
  test('price change is 0 when the output is at or above the fee-free ideal', () => {
    expect(priceImpactBps(1n, 10n ** 20n, 1n, 1n)).toBe(0);
  });
});
