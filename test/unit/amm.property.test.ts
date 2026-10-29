// Property tests: every rounding protects the user (LLD 6.1, 9.1).

import { describe, expect, test } from 'vitest';
import { getAmountIn, getAmountOut } from '../../src/core/amm/formula.ts';
import { priceImpactBps } from '../../src/core/amm/impact.ts';
import { maxSold, minReceived, smallestQuoteForMinReceived } from '../../src/core/amm/protection.ts';
import { swapOverflowLimit } from '../../src/core/amm/limits.ts';
import { bigBetween, CASES, mulberry32, SEED } from '../helpers/prng.ts';

const RES_MAX = 10n ** 24n;

function pool(rnd: () => number): [bigint, bigint] {
  return [bigBetween(rnd, 1_000n, RES_MAX), bigBetween(rnd, 1_000n, RES_MAX)];
}

describe('price protection rounds against the user’s exposure', () => {
  test('minReceived: never below (1 - p) of the quote, never above the quote', () => {
    const rnd = mulberry32(SEED + 10);
    for (let i = 0; i < CASES; i++) {
      const q = bigBetween(rnd, 0n, 10n ** 30n);
      const p = Math.floor(rnd() * 501);
      const m = minReceived(q, p);
      expect(m * 10_000n >= q * BigInt(10_000 - p)).toBe(true); // at least (1-p) q
      expect((m - 1n) * 10_000n < q * BigInt(10_000 - p)).toBe(true); // the smallest such
      expect(m <= q).toBe(true);
    }
  });
  test('maxSold: never above (1 + p) of the quote, never below the quote', () => {
    const rnd = mulberry32(SEED + 11);
    for (let i = 0; i < CASES; i++) {
      const q = bigBetween(rnd, 0n, 10n ** 30n);
      const p = Math.floor(rnd() * 501);
      const m = maxSold(q, p);
      expect(m * 10_000n <= q * BigInt(10_000 + p)).toBe(true);
      expect((m + 1n) * 10_000n > q * BigInt(10_000 + p)).toBe(true);
      expect(m >= q).toBe(true);
    }
  });
  test('smallestQuoteForMinReceived is the exact inverse of the ceiling', () => {
    const rnd = mulberry32(SEED + 12);
    for (let i = 0; i < CASES; i++) {
      const target = bigBetween(rnd, 1n, 10n ** 24n);
      const p = Math.floor(rnd() * 501);
      const q = smallestQuoteForMinReceived(target, p);
      expect(minReceived(q, p) >= target).toBe(true);
      expect(minReceived(q - 1n, p) < target).toBe(true);
    }
  });
});

describe('pallet formula invariants', () => {
  test('exact-in never pays out more than the constant-product curve allows, and never the whole reserve', () => {
    const rnd = mulberry32(SEED + 13);
    for (let i = 0; i < CASES; i++) {
      const [rIn, rOut] = pool(rnd);
      const x = bigBetween(rnd, 1n, swapOverflowLimit(rIn, rOut));
      const r = getAmountOut(x, rIn, rOut);
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      expect(r.value < rOut).toBe(true);
      // k does not decrease, even counting the full input (fee stays in the pool)
      expect((rIn + x) * (rOut - r.value) >= rIn * rOut).toBe(true);
    }
  });
  test('exact-out input always buys at least the requested amount', () => {
    const rnd = mulberry32(SEED + 14);
    for (let i = 0; i < CASES; i++) {
      const [rIn, rOut] = pool(rnd);
      const y = bigBetween(rnd, 1n, rOut - 1n);
      const inR = getAmountIn(y, rIn, rOut);
      if (!inR.ok) { expect(inR.error).toBe('Overflow'); continue; }
      const back = getAmountOut(inR.value, rIn, rOut);
      if (!back.ok) { expect(back.error).toBe('Overflow'); continue; }
      expect(back.value >= y).toBe(true);
    }
  });
  test('quotes are monotonic in size', () => {
    const rnd = mulberry32(SEED + 15);
    for (let i = 0; i < CASES; i++) {
      const [rIn, rOut] = pool(rnd);
      const lim = swapOverflowLimit(rIn, rOut);
      const a = bigBetween(rnd, 1n, lim);
      const b = bigBetween(rnd, a, lim);
      const ra = getAmountOut(a, rIn, rOut);
      const rb = getAmountOut(b, rIn, rOut);
      if (ra.ok && rb.ok) expect(rb.value >= ra.value).toBe(true);
    }
  });
  test('price change from the trade is monotonic in size (the bigger trade never shows a smaller figure)', () => {
    const rnd = mulberry32(SEED + 16);
    let checked = 0;
    for (let i = 0; i < CASES; i++) {
      const [rIn, rOut] = pool(rnd);
      const lim = swapOverflowLimit(rIn, rOut);
      const a = bigBetween(rnd, 1n, lim);
      const b = bigBetween(rnd, a, lim);
      const ra = getAmountOut(a, rIn, rOut);
      const rb = getAmountOut(b, rIn, rOut);
      if (!ra.ok || !rb.ok || ra.value === 0n || rb.value === 0n) continue;
      // Floor rounding of tiny outputs adds noise; compare where outputs are large enough to be meaningful.
      if (ra.value < 1_000_000n) continue;
      checked++;
      expect(priceImpactBps(b, rb.value, rIn, rOut) + 1 >= priceImpactBps(a, ra.value, rIn, rOut)).toBe(true);
    }
    expect(checked > CASES / 10).toBe(true);
  });
  test('price change is never negative and never above 100%', () => {
    const rnd = mulberry32(SEED + 17);
    for (let i = 0; i < CASES; i++) {
      const [rIn, rOut] = pool(rnd);
      const x = bigBetween(rnd, 1n, swapOverflowLimit(rIn, rOut));
      const r = getAmountOut(x, rIn, rOut);
      if (!r.ok) continue;
      const bps = priceImpactBps(x, r.value, rIn, rOut);
      expect(bps >= 0 && bps <= 10_000).toBe(true);
    }
  });
});
