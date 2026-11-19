// N6: focusFallback.ts says it is React-free; the hooks live in focusHooks.ts.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import * as rules from '../../src/ui/focusFallback.ts';
import * as hooks from '../../src/ui/focusHooks.ts';

test('focusFallback.ts imports no React and exports no hook', () => {
  expect(readFileSync('src/ui/focusFallback.ts', 'utf8')).not.toMatch(/from 'react'/);
  expect(Object.keys(rules).filter((k) => k.startsWith('use'))).toEqual([]);
});
test('the three hooks are in focusHooks.ts', () => {
  expect(Object.keys(hooks).sort()).toEqual(['useFocusMoveAfterReview', 'useFocusTrackerAfterReview', 'useRescueFocus']);
});
