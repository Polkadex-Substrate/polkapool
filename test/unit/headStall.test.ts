// Audit MON-20: Confirm calls the head stream stalled after five block times of
// silence, measured from the network's own block time, not an assumed 6 s.
import { expect, test } from 'vitest';
import { HEAD_STALL_BLOCKS, headStallMs, headStalled } from '../../src/core/swap/confirmNotice.ts';

test('five block times: 60 s at 12 s blocks, 30 s at 6 s', () => {
  expect(HEAD_STALL_BLOCKS).toBe(5);
  expect(headStallMs(12_000)).toBe(60_000);
  expect(headStallMs(6_000)).toBe(30_000);
});
test('two missed heads at 12 s blocks are not a stall; past five block times they are', () => {
  expect(headStalled(0, 45_000, 12_000)).toBe(false);
  expect(headStalled(0, 60_000, 12_000)).toBe(false);
  expect(headStalled(0, 60_001, 12_000)).toBe(true);
  expect(headStalled(0, 30_001, 6_000)).toBe(true);
});
