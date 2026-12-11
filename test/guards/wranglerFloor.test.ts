// The wrangler of every deploy is 4.156.2 or later (DECISIONS 281, issue 165): the Mac's (package.json and
// package-lock.json) and the GitHub deploy job's (scripts/release/deploy-tools, DECISIONS 271).
// When a Worker was last changed in the Cloudflare dashboard, `wrangler deploy` first reads its settings to compare
// them with wrangler.jsonc, and if one of those reads fails the deploy stops with "Unable to fetch bindings, routes,
// or services metadata from the dashboard". Up to 4.156.1 the reads always include the Worker's routes. From 4.156.2
// wrangler reads routes only when the configuration has routes that are not Custom Domains, and both networks have
// Custom Domains only. The testnet deploy stopped that way on 4.153.0. A newer wrangler passes here, a downgrade
// below 4.156.2 fails.
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
type Version = readonly [number, number, number];
const FLOOR: Version = [4, 156, 2];

/** An exact x.y.z version. A range, a tag, a prerelease or no value throws, so it fails here instead of passing. */
function version(v: unknown): Version {
  const m = typeof v === 'string' ? /^(\d+)\.(\d+)\.(\d+)$/.exec(v) : null;
  if (!m) throw new Error(`not an exact x.y.z version: ${JSON.stringify(v)}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}
const atLeast = (v: Version, floor: Version): boolean => (v[0] - floor[0] || v[1] - floor[1] || v[2] - floor[2]) >= 0;
/** The value at `path` inside the JSON file `file` of the repository, or undefined. */
const valueAt = (file: string, path: readonly string[]): unknown => path.reduce<unknown>(
  (o, k) => (o !== null && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined),
  JSON.parse(readFileSync(join(REPO, file), 'utf8')) as unknown,
);

describe('the version reader', () => {
  test.each<[string, boolean]>([
    ['4.156.2', true],
    ['4.166.0', true],
    ['4.200.0', true],
    ['5.0.0', true],
    ['4.156.1', false],
    ['4.153.0', false],
    ['3.999.999', false],
  ])('%s is 4.156.2 or later: %s', (v, want) => {
    expect(atLeast(version(v), FLOOR)).toBe(want);
  });
  test('a range, a tag, a prerelease or no value is refused, not read as a version', () => {
    for (const v of ['^4.166.0', '4.166', 'latest', '4.166.0-beta.1', '', undefined]) expect(() => version(v), String(v)).toThrow(/not an exact x\.y\.z version/);
  });
});

describe('every deploy runs a wrangler that reads no routes for a deploy with Custom Domains only (issue 165)', () => {
  test.each<[string, string, readonly string[]]>([
    ['the Mac deploy, package.json', 'package.json', ['devDependencies', 'wrangler']],
    ['the Mac deploy, package-lock.json', 'package-lock.json', ['packages', 'node_modules/wrangler', 'version']],
    ['the GitHub deploy job, scripts/release/deploy-tools/package.json', 'scripts/release/deploy-tools/package.json', ['dependencies', 'wrangler']],
    ['the GitHub deploy job, scripts/release/deploy-tools/package-lock.json', 'scripts/release/deploy-tools/package-lock.json', ['packages', 'node_modules/wrangler', 'version']],
  ])('%s: wrangler is 4.156.2 or later', (_where, file, path) => {
    const v = valueAt(file, path);
    expect(atLeast(version(v), FLOOR), `${file}: wrangler ${String(v)}`).toBe(true);
  });
});
