// scripts/release/lib/node-modules-check.mjs (audit REL-9): the release build
// must not bundle whatever happens to be in node_modules. It compares the
// installed tree (node_modules/.package-lock.json and each package.json) with
// package-lock.json and refuses on any difference.
import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = join(REPO, 'scripts', 'release', 'lib', 'node-modules-check.mjs');
const TMP = mkdtempSync(join(tmpdir(), 'polkapool-nm-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

type Entry = Record<string, unknown>;
const entry = (name: string, version: string, extra: Entry = {}): Entry => ({
  version, resolved: `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-${version}.tgz`, integrity: `sha512-${name}${version}`, ...extra,
});
const LOCK: Record<string, Entry> = {
  'node_modules/react': entry('react', '18.3.1'),
  'node_modules/@scope/pkg': entry('@scope/pkg', '1.2.3', { dev: true }),
  'node_modules/fsevents': entry('fsevents', '2.3.3', { optional: true, os: ['darwin'] }),
};

interface Plant { hidden?: Record<string, Entry> | null; dirVersions?: Record<string, string | null>; lock?: Record<string, Entry> }
let n = 0;
/** A project folder whose installed tree matches LOCK (fsevents absent, as on Linux), with planted differences. */
function project(p: Plant = {}) {
  const dir = join(TMP, `p${n++}`);
  const lock = p.lock ?? LOCK;
  mkdirSync(join(dir, 'node_modules'), { recursive: true });
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': {}, ...lock } }));
  const hidden = p.hidden === undefined ? Object.fromEntries(Object.entries(lock).filter(([, e]) => !e.optional)) : p.hidden;
  if (hidden !== null) writeFileSync(join(dir, 'node_modules', '.package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: hidden }));
  for (const [path, e] of Object.entries(hidden ?? {})) {
    const v = p.dirVersions && path in p.dirVersions ? p.dirVersions[path] : (e.version as string);
    if (v === null) continue;
    mkdirSync(join(dir, path), { recursive: true });
    writeFileSync(join(dir, path, 'package.json'), JSON.stringify({ name: path.replace(/^.*node_modules\//, ''), version: v }));
  }
  return dir;
}
const run = (dir: string) => {
  const r = spawnSync('node', [SCRIPT, dir], { encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};

describe('node-modules-check', () => {
  test('passes when the installed tree matches the lockfile (an optional platform package may be absent)', () => {
    const r = run(project());
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('OK   node-modules');
  });

  test('the repository\'s own installed tree passes', () => {
    const r = run(REPO);
    expect(r.code, r.out).toBe(0);
  });

  test('FAILS when node_modules/.package-lock.json has another version than the lockfile, naming the package', () => {
    const r = run(project({ hidden: { ...LOCK, 'node_modules/react': entry('react', '18.3.0') } }));
    expect(r.code).toBe(1);
    expect(r.out).toContain('FAIL node-modules: node_modules/react is version 18.3.0 in node_modules but 18.3.1 in package-lock.json');
  });

  test('FAILS when the installed package.json carries another version (a hand edit of a package)', () => {
    const r = run(project({ dirVersions: { 'node_modules/react': '18.3.1-patched' } }));
    expect(r.code).toBe(1);
    expect(r.out).toContain('FAIL node-modules: node_modules/react/package.json says 18.3.1-patched but package-lock.json says 18.3.1');
  });

  test('FAILS when the installed integrity or tarball differs', () => {
    const swapped = { ...entry('react', '18.3.1'), integrity: 'sha512-other' };
    const r = run(project({ hidden: { ...LOCK, 'node_modules/react': swapped } }));
    expect(r.code).toBe(1);
    expect(r.out).toContain('FAIL node-modules: node_modules/react integrity differs from package-lock.json');
    const moved = { ...entry('react', '18.3.1'), resolved: 'https://registry.npmjs.org/scheduler/-/scheduler-0.23.2.tgz' };
    const r2 = run(project({ hidden: { ...LOCK, 'node_modules/react': moved } }));
    expect(r2.out).toContain('FAIL node-modules: node_modules/react resolved differs from package-lock.json');
  });

  test('FAILS on a package installed that the lockfile does not list', () => {
    const r = run(project({ hidden: { ...LOCK, 'node_modules/evil': entry('evil', '1.0.0') } }));
    expect(r.code).toBe(1);
    expect(r.out).toContain('FAIL node-modules: node_modules/evil is installed but not in package-lock.json');
  });

  test('FAILS on a locked, non-optional package that is not installed', () => {
    const { 'node_modules/react': _gone, ...rest } = LOCK;
    const r = run(project({ lock: LOCK, hidden: Object.fromEntries(Object.entries(rest).filter(([, e]) => !e.optional)) }));
    expect(r.code).toBe(1);
    expect(r.out).toContain('FAIL node-modules: node_modules/react is in package-lock.json but not installed');
  });

  test('FAILS when a package folder is missing although the hidden lockfile lists it', () => {
    const r = run(project({ dirVersions: { 'node_modules/react': null } }));
    expect(r.code).toBe(1);
    expect(r.out).toContain('FAIL node-modules: node_modules/react/package.json is missing');
  });

  test('FAILS with the fix named when there is no node_modules/.package-lock.json', () => {
    const r = run(project({ hidden: null }));
    expect(r.code).toBe(1);
    expect(r.out).toContain('node_modules/.package-lock.json not found');
    expect(r.out).toContain('npm ci --ignore-scripts');
  });

  test('FAILS when there is no package-lock.json', () => {
    const dir = join(TMP, `p${n++}`);
    mkdirSync(join(dir, 'node_modules'), { recursive: true });
    const r = run(dir);
    expect(r.code).toBe(1);
    expect(r.out).toContain('package-lock.json not found');
  });

  test('the closing line says how to get a trustworthy tree', () => {
    const r = run(project({ hidden: { ...LOCK, 'node_modules/evil': entry('evil', '1.0.0') } }));
    expect(r.out).toContain('Run npm ci --ignore-scripts');
  });
});
