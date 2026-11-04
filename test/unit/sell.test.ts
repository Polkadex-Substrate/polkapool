import { describe, expect, test } from 'vitest';
import { planSell, sellLeftover } from '../../src/core/bridge/sell.ts';
import { minReceived } from '../../src/core/amm/protection.ts';

describe('sell as one approval: what is sent and what stays (FR-R4)', () => {
  test('sends the minimum after price protection, less the move fee and the kept wallet minimum; the rest stays on Polkadex', () => {
    expect(planSell(975_000_000n, 50, 100n, 0n, 6, 6)).toEqual({ minOut: 970_125_000n, send: 970_124_900n, arrives: 970_124_900n, leftover: 4_875_000n });
    expect(planSell(975_000_000n, 50, 100n, 1n, 6, 6)).toEqual({ minOut: 970_125_000n, send: 970_124_899n, arrives: 970_124_899n, leftover: 4_875_001n });
  });
  test('the minimum rounds against the user (up), the amount sent rounds down to what Ethereum holds', () => {
    const quote = 975_000_000_123_456n, minOut = minReceived(quote, 50);
    const p = planSell(quote, 50, 0n, 0n, 12, 6);
    expect(p.minOut).toBe(minOut);
    expect(p.send % 1_000_000n).toBe(0n); expect(p.send).toBeLessThanOrEqual(minOut); expect(minOut - p.send).toBeLessThan(1_000_000n);
    expect(p.arrives).toBe(p.send / 1_000_000n); expect(p.leftover).toBe(quote - p.send);
  });
  test('zero protection sends the whole quote less the fee', () => {
    expect(planSell(1000n, 0, 10n, 0n, 6, 6)).toEqual({ minOut: 1000n, send: 990n, arrives: 990n, leftover: 0n });
  });
  test('a sale whose minimum does not cover the fee, or rounds to nothing, is refused', () => {
    expect(() => planSell(100n, 0, 100n, 0n, 6, 6)).toThrow('zero');
    expect(() => planSell(101n, 0, 100n, 1n, 6, 6)).toThrow('zero');
    expect(() => planSell(999_999n, 0, 0n, 0n, 12, 6)).toThrow('zero');
    expect(() => planSell(0n, 50, 0n, 0n, 6, 6)).toThrow('zero');
  });
  test('the leftover comes from the executed amount; an impossible negative is unknown, not zero', () => {
    expect(sellLeftover(1000n, 900n, 50n)).toBe(50n);
    expect(sellLeftover(950n, 900n, 50n)).toBe(0n);
    expect(sellLeftover(940n, 900n, 50n)).toBeNull();
  });
});
