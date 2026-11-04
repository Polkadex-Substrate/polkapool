import { describe, expect, test } from 'vitest';
import { roundDownForDestination, smallestMove } from '../../src/core/bridge/amount.ts';

describe('outbound amounts rounded down to the receiving decimals (FR-B10)', () => {
  test('drops only what the receiving network cannot hold, and says how much', () => {
    expect(roundDownForDestination(1_000_000_123_456n, 12, 6)).toEqual({ sent: 1_000_000_000_000n, received: 1_000_000n, dropped: 123_456n });
    expect(roundDownForDestination(1_999_999_999_999n, 12, 6)).toEqual({ sent: 1_999_999_000_000n, received: 1_999_999n, dropped: 999_999n });
    expect(roundDownForDestination(5n, 6, 6)).toEqual({ sent: 5n, received: 5n, dropped: 0n });
    expect(roundDownForDestination(5n, 6, 18)).toEqual({ sent: 5n, received: 5_000_000_000_000n, dropped: 0n });
  });
  test('an amount that rounds to nothing is refused, never sent as zero', () => {
    expect(() => roundDownForDestination(999_999n, 12, 6)).toThrow('zero');
    expect(() => roundDownForDestination(1n, 12, 6)).toThrow('zero');
  });
  test('invalid amounts and decimals are refused', () => {
    for (const v of [0n, -1n, 1n << 128n]) expect(() => roundDownForDestination(v, 12, 6)).toThrow('amount');
    for (const d of [-1, 31, 1.5, NaN]) expect(() => roundDownForDestination(1n, d, 6)).toThrow('decimals');
    expect(() => roundDownForDestination((1n << 128n) - 1n, 0, 30)).toThrow('amount');
  });
  test('the smallest movable amount is one unit of the receiving network, in sending units', () => {
    expect(smallestMove(12, 6)).toBe(1_000_000n);
    expect(smallestMove(6, 6)).toBe(1n);
    expect(smallestMove(6, 18)).toBe(1n);
    expect(() => smallestMove(6, 31)).toThrow('decimals');
  });
});
