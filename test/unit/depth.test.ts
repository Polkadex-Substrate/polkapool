// FR-P3: how big a PDEX sale moves the price by 1%, 2% and 5%. Integer maths
// only; checked against the swap formula and the existing price-change figure.

import { describe, expect, test } from 'vitest';
import { getAmountOut } from '../../src/core/amm/formula.ts';
import { priceImpactBps, sellSizeForImpactBps } from '../../src/core/amm/impact.ts';
import { DEPTH_BPS, depthView } from '../../src/core/pool/depth.ts';

const P = 10n ** 12n;
const U = 10n ** 6n;
const reserves: Array<[bigint, bigint]> = [[1_000_000n * P, 150_000n * U], [5_000n * P, 700n * U], [123_456_789n * P, 42_000_000n * U]];

function impactOf(x: bigint, rin: bigint, rout: bigint): number {
  const out = getAmountOut(x, rin, rout);
  if (!out.ok) throw new Error('quote failed');
  return priceImpactBps(x, out.value, rin, rout);
}

describe('sellSizeForImpactBps', () => {
  test('has a closed form: x = bps * 1000 * R / (997 * (10000 - bps)), rounded down', () => {
    expect(sellSizeForImpactBps(1_000_000n * P, 100)).toBe((100n * 1000n * 1_000_000n * P) / (997n * 9900n));
    expect(sellSizeForImpactBps(1000n, 500)).toBe((500n * 1000n * 1000n) / (997n * 9500n));
    expect(sellSizeForImpactBps(1n, 100)).toBe(0n);
  });
  test.each(reserves)('selling that much through the swap formula moves the price by the target (reserve %s)', (rin, rout) => {
    for (const bps of DEPTH_BPS) {
      const x = sellSizeForImpactBps(rin, bps);
      const got = impactOf(x, rin, rout);
      expect(got).toBeGreaterThanOrEqual(bps - 1);
      expect(got).toBeLessThanOrEqual(bps + 1);
      // One more whole token of input overshoots or reaches the target: x is the largest size at or under it.
      expect(impactOf(x + rin / 1000n + 1n, rin, rout)).toBeGreaterThanOrEqual(bps);
    }
  });
  test('grows with the target', () => {
    const [a, b, c] = DEPTH_BPS.map((bps) => sellSizeForImpactBps(10n ** 18n, bps)) as [bigint, bigint, bigint];
    expect(a < b && b < c).toBe(true);
  });
  test('refuses reserves and targets outside the formula', () => {
    expect(() => sellSizeForImpactBps(0n, 100)).toThrow(RangeError);
    expect(() => sellSizeForImpactBps(-1n, 100)).toThrow(RangeError);
    for (const bad of [0, -5, 10_000, 12_000, 1.5, Number.NaN]) expect(() => sellSizeForImpactBps(1000n, bad)).toThrow(RangeError);
  });
});

describe('depthView (the three states of FR-G5, plus loading)', () => {
  const state = { reservePdex: 1_000_000n * P, reserveUsdt: 150_000n * U, lpSupply: 5n };
  test('1%, 2% and 5%', () => {
    expect(DEPTH_BPS).toEqual([100, 200, 500]);
    const v = depthView({ pool: 'ok', state, headKnown: true });
    expect(v).toEqual({ kind: 'value', rows: DEPTH_BPS.map((bps) => ({ bps, amountPdex: sellSizeForImpactBps(state.reservePdex, bps) })) });
  });
  test('no pool read yet: loading; a read that gave nothing: unknown', () => {
    expect(depthView({ pool: 'unknown', state: null, headKnown: false })).toEqual({ kind: 'loading' });
    expect(depthView({ pool: 'unknown', state: null, headKnown: true })).toEqual({ kind: 'unknown' });
  });
  test('no pool or an empty pool: none, never a number', () => {
    expect(depthView({ pool: 'none', state: null, headKnown: true })).toEqual({ kind: 'none' });
    expect(depthView({ pool: 'empty', state: { ...state, reserveUsdt: 0n }, headKnown: true })).toEqual({ kind: 'none' });
  });
  test('an ok pool whose state is missing is unknown', () => {
    expect(depthView({ pool: 'ok', state: null, headKnown: true })).toEqual({ kind: 'unknown' });
  });
});
