import { describe, expect, test } from 'vitest';
import {
  checkConsistency, deviationBps, deviationVerdict, isSignable, isStale, localQuote, worseThanReviewed,
} from '../../src/core/quotes/quotes.ts';
import { DEFAULT_LIMITS } from '../../src/config/limits.ts';

const L = DEFAULT_LIMITS;

describe('staleness (FR-S1)', () => {
  test('older than one block or 15 s is stale', () => {
    expect(isStale({ atBlock: 100, fetchedAtMs: 0 }, 100, 1000, L)).toBe(false);
    expect(isStale({ atBlock: 100, fetchedAtMs: 0 }, 101, 1000, L)).toBe(false);
    expect(isStale({ atBlock: 100, fetchedAtMs: 0 }, 102, 1000, L)).toBe(true);
    expect(isStale({ atBlock: 100, fetchedAtMs: 0 }, 100, 15_001, L)).toBe(true);
    expect(isStale({ atBlock: 100, fetchedAtMs: 5000 }, 100, 1000, L)).toBe(true); // clock went backwards
  });
  test('only a quote at the current head may be signed', () => {
    expect(isSignable({ atBlock: 100, fetchedAtMs: 0 }, 100, 10, L)).toBe(true);
    expect(isSignable({ atBlock: 100, fetchedAtMs: 0 }, 101, 10, L)).toBe(false);
  });
});

describe('consistency: runtime API vs local recompute at the same block', () => {
  test('equal to the base unit is a match (TSI swap 1)', () => {
    const local = localQuote('exactIn', 10_000_000_000_000n, 2_222_222_222_222_222n, 400_000_000n);
    expect(checkConsistency(1_786_584n, local)).toBe('match');
    expect(checkConsistency(1_786_585n, local)).toBe('mismatch');
    expect(checkConsistency(null, local)).toBe('mismatch');
  });
  test('exact out (TSI swap 2) and both-none', () => {
    const local = localQuote('exactOut', 5_000_000_000_000n, 398_213_416n, 2_232_222_222_222_222n);
    expect(checkConsistency(896_659n, local)).toBe('match');
    const none = localQuote('exactOut', 10n, 1n, 10n); // AmountOutTooHigh
    expect(checkConsistency(null, none)).toBe('match');
    expect(checkConsistency(5n, none)).toBe('mismatch');
  });
});

describe('deviation guard (LLD 3.5a)', () => {
  test('bps between mid prices, rounded up', () => {
    expect(deviationBps(100n, 100n, 100n, 100n)).toBe(0);
    expect(deviationBps(100n, 102n, 100n, 100n)).toBe(200);
    expect(deviationBps(100n, 98n, 100n, 100n)).toBe(200);
    expect(deviationBps(3n, 1n, 1n, 1n)).toBe(6667);
    expect(() => deviationBps(0n, 1n, 1n, 1n)).toThrow(RangeError);
  });
  test('verdicts at 2% and 5%', () => {
    expect(deviationVerdict(199, L.deviationReviewBps, L.deviationRefuseBps)).toBe('ok');
    expect(deviationVerdict(200, L.deviationReviewBps, L.deviationRefuseBps)).toBe('review');
    expect(deviationVerdict(499, L.deviationReviewBps, L.deviationRefuseBps)).toBe('review');
    expect(deviationVerdict(500, L.deviationReviewBps, L.deviationRefuseBps)).toBe('refuse');
  });
  test('re-review when the pre-sign quote is worse by more than 0.1%', () => {
    expect(worseThanReviewed('exactIn', 1_000_000n, 999_000n, 10)).toBe(false);
    expect(worseThanReviewed('exactIn', 1_000_000n, 998_999n, 10)).toBe(true);
    expect(worseThanReviewed('exactIn', 1_000_000n, 1_100_000n, 10)).toBe(false);
    expect(worseThanReviewed('exactOut', 1_000_000n, 1_001_000n, 10)).toBe(false);
    expect(worseThanReviewed('exactOut', 1_000_000n, 1_001_001n, 10)).toBe(true);
  });
});
