// M10 review M1: the flows must check the price protection the app sends
// against minimums computed OUTSIDE the app, as the reference pool maths is
// (DECISIONS 110). e2e/support/protection.ts states the rule of LLD 6.1 in its
// own words; these cases pin it by hand, and show that a zero minimum or a
// minimum rounded the wrong way is not what the flows will accept.
import { expect, test } from 'vitest';
import { atLeast, atMost } from '../../e2e/support/protection.ts';

test('atLeast: the quote less the protection share, rounded in the person\'s favour (up)', () => {
  expect(atLeast(1_000_000n, 50)).toBe(995_000n);
  expect(atLeast(999n, 50)).toBe(995n); // 994.005 rounds up
  expect(atLeast(1n, 50)).toBe(1n);
  expect(atLeast(0n, 50)).toBe(0n);
  expect(atLeast(12_345n, 0)).toBe(12_345n);
  expect(atLeast(10_000n, 9_999)).toBe(1n);
});

test('atMost: the quote plus the protection share, rounded in the person\'s favour (down)', () => {
  expect(atMost(1_000_000n, 50)).toBe(1_005_000n);
  expect(atMost(999n, 50)).toBe(1_003n); // 1003.995 rounds down
  expect(atMost(1n, 50)).toBe(1n);
  expect(atMost(12_345n, 0)).toBe(12_345n);
});

test('a zero minimum, a floor-rounded minimum and a ceil-rounded maximum all differ from what the flows expect', () => {
  expect(atLeast(999n, 50)).not.toBe(0n);
  expect(atLeast(999n, 50)).not.toBe((999n * 9_950n) / 10_000n);
  expect(atMost(999n, 50)).not.toBe((999n * 10_050n + 9_999n) / 10_000n);
});

test('a protection outside [0, 10000) or a negative quote is refused, so a broken config cannot pass as "no protection"', () => {
  expect(() => atLeast(1n, -1)).toThrow(RangeError);
  expect(() => atLeast(1n, 10_000)).toThrow(RangeError);
  expect(() => atMost(1n, 1.5)).toThrow(RangeError);
  expect(() => atLeast(-1n, 50)).toThrow(RangeError);
});
