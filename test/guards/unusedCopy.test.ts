// UI-20: every key in COPY is named by a quoted literal in src/ or vite.config.ts (outside en.ts),
// or starts with a prefix that is built at run time. A key nobody reads is text nobody maintains.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { COPY } from '../../src/copy/en.ts';

const ROOT = join(__dirname, '..', '..');
export const COMPUTED_PREFIXES = ['move.state.', 'move.check.', 'route.leg.', 'route.state.', 'review.', 'status.message.', 'status.dir.', 'status.now.', 'status.mode.', 'status.feature.',
  'status.file.unverified.', 'status.release.', 'wallet.error.', 'activity.order.', 'activity.status.', 'activity.type.', 'activity.save.', 'details.amount.', 'nav.', 'activity.import.',
  'err.'];

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !p.endsWith(join('copy', 'en.ts'))) out.push(readFileSync(p, 'utf8'));
  }
  return out;
}
export function unusedKeys(keys: readonly string[], text: string, prefixes: readonly string[] = COMPUTED_PREFIXES): string[] {
  return keys.filter((k) => !prefixes.some((p) => k.startsWith(p)) && !new RegExp(`['"\`]${k.replace(/\./g, '\\.')}['"\`]`).test(text));
}
test('no key of COPY is dead', () => {
  const text = [...sources(join(ROOT, 'src')), readFileSync(join(ROOT, 'vite.config.ts'), 'utf8')].join('\n');
  expect(unusedKeys(Object.keys(COPY), text)).toEqual([]);
});
test('the guard names a planted key and ignores one under a computed prefix', () => {
  expect(unusedKeys(['planted.dead.key', 'move.state.anything', 'used.key'], "t('used.key')")).toEqual(['planted.dead.key']);
});
