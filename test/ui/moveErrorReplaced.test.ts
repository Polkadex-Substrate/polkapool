// N3: a "proceeds too small" notice is replaced, not stacked, by the next failure.
import { expect, test } from 'vitest';
import { moveSetup } from '../helpers/moveSetup.ts';

test('move.smallProceeds, then a review failing with move.amountInvalid, shows only the second', async () => {
  const f = moveSetup();
  f.c.setError('move.smallProceeds');
  expect(f.c.getSnapshot().error).toBe('move.smallProceeds');
  f.c.setForm({ direction: 'out', text: 'not a number' });
  await f.c.review();
  const s = f.c.getSnapshot();
  expect(s.error).toBe('move.amountInvalid'); expect(s.errorVars).toBeNull();
  expect(s.review).toBeNull();
  f.c.stop();
});
