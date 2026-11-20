// Property test for largestInputForOut (PR 76 follow-up 3): for random
// reserves and caps, the input it returns never yields more than the cap and
// input + 1 does (or no longer computes: u128 Overflow). A seeded generator
// (no new dependency), so a failure repeats with the same seed.

import { describe, expect, test } from 'vitest';
import { getAmountOut } from '../../src/core/amm/formula.ts';
import { largestInputForOut, poolOutLimit, swapOverflowLimit } from '../../src/core/amm/limits.ts';
import { U128_MAX } from '../../src/core/amounts/rounding.ts';

// mulberry32: small, well known, seeded.
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// A bigint with a random bit length from 1 to maxBits (log-uniform, so tiny and huge pools both occur), at least 1.
function big(r: () => number, maxBits: number): bigint {
  const bits = 1 + Math.floor(r() * maxBits);
  let v = 0n;
  for (let i = 0; i < bits; i += 16) v = (v << 16n) | BigInt(Math.floor(r() * 65536));
  v &= (1n << BigInt(bits)) - 1n;
  return v === 0n ? 1n : v;
}
const outOf = (x: bigint, rIn: bigint, rOut: bigint): bigint | null => {
  const r = getAmountOut(x, rIn, rOut);
  return r.ok ? r.value : null; // null = the pallet's Overflow
};

/** The two halves of the property, for one (cap, reserves). */
function holds(cap: bigint, rIn: bigint, rOut: bigint): void {
  const x = largestInputForOut(cap, rIn, rOut);
  const here = outOf(x, rIn, rOut);
  expect(here, `x=${x} must still compute (cap ${cap}, ${rIn}, ${rOut})`).not.toBeNull();
  expect(here as bigint <= cap, `x=${x} yields ${here} over the cap ${cap} (${rIn}, ${rOut})`).toBe(true);
  const next = outOf(x + 1n, rIn, rOut);
  expect(next === null || next > cap, `x+1=${x + 1n} yields ${next}, not over the cap ${cap} (${rIn}, ${rOut})`).toBe(true);
}

describe('largestInputForOut (property, seeded)', () => {
  test('random reserves and caps: the answer never yields more than the cap and one more does', () => {
    const r = rng(0x5eed76);
    for (let i = 0; i < 400; i++) {
      const rIn = big(r, 90), rOut = big(r, 90);
      const cap = r() < 0.5 ? big(r, 91) : (rOut * BigInt(Math.floor(r() * 1000))) / 1000n;
      holds(cap, rIn, rOut);
    }
  });

  test('the pool minimum (ED) boundary: cap = reserveOut - ED, one either side, zero, and the whole reserve', () => {
    const r = rng(0xed0001);
    for (let i = 0; i < 150; i++) {
      const rIn = big(r, 80);
      const ed = 1n + BigInt(Math.floor(r() * 5));
      const rOut = ed + big(r, 80);
      const cap = poolOutLimit(rOut, ed);
      expect(cap).toBe(rOut - ed);
      for (const c of [cap, cap + 1n, cap - 1n, 0n, rOut, rOut + 1n]) if (c >= 0n) holds(c, rIn, rOut);
    }
    expect(poolOutLimit(3n, 5n)).toBe(0n); // a pool below its minimum can pay nothing
    holds(poolOutLimit(3n, 5n), 1_000n, 3n);
  });

  test('a cap no input can reach returns the overflow bound, and one more overflows', () => {
    // Cap at or above the reserve is unreachable: the output is always below reserveOut.
    const rIn = 10n ** 18n, rOut = 10n ** 18n;
    const x = largestInputForOut(rOut, rIn, rOut);
    expect(x).toBe(swapOverflowLimit(rIn, rOut));
    expect(outOf(x, rIn, rOut)).not.toBeNull();
    expect(outOf(x + 1n, rIn, rOut)).toBeNull();
    holds(U128_MAX, rIn, rOut);
  });

  test('cap 0: the largest input that still gives nothing (rounds down to 0 out)', () => {
    holds(0n, 10n ** 12n, 5n);
    expect(outOf(largestInputForOut(0n, 10n ** 12n, 5n), 10n ** 12n, 5n)).toBe(0n);
  });
});
