import { expect, test } from 'vitest';
import { InvariantError, must, mustAmount } from '../../src/core/errors/invariant.ts';

test('must returns present values and throws a named error for missing ones', () => {
  expect(must(0, 'zero')).toBe(0); expect(must('', 'empty')).toBe('');
  expect(() => must(null, 'head')).toThrow(InvariantError);
  expect(() => must(undefined, 'read')).toThrow('Missing read');
});
test('mustAmount accepts only a bigint', () => {
  expect(mustAmount(5n, 'fee')).toBe(5n);
  for (const v of [null, undefined, 'failed', 5]) expect(() => mustAmount(v, 'fee')).toThrow(InvariantError);
  try { mustAmount(null, 'fee'); } catch (e) { expect((e as InvariantError).what).toBe('fee'); expect((e as Error).name).toBe('InvariantError'); }
});
