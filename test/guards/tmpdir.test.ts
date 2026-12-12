// A TMPDIR that points at a missing or unwritable directory (seen on a Mac:
// verify-live then failed every check with "could not fetch" because mktemp
// printed nothing and every curl wrote to /). Every release and guard script
// now gets its temporary files from scripts/release/lib/tmp.sh, which checks
// what mktemp made, falls back to /tmp with one printed note, and stops with
// one FAIL line naming TMPDIR when nothing can be made. These tests point
// TMPDIR nowhere and break mktemp on purpose; no network is touched.
import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = mkdtempSync(join(tmpdir(), 'polkapool-tmpdir-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));
const NOWHERE = join(TMP, 'no-such-dir');
const A_FILE = join(TMP, 'a-regular-file');
writeFileSync(A_FILE, 'x');
const BROKEN_BIN = join(TMP, 'broken-bin');
mkdirSync(BROKEN_BIN);
writeFileSync(join(BROKEN_BIN, 'mktemp'), '#!/bin/sh\necho "mktemp: mkstemp failed: Permission denied" >&2\nexit 1\n');
chmodSync(join(BROKEN_BIN, 'mktemp'), 0o755);
const LIB = join(REPO, 'scripts/release/lib/tmp.sh');

function makeTmp(kind: 'dir' | 'file', env: Record<string, string | undefined>) {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, ...env })) if (v !== undefined) clean[k] = v;
  const script = `. "${LIB}"; make_tmp OUT label ${kind} polkapool-x || exit 7; echo "PATH_IS=$OUT"; [ -${kind === 'dir' ? 'd' : 'f'} "$OUT" ] && echo KIND_OK; rm -rf "$OUT"`;
  const r = spawnSync('bash', ['-c', script], { encoding: 'utf8', env: clean });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}`, path: /PATH_IS=(.*)/.exec(r.stdout)?.[1] ?? '' };
}

describe('scripts/release/lib/tmp.sh make_tmp', () => {
  test.each(['dir', 'file'] as const)('a writable TMPDIR is used as it is, with no note (%s)', (kind) => {
    const r = makeTmp(kind, { TMPDIR: `${TMP}/` });
    expect(r.code, r.out).toBe(0);
    expect(r.path.startsWith(`${TMP}/polkapool-x.`)).toBe(true);
    expect(r.out).toMatch(/KIND_OK/);
    expect(r.out).not.toMatch(/TMPDIR/);
  });
  test.each(['dir', 'file'] as const)('TMPDIR unset: /tmp, no note (%s)', (kind) => {
    const r = makeTmp(kind, { TMPDIR: undefined });
    expect(r.code, r.out).toBe(0);
    expect(r.path.startsWith('/tmp/polkapool-x.')).toBe(true);
    expect(r.out).not.toMatch(/TMPDIR/);
  });
  test.each([['missing', NOWHERE], ['a regular file', A_FILE]])('TMPDIR %s: one note naming it, then /tmp', (_what, dir) => {
    for (const kind of ['dir', 'file'] as const) {
      const r = makeTmp(kind, { TMPDIR: dir });
      expect(r.code, r.out).toBe(0);
      expect(r.out).toContain(`     label: TMPDIR (${dir}) is not a writable directory; using /tmp instead`);
      expect(r.out.match(/TMPDIR/g)).toHaveLength(1);
      expect(r.path.startsWith('/tmp/polkapool-x.')).toBe(true);
      expect(r.out).toMatch(/KIND_OK/);
    }
  });
  test('nothing can be made: one FAIL line naming TMPDIR and the fix, status 1, the variable left empty', () => {
    const r = makeTmp('dir', { TMPDIR: NOWHERE, PATH: `${BROKEN_BIN}:${process.env.PATH}` });
    expect(r.code).toBe(7);
    expect(r.out).toMatch(new RegExp(`FAIL label: could not create a temporary dir under /tmp \\(TMPDIR is ${NOWHERE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)\\. Set TMPDIR to a writable directory`));
    expect(r.path).toBe('');
    const unset = makeTmp('file', { TMPDIR: undefined, PATH: `${BROKEN_BIN}:${process.env.PATH}` });
    expect(unset.code).toBe(7);
    expect(unset.out).toMatch(/FAIL label: could not create a temporary file under \/tmp \(TMPDIR is not set\)/);
  });
});

describe('every release and guard script takes its temporary files from tmp.sh', () => {
  const scripts = ['scripts/release', 'scripts/guards'].flatMap((d) => readdirSync(join(REPO, d)).filter((f) => f.endsWith('.sh')).map((f) => `${d}/${f}`));
  test('no script calls mktemp itself (comments aside); each that uses make_tmp sources tmp.sh', () => {
    const raw: string[] = [], unsourced: string[] = [];
    for (const s of scripts) {
      const code = readFileSync(join(REPO, s), 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
      if (/\bmktemp\b/.test(code)) raw.push(s);
      if (/\bmake_tmp\b/.test(code) && !/lib\/tmp\.sh/.test(code) && !(s.startsWith('scripts/guards/') && /lib\.sh/.test(code))) unsourced.push(s);
    }
    expect(raw).toEqual([]);
    expect(unsourced).toEqual([]);
    expect(readFileSync(join(REPO, 'scripts/guards/lib.sh'), 'utf8')).toMatch(/\.\.\/release\/lib\/tmp\.sh/);
    for (const s of ['verify-live', 'status-publish', 'ipfs-pack', 'pin-actions', 'tag-release']) expect(readFileSync(join(REPO, `scripts/release/${s}.sh`), 'utf8'), s).toMatch(/make_tmp \w+ [\w-]+ dir /);
  });
  test('tmp.sh is plain bash 3.2 shell (no local -n, no mapfile, no printf -v, no associative arrays)', () => {
    const text = readFileSync(LIB, 'utf8');
    expect(text).not.toMatch(/local -n|mapfile|printf -v|declare -A/);
    expect(statSync(LIB).isFile()).toBe(true);
  });
});

// A guard that cannot write its scratch file must never pass: before the fix,
// `done > ""` failed, the scratch file stayed "empty" and these guards said OK
// on a tree with a planted problem.
const made: string[] = [];
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(TMP, 'tree-'));
  made.push(root);
  for (const [rel, content] of Object.entries(files)) { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), content); }
  return root;
}
function guard(name: string, root: string, env: Record<string, string>) {
  const r = spawnSync('bash', [join(REPO, 'scripts/guards', `${name}.sh`)], { encoding: 'utf8', env: { ...process.env, GUARD_ROOT: root, ...env } });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
}
const GOOD_CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' wss://polkadex-testnet.polkadex.ee; object-src 'none'; base-uri 'none'; form-action 'none'";
const html = (csp: string) => `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${csp}" /><script type="module" crossorigin src="./assets/index-abc.js"></script></head><body></body></html>`;
const goodDist = (js = 'console.log(1)') => ({ 'dist/index.html': html(GOOD_CSP), 'dist/assets/index-abc.js': js });
const EN = readFileSync(join(REPO, 'src/copy/en.ts'), 'utf8');
const CASES: Array<{ name: string; bad: Record<string, string>; good: Record<string, string>; says: RegExp }> = [
  { name: 'banned-words', bad: { 'src/copy/en.ts': EN.replace("'nav.pool': 'Pool',", "'nav.pool': 'Pool slippage',") }, good: { 'src/copy/en.ts': EN }, says: /uses banned word\(s\) "slippage"/ },
  // An inline <script> is the problem the OLD guard missed under a broken TMPDIR: it is found through the scratch file. ('unsafe-inline' in the CSP is
  // caught before the scratch file is used, so planting that would pass on the old guard too and prove nothing.)
  { name: 'csp-present', bad: { 'dist/index.html': html(GOOD_CSP).replace('</head>', '<script>alert(1)</script></head>') }, good: goodDist(), says: /inline or foreign script tag: <script>/ },
  { name: 'no-secrets', bad: { ...goodDist(), 'dist/assets/x.js': 'const e="CLOUDFLARE_API_TOKEN";' }, good: goodDist(), says: /dist\/assets\/x\.js:1 \(secret variable name;/ },
  { name: 'no-test-signer', bad: goodDist('const m = "POLKAPOOL_TEST_SIGNER";'), good: goodDist(), says: /dist\/assets\/index-abc\.js:1:POLKAPOOL_TEST_SIGNER/ },
  { name: 'sdk-confinement', bad: { 'package.json': '{}', 'src/x.ts': "import { IsmpClient } from '@hyperbridge/sdk';\n" }, good: { 'package.json': '{}' }, says: /imports @hyperbridge\/sdk/ },
];

describe('guards with TMPDIR pointing nowhere', () => {
  test.each(CASES)('$name still FAILS on its planted problem, still passes a clean tree, and says it used /tmp', ({ name, bad, good, says }) => {
    const b = guard(name, tree(bad), { TMPDIR: NOWHERE });
    expect(b.code, b.out).toBe(1);
    expect(b.out).toMatch(says);
    expect(b.out).toContain(`     ${name}: TMPDIR (${NOWHERE}) is not a writable directory; using /tmp instead`);
    expect(b.out).not.toMatch(/No such file or directory|ambiguous redirect/);
    const g = guard(name, tree(good), { TMPDIR: NOWHERE });
    expect(g.code, g.out).toBe(0);
    expect(g.out).toMatch(new RegExp(`OK   ${name}:`));
  });
  test.each(CASES)('$name with a mktemp that fails: FAIL naming TMPDIR, never OK', ({ name, good }) => {
    const r = guard(name, tree(good), { TMPDIR: NOWHERE, PATH: `${BROKEN_BIN}:${process.env.PATH}` });
    expect(r.code, r.out).toBe(1);
    expect(r.out).toMatch(new RegExp(`FAIL ${name}: could not create a temporary file under /tmp \\(TMPDIR is `));
    expect(r.out).not.toMatch(/^OK /m);
  });
});

test('the scratch file of a guard is removed afterwards (the fallback in /tmp is cleaned too)', () => {
  const before = new Set(readdirSync('/tmp').filter((f) => f.startsWith('guard.')));
  guard('no-test-signer', tree(goodDist()), { TMPDIR: NOWHERE });
  const left = readdirSync('/tmp').filter((f) => f.startsWith('guard.') && !before.has(f) && existsSync(join('/tmp', f)));
  expect(left).toEqual([]);
});
