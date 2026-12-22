// The Node floor (the lowest version package.json engines.node admits) must
// install every locked package: `.npmrc` has engine-strict, so `npm ci` stops
// with EBADENGINE on a package whose engines.node the running Node does not
// satisfy. Node 22.10 and 22.11 were refused that way (vitest 5.1.0 needs
// ^22.12.0, @axe-core/playwright 4.14.0 needs >=22.12.0) while every document
// said 22.10 was enough. npm skips an optional package on a mismatch instead
// of stopping, so those are left out (DECISIONS 255).
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const json = (f: string): unknown => JSON.parse(readFileSync(join(REPO, f), 'utf8'));
const PKG = json('package.json') as { engines: { node: string } };
type Locked = { version?: string; optional?: boolean; engines?: { node?: string } };
const LOCK = json('package-lock.json') as { packages: Record<string, Locked> };

type Version = readonly [number, number, number];
type Bound = { lo?: Version; hi?: Version };

/** "22", "22.12" or "22.12.0"; a missing part is 0, as npm reads it in a range. */
function version(v: string): Version {
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(v);
  if (!m) throw new Error(`unsupported version "${v}"`);
  return [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)];
}
const cmp = (a: Version, b: Version): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** One comparator of the forms the lockfile uses (>=v, <v, ^v); any other form throws, so it fails here first. */
function bound(part: string): Bound {
  const m = /^(>=|<|\^)(.+)$/.exec(part);
  if (!m) throw new Error(`unsupported range part "${part}"`);
  const v = version(m[2]!);
  if (m[1] === '>=') return { lo: v };
  if (m[1] === '<') return { hi: v };
  return { lo: v, hi: v[0] > 0 ? [v[0] + 1, 0, 0] : v[1] > 0 ? [0, v[1] + 1, 0] : [0, 0, v[2] + 1] };
}
/** A range as its `||` alternatives, each the comparators it needs all of. */
const alternatives = (range: string): Bound[][] =>
  range.split('||').map((alt) => alt.trim().replace(/(>=|<|\^)\s+/g, '$1').split(/\s+/).map(bound));
const satisfies = (v: Version, range: string): boolean =>
  alternatives(range).some((all) => all.every((b) => (!b.lo || cmp(v, b.lo) >= 0) && (!b.hi || cmp(v, b.hi) < 0)));
/** The lowest version a range admits: the highest lower bound of each alternative, then the lowest of those. */
const floor = (range: string): Version => alternatives(range)
  .map((all) => all.reduce<Version>((lo, b) => (b.lo && cmp(b.lo, lo) > 0 ? b.lo : lo), [0, 0, 0]))
  .reduce((a, b) => (cmp(a, b) <= 0 ? a : b));

describe('the range reader knows the forms the lockfile uses', () => {
  test.each<[string, string, boolean]>([
    ['22.12.0', '^22.12.0 || ^24.0.0 || >=26.0.0', true],
    ['22.11.9', '^22.12.0 || ^24.0.0 || >=26.0.0', false],
    ['23.0.0', '^22.12.0 || ^24.0.0 || >=26.0.0', false],
    ['22.11.0', '>=22.12.0', false],
    ['22.12.0', '>= 12', true],
    ['22.12.0', '^12.20 || >= 14.13', true],
    ['13.5.0', '^10 || ^12 || ^13.7 || ^14 || >=15.0.1', false],
    ['0.12.9', '^0.12', true],
    ['0.13.0', '^0.12', false],
    ['22.99.0', '>=22.12.0 <23', true],
    ['23.0.0', '>=22.12.0 <23', false],
  ])('%s against %s: %s', (v, range, want) => {
    expect(satisfies(version(v), range)).toBe(want);
  });
  test('a form it does not know fails instead of passing quietly', () => {
    for (const range of ['22.x', '~22.12.0', '*', '>22', '<=23', '22.12.0 - 23', '', 'v22']) expect(() => satisfies([22, 12, 0], range), range).toThrow(/unsupported/);
  });
  test('the floor is the lowest version a range admits', () => {
    expect(floor('>=22.12.0 <23')).toEqual([22, 12, 0]);
    expect(floor('^20.9.0 || >=22')).toEqual([20, 9, 0]);
    expect(floor('<23')).toEqual([0, 0, 0]);
  });
});

describe('every package npm ci installs runs on the Node floor (engine-strict)', () => {
  const FLOOR = floor(PKG.engines.node);
  test('engines.node admits its own floor', () => {
    expect(satisfies(FLOOR, PKG.engines.node)).toBe(true);
  });
  test('no locked package that is not optional needs a newer Node than the floor', () => {
    const refused = Object.entries(LOCK.packages)
      .filter(([path, p]) => path !== '' && !p.optional && p.engines?.node !== undefined && !satisfies(FLOOR, p.engines.node))
      .map(([path, p]) => `${path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length)}@${p.version} needs node ${p.engines!.node}`);
    expect(refused, `floor ${FLOOR.join('.')}`).toEqual([]);
  });
  test('the check reads the real lockfile: many packages state engines.node', () => {
    expect(Object.values(LOCK.packages).filter((p) => p.engines?.node !== undefined).length).toBeGreaterThan(100);
  });
});

test('every locked semver 6 copy meets the build tool floor', () => {
  for (const [path, entry] of Object.entries(LOCK.packages)) {
    if (!path.endsWith('/node_modules/semver') && path !== 'node_modules/semver') continue;
    const locked = version(entry.version!);
    if (locked[0] === 6) expect(cmp(locked, [6, 3, 2]), path).toBeGreaterThanOrEqual(0);
  }
});
