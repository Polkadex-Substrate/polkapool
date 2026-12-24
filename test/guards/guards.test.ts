// Every guard is proved FAILING on a deliberately broken tree, with a readable
// message that names the file and the reason, before it is trusted; then
// proved passing. A guard that has never been seen failing proves nothing.
// Broken trees are built in a temp dir, never committed.

import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const made: string[] = [];

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'polkapool-guard-'));
  made.push(root);
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  return root;
}

function run(guard: string, root?: string, env: Record<string, string> = {}): { code: number; out: string } {
  const r = spawnSync('bash', [join(REPO, 'scripts/guards', `${guard}.sh`)], {
    encoding: 'utf8',
    env: { ...process.env, ...(root ? { GUARD_ROOT: root } : {}), ...env },
  });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
}

let builtRoot: string | undefined;
/** A real production build in a temp dir (never the repo's dist, which a clean clone does not have). */
function realBuild(): string {
  if (builtRoot) return builtRoot;
  const root = mkdtempSync(join(tmpdir(), 'polkapool-realbuild-'));
  made.push(root);
  const dist = join(root, 'dist');
  const vite = join(REPO, 'node_modules/vite/bin/vite.js');
  const env = { ...process.env, NODE_ENV: 'production', DIST_DIR: dist };
  const b = spawnSync('node', [vite, 'build', '--mode', 'production', '--outDir', dist, '--emptyOutDir'], { cwd: REPO, encoding: 'utf8', env });
  expect(b.status, b.stdout + b.stderr).toBe(0);
  const p = spawnSync('node', ['--no-warnings', '--experimental-strip-types', join(REPO, 'scripts/release/postbuild.mjs')], { cwd: REPO, encoding: 'utf8', env });
  expect(p.status, p.stdout + p.stderr).toBe(0);
  for (const f of ['worker/index.ts', 'worker/notFound.ts', 'wrangler.jsonc']) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    copyFileSync(join(REPO, f), join(root, f));
  }
  builtRoot = root;
  return root;
}

afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

const GOOD_CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' wss://polkadex-testnet.polkadex.ee; object-src 'none'; base-uri 'none'; form-action 'none'";
const html = (csp: string | null, extraHead = '') => `<!doctype html><html><head>${csp === null ? '' : `<meta http-equiv="Content-Security-Policy" content="${csp}" />`}${extraHead}<script type="module" crossorigin src="./assets/index-abc.js"></script></head><body></body></html>`;
const goodDist = (js = 'console.log(1)') => ({ 'dist/index.html': html(GOOD_CSP), 'dist/assets/index-abc.js': js });
const EN = readFileSync(join(REPO, 'src/copy/en.ts'), 'utf8');
// Built from code points so this file itself stays dash-free for the dashes guard.
const EM = String.fromCharCode(0x2014);
const EN_DASH = String.fromCharCode(0x2013);

describe('guard batching on built files (#304)', () => {
  // Count processes independently of machine load. Adding rows to one file should
  // not start more grep or cut commands, including on the reporting path.
  function measured(guard: string, files: Record<string, string>, expected: number) {
    const bin = tree({ calls: '' });
    for (const cmd of ['grep', 'cut']) {
      const file = join(bin, cmd);
      writeFileSync(file, `#!/bin/sh\necho x >> "$CALLS"\nPATH="$ORIGINAL_PATH" exec ${cmd} "$@"\n`);
      chmodSync(file, 0o755);
    }
    const result = run(guard, tree(files), {
      PATH: `${bin}:${process.env.PATH}`, ORIGINAL_PATH: process.env.PATH!, CALLS: join(bin, 'calls'),
    });
    expect(result.code, result.out).toBe(expected);
    return readFileSync(join(bin, 'calls'), 'utf8').length;
  }

  for (const [guard, fixture, code] of [
    ['keyed-url', (n: number) => goodDist('"https://public.example/rpc"\n'.repeat(n)), 0],
    ['csp-present', (n: number) => ({ 'dist/index.html': html(GOOD_CSP.replace('connect-src', 'connect-src' + ' https://public.example'.repeat(n))) }), 0],
    ['no-test-signer', (n: number) => goodDist('POLKAPOOL_TEST_SIGNER\n'.repeat(n)), 1],
    ['no-secrets', (n: number) => goodDist(('ghp_' + 'a'.repeat(36) + '\n').repeat(n)), 1],
  ] as const) {
    test(`${guard} starts no extra tools per URL or matching line`, () => {
      expect(measured(guard, fixture(12), code)).toBe(measured(guard, fixture(1), code));
    });
  }

  test('keyed-url scans the real build with its registry-heavy SBOM in under ten seconds', () => {
    const root = realBuild();
    expect(readFileSync(join(root, 'dist/sbom.cdx.json'), 'utf8')).toContain('https://registry.npmjs.org/');
    const start = performance.now();
    const result = run('keyed-url', root);
    expect(result.code, result.out).toBe(0);
    expect(performance.now() - start).toBeLessThan(10_000);
  });

  test('keyed-url checks every URL on a line, skips marked test lines only and redacts credentials', () => {
    const line = 'https://public.example/ "wss://user:hide-me@rpc.example/" https://rpc.example/?token=example';
    const result = run('keyed-url', tree({
      'test/example.ts': line + ' // keyed-url: fixture\n' + line,
      'src/example.ts': line + ' // keyed-url: fixture',
    }));
    expect(result.code).toBe(1);
    expect(result.out).not.toContain('hide-me');
    expect(result.out).not.toContain('test/example.ts:1:');
    for (const at of ['test/example.ts:2:', 'src/example.ts:1:']) {
      expect(result.out).toContain(at + ' wss://<credentials>@rpc.example/');
      expect(result.out).toContain(at + ' https://rpc.example/?token=example');
    }
  });

  test('no-test-signer still reports a marker if cut cannot run', () => {
    const bin = tree({ cut: '#!/bin/sh\nexit 2\n' });
    chmodSync(join(bin, 'cut'), 0o755);
    const result = run('no-test-signer', tree(goodDist('POLKAPOOL_TEST_SIGNER')), { PATH: `${bin}:${process.env.PATH}` });
    expect(result.code).toBe(1);
    expect(result.out).toContain('dist/assets/index-abc.js:1:POLKAPOOL_TEST_SIGNER');
  });

  test('keyed-url fails closed if the scanner cannot run', () => {
    const bin = tree({ node: '#!/bin/sh\nexit 2\n' });
    chmodSync(join(bin, 'node'), 0o755);
    const result = run('keyed-url', tree(goodDist()), { PATH: `${bin}:${process.env.PATH}` });
    expect(result.code).toBe(1);
    expect(result.out).toContain('could not scan');
  });
});

describe('keyed-url', () => {
  test('FAILS on a keyed URL and a dead vendor, naming file and line', () => {
    const r = run('keyed-url', tree({
      'src/a.ts': "export const u = 'wss://lb.drpc.org/ogws?network=eth&dkey=0123456789abcdef0123456789abcdef';\n",
      'src/b.ts': "\nexport const d = 'wss://polkadex.api.onfinality.io/public-ws';\n",
      'src/c.ts': "export const k = 'https://eth-mainnet.g.alchemy.com/v2/abcdefghijklmnopqrstuvwx';\n",
    }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL keyed-url: src\/a\.ts:1: wss:\/\/lb\.drpc\.org.*looks like a key/);
    expect(r.out).toMatch(/FAIL keyed-url: src\/b\.ts:2: dead RPC vendor/);
    expect(r.out).toMatch(/FAIL keyed-url: src\/c\.ts:1: https:\/\/eth-mainnet/);
  });
  test('the SBOM lists npm tarball URLs whose package names are 32+ characters; those are not keys, but a keyed URL in it still is', () => {
    const registry = 'https://registry.npmjs.org/@babel/plugin-transform-react-jsx-source/-/plugin-transform-react-jsx-source-7.29.7.tgz';
    const ok = run('keyed-url', tree({ 'dist/sbom.cdx.json': `{"url": "${registry}"}\n` }));
    expect(ok.out).toMatch(/OK   keyed-url/);
    expect(ok.code).toBe(0);
    const bad = run('keyed-url', tree({ 'dist/sbom.cdx.json': `{"a": "${registry}",\n"b": "wss://lb.drpc.org/ogws?network=eth&dkey=0123456789abcdef0123456789abcdef"}\n` }));
    expect(bad.code).toBe(1);
    expect(bad.out).toMatch(/FAIL keyed-url: dist\/sbom\.cdx\.json:2: wss:\/\/lb\.drpc\.org/);
    expect(bad.out).not.toMatch(/registry\.npmjs\.org/);
    // The exception is for the SBOM only: the same URL in a built script is still reported.
    const elsewhere = run('keyed-url', tree({ 'dist/assets/a.js': `var u = "${registry}";\n` }));
    expect(elsewhere.code).toBe(1);
    expect(elsewhere.out).toMatch(/FAIL keyed-url: dist\/assets\/a\.js:1: https:\/\/registry\.npmjs\.org/);
  });
  test('the deploy tools lock (a subset of package-lock.json, DECISIONS 271) is skipped like package-lock.json; the same URL in another lock file is still reported', () => {
    const registry = 'https://registry.npmjs.org/@img/sharp-libvips-linuxmusl-arm64/-/sharp-libvips-linuxmusl-arm64-1.3.4.tgz';
    const lock = `{"packages": {"node_modules/x": {"resolved": "${registry}"}}}\n`;
    const ok = run('keyed-url', tree({ 'src/a.ts': 'export const a = 1;\n', 'scripts/release/deploy-tools/package-lock.json': lock }));
    expect(ok.code, ok.out).toBe(0);
    const other = run('keyed-url', tree({ 'src/a.ts': 'export const a = 1;\n', 'scripts/release/other-tools/package-lock.json': lock }));
    expect(other.code).toBe(1);
    expect(other.out).toMatch(/FAIL keyed-url: scripts\/release\/other-tools\/package-lock\.json:1: https:\/\/registry\.npmjs\.org/);
  });
  test('passes on a free endpoint, and on the real tree', () => {
    expect(run('keyed-url', tree({ 'src/a.ts': "export const u = 'wss://polkadex-testnet.polkadex.ee';\n" })).code).toBe(0);
    expect(run('keyed-url').code).toBe(0);
  });
});

describe('generated and ignored outputs are never scanned', () => {
  const registry = 'https://registry.npmjs.org/@babel/plugin-transform-react-jsx-source/-/plugin-transform-react-jsx-source-7.29.7.tgz';
  const keyed = "wss://lb.drpc.org/ogws?network=eth&dkey=0123456789abcdef0123456789abcdef";
  const EM_LINE = `bad ${EM} dash\n`;
  function git(root: string, ...args: string[]): void {
    const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
  }
  function gitTree(files: Record<string, string>): string {
    const root = tree(files);
    git(root, 'init', '-q');
    return root;
  }

  test('the previous deploy upload copy (.deploy/site/sbom.cdx.json with npm tarball URLs) does not fail keyed-url, with or without git', () => {
    const files = { 'src/a.ts': 'export const a = 1;\n', '.deploy/site/sbom.cdx.json': `{"url": "${registry}"}\n` };
    const plain = run('keyed-url', tree(files));
    expect(plain.out).toMatch(/OK   keyed-url/);
    expect(plain.code).toBe(0);
    const g = gitTree({ ...files, '.gitignore': '.deploy/\n' });
    expect(run('keyed-url', g).code).toBe(0);
    const ungitignored = gitTree(files);
    expect(run('keyed-url', ungitignored).code).toBe(0);
  });
  test('in a git tree, a keyed URL in a gitignored file is not scanned, but in an untracked NOT-ignored source file it still FAILS', () => {
    const root = gitTree({ '.gitignore': 'scratch/\n', 'scratch/notes.ts': `export const u = '${keyed}';\n`, 'src/ok.ts': 'export const a = 1;\n' });
    expect(run('keyed-url', root).code).toBe(0);
    writeFileSync(join(root, 'src/new.ts'), `export const u = '${keyed}';\n`);
    const r = run('keyed-url', root);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL keyed-url: src\/new\.ts:1: wss:\/\/lb\.drpc\.org.*looks like a key/);
    expect(r.out).not.toMatch(/scratch/);
  });
  test('a tracked file that was deleted from disk is skipped, not reported as unreadable', () => {
    const root = gitTree({ 'src/gone.ts': `export const u = '${keyed}';\n`, 'src/ok.ts': 'export const a = 1;\n' });
    git(root, 'add', '-A');
    rmSync(join(root, 'src/gone.ts'));
    expect(run('keyed-url', root).code).toBe(0);
  });
  test('every other guard that lists files still sees untracked new files, and skips ignored ones', () => {
    const root = gitTree({ '.gitignore': 'out/\n', 'out/x.md': EM_LINE, 'src/ok.ts': 'export const a = 1;\n' });
    expect(run('dashes', root).code).toBe(0);
    writeFileSync(join(root, 'NEW.md'), EM_LINE);
    const d = run('dashes', root);
    expect(d.code).toBe(1);
    expect(d.out).toMatch(/FAIL dashes: NEW\.md:1:/);
    expect(d.out).not.toMatch(/out\/x\.md/);
    const b = gitTree({ 'src/copy/en.ts': EN });
    writeFileSync(join(b, 'src/Untracked.tsx'), 'export const A = () => <p>Hello there</p>;\n');
    const r = run('banned-words', b);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL banned-words: src\/Untracked\.tsx:1: text written in the component/);
  });
  test('a git that fails on ls-files never yields a clean report on zero files: the guards fall back to find and still FAIL on a keyed URL', () => {
    const real = spawnSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    const shimDir = tree({ 'git': `#!/bin/sh\nfor a in "$@"; do [ "$a" = ls-files ] && exit 128; done\nexec ${real} "$@"\n` });
    chmodSync(join(shimDir, 'git'), 0o755);
    const env = { PATH: `${shimDir}:${process.env.PATH ?? ''}` };
    const root = gitTree({ 'src/ok.ts': 'export const a = 1;\n' });
    writeFileSync(join(root, 'src/new.ts'), `export const u = '${keyed}';\n`);
    const r = run('keyed-url', root, env);
    expect(r.code, r.out).toBe(1);
    expect(r.out).toMatch(/FAIL keyed-url: src\/new\.ts:1:/);
    expect(r.out).toMatch(/keyed-url: git ls-files failed under .*; listing with find instead/);
    const clean = gitTree({ 'src/ok.ts': 'export const a = 1;\n' });
    const c = run('keyed-url', clean, env);
    expect(c.code, c.out).toBe(0);
    expect(c.out).toMatch(/listing with find instead/);
  });
  test('file names git would quote (a double quote, a backslash) are still scanned', () => {
    const root = gitTree({ 'src/ok.ts': 'export const a = 1;\n' });
    for (const name of ['src/odd"name.ts', 'src/back\\slash.ts']) {
      writeFileSync(join(root, name), `export const u = '${keyed}';\n`);
    }
    const r = run('keyed-url', root);
    expect(r.code, r.out).toBe(1);
    expect(r.out.split('\n').filter((l) => l.startsWith('FAIL keyed-url:') || /looks like a key/.test(l)).length).toBeGreaterThanOrEqual(2);
    expect(r.out).toContain('odd"name.ts');
    expect(r.out).toContain('back\\slash.ts');
  });
  test('a guard that scanned zero files fails loudly: an empty tree, a missing GUARD_ROOT, a tree holding only pruned directories', () => {
    const empty = tree({ '.keep-dir/x': '' }); rmSync(join(empty, '.keep-dir'), { recursive: true });
    const pruned = tree({ 'node_modules/a.ts': 'export const a = 1;\n', '.deploy/b.js': 'x' });
    for (const guard of ['dashes', 'keyed-url', 'banned-words', 'sdk-confinement']) {
      for (const [what, root] of [['empty tree', empty], ['missing root', join(empty, 'nope')], ['only pruned dirs', pruned]] as const) {
        const r = run(guard, root);
        expect(r.code, `${guard} ${what}: ${r.out}`).toBe(1);
        // banned-words on a tree without its copy file stops earlier, with its own message
        expect(r.out, `${guard} ${what}`).toMatch(new RegExp(`FAIL ${guard}: .*(${guard === 'banned-words' ? 'src/copy/en.ts not found|' : ''}scanned zero files|is not a directory)`));
        expect(r.out, `${guard} ${what}`).not.toMatch(/OK /);
      }
    }
    const nosec = run('no-secrets', tree({ 'dist/index.html': html(GOOD_CSP) }), { NO_SECRETS_DIR: 'dist' });
    expect(nosec.code, nosec.out).toBe(0);
    const emptyDir = tree({ 'dist/index.html': html(GOOD_CSP), '.deploy/site/.keep': '' }); rmSync(join(emptyDir, '.deploy/site/.keep'));
    const ns = run('no-secrets', emptyDir, { NO_SECRETS_DIR: '.deploy/site' });
    expect(ns.code, ns.out).toBe(1); expect(ns.out).toMatch(/FAIL no-secrets: .*scanned zero files/);
  });
  test('extra prune paths still apply inside a git tree', () => {
    const root = gitTree({ 'package-lock.json': `{"u": "${keyed}"}\n`, 'src/ok.ts': 'export const a = 1;\n' });
    expect(run('keyed-url', root).code).toBe(0);
  });
});

describe('banned-words', () => {
  test('FAILS on banned copy and on text inside a component', () => {
    const bad = EN.replace("'nav.pool': 'Pool',", "'nav.pool': 'Pool slippage for the bridge, keep the ED',");
    const r = run('banned-words', tree({ 'src/copy/en.ts': bad, 'src/x/A.tsx': 'export const A = () => <p>Hello there</p>;\n' }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL banned-words: src\/copy\/en\.ts:\d+: 'nav\.pool' uses banned word\(s\) "slippage" "bridge" "ED"/);
    expect(r.out).toMatch(/FAIL banned-words: src\/x\/A\.tsx:1: text written in the component/);
  });
  test('a banned-ok comment allows only the words it names', () => {
    const ok = EN.replace("'nav.pool': 'Pool',", "'nav.pool': 'Pool bridge',  // banned-ok: bridge (test)");
    expect(run('banned-words', tree({ 'src/copy/en.ts': ok })).code).toBe(0);
    const partly = EN.replace("'nav.pool': 'Pool',", "'nav.pool': 'Pool bridge gas',  // banned-ok: bridge (test)");
    const r = run('banned-words', tree({ 'src/copy/en.ts': partly }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/"gas"/);
    expect(r.out).not.toMatch(/"bridge"/);
  });
  test('FAILS when the copy file or the banned list is missing', () => {
    expect(run('banned-words', tree({ 'src/other.ts': '' })).out).toMatch(/src\/copy\/en\.ts not found/);
    const emptied = EN.replace(/BANNED-WORDS-BEGIN[\s\S]*BANNED-WORDS-END/, 'BANNED-WORDS-BEGIN\nBANNED-WORDS-END');
    expect(run('banned-words', tree({ 'src/copy/en.ts': emptied })).out).toMatch(/list must not be empty/);
  });
  test('passes on the real tree', () => {
    expect(run('banned-words').code).toBe(0);
  });
});

// macOS ships BSD awk, which (like any POSIX awk) refuses a newline inside a
// -v value. The guard must run there, so it is run here under POSIX-strict
// awks too, and an awk that cannot run must FAIL the guard, never pass it.
describe('banned-words on a POSIX or BSD-like awk', () => {
  const has = (cmd: string): boolean => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;
  function shimmed(body: string): Record<string, string> {
    const dir = mkdtempSync(join(tmpdir(), 'polkapool-awk-'));
    made.push(dir);
    writeFileSync(join(dir, 'awk'), `#!/bin/sh\n${body}\n`);
    chmodSync(join(dir, 'awk'), 0o755);
    return { PATH: `${dir}:${process.env.PATH ?? ''}` };
  }
  const bad = () => EN.replace("'nav.pool': 'Pool',", "'nav.pool': 'Pool slippage for the bridge, keep the ED',");
  const shims: Array<[string, string, boolean]> = [
    ['gawk --posix (rejects newlines in -v like macOS awk)', 'exec gawk --posix "$@"', has('gawk')],
    ['busybox awk', 'exec busybox awk "$@"', has('busybox')],
  ];
  for (const [name, body, available] of shims) {
    test.skipIf(!available)(`${name}: passes on the real tree and FAILS on banned copy`, () => {
      const env = shimmed(body);
      const ok = run('banned-words', undefined, env);
      expect(ok.out).toMatch(/OK {3}banned-words/);
      expect(ok.code).toBe(0);
      const r = run('banned-words', tree({ 'src/copy/en.ts': bad() }), env);
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/'nav\.pool' uses banned word\(s\) "slippage" "bridge" "ED"/);
    });
  }
  test('an awk that cannot run FAILS the guard with its own message (never an empty "clean" report)', () => {
    const r = run('banned-words', undefined, shimmed('echo "awk: newline in string" >&2\nexit 2'));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL banned-words: awk could not check the copy \(exit 2\): awk: newline in string/);
    expect(r.out).not.toMatch(/OK {3}banned-words/);
  });
});

// GNU-only flags break the guards on macOS (BSD userland, bash 3.2).
const GNU_ONLY: Array<[RegExp, string]> = [
  [/\bsed\s+(-[A-Za-z]+\s+)*-[A-Za-z]*i\b/, 'sed -i (GNU and BSD disagree on the suffix)'],
  [/\bgrep\s+(-[A-Za-z]+\s+)*-[A-Za-z]*P/, 'grep -P (not in BSD grep)'],
  [/\bdate\s+(-[A-Za-z]+\s+)*-d\b/, 'date -d (BSD date uses -j -f)'],
  [/\breadlink\s+-f\b/, 'readlink -f (not on older macOS)'],
  [/\bawk\b.*\s-v\s+\w+="?\$/, 'awk -v from a shell variable (BSD awk rejects newlines; use ENVIRON)'],
  [/\bxargs\s+(-[A-Za-z]+\s+)*-[A-Za-z]*r\b/, 'xargs -r (GNU only)'],
  [/\bstat\s+-c\b/, 'stat -c (BSD stat uses -f)'],
  [/\bfind\b.*\s-printf\b/, 'find -printf (GNU only)'],
  [/\bsort\s+(-[A-Za-z]+\s+)*-[A-Za-z]*V/, 'sort -V (GNU only)'],
  [/\bbase64\s+-w/, 'base64 -w (GNU only)'],
  [/\b(mapfile|readarray)\b|\bdeclare\s+-A\b|\$\{\w+(,,|\^\^)\}/, 'bash 4 feature (macOS has bash 3.2)'],
];
function gnuOnly(text: string): string[] {
  const out: string[] = [];
  text.split('\n').forEach((line, i) => {
    if (/^\s*#/.test(line)) return;
    for (const [re, why] of GNU_ONLY) if (re.test(line)) out.push(`${i + 1}: ${why}`);
  });
  return out;
}
describe('no GNU-only flags in the shell scripts', () => {
  test('the checker finds each one (proved failing first)', () => {
    const planted = [
      "sed -i 's/a/b/' f", 'grep -oP x f', 'date -d yesterday', 'readlink -f .', `awk -v words="$WORDS" -f x.awk`,
      'xargs -r rm', 'stat -c %s f', 'find . -printf x', 'sort -V', 'base64 -w0 f', 'mapfile -t a < f',
    ];
    for (const l of planted) expect(gnuOnly(l), l).toHaveLength(1);
    expect(gnuOnly(`awk -v q="'" -f x.awk`)).toEqual([]);
    expect(gnuOnly('# sed -i is fine in a comment')).toEqual([]);
  });
  test('scripts/guards and scripts/release use none', () => {
    const found: string[] = [];
    for (const d of ['scripts/guards', 'scripts/release']) {
      for (const f of readdirSync(join(REPO, d)).filter((x) => /\.(sh|awk|conf)$/.test(x))) {
        for (const hit of gnuOnly(readFileSync(join(REPO, d, f), 'utf8'))) found.push(`${d}/${f}:${hit}`);
      }
    }
    expect(found).toEqual([]);
  });
});

describe('dashes', () => {
  test('FAILS on an en or em dash anywhere in our files', () => {
    const r = run('dashes', tree({ 'README.md': `ok\nnot ok ${EM} here\n`, 'src/a.ts': `// a ${EN_DASH} b\n` }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL dashes: README\.md:2: contains an en or em dash/);
    expect(r.out).toMatch(/FAIL dashes: src\/a\.ts:1:/);
  });
  test('passes with plain hyphens, ignores node_modules, and passes on the real tree', () => {
    expect(run('dashes', tree({ 'a.md': 'a - b\n', 'node_modules/x/y.js': EM })).code).toBe(0);
    expect(run('dashes').code).toBe(0);
  });
});

// Internal agent and model names, built from pieces so this file holds none (the guard scans it too).
const AGENT_NAMES = [`Fa${'ble'}`, `Op${'us'}`, `Son${'net'}`, `Hai${'ku'}`, `Cla${'ude'}`];
describe('internal-names', () => {
  test.each(['clean', 'violation'] as const)('the system shell scans %s input without parser errors', (kind) => {
    const root = tree({ 'src/a.ts': kind === 'clean' ? 'const approved = true;\n' : `// ${AGENT_NAMES[0]}\n` });
    const result = spawnSync('/bin/bash', [join(REPO, 'scripts/guards/internal-names.sh')], {
      encoding: 'utf8', env: { ...process.env, GUARD_ROOT: root },
    });
    expect(result.stderr).toBe('');
    expect(result.status, result.stdout).toBe(kind === 'clean' ? 0 : 1);
    expect(result.stdout).toContain(kind === 'clean' ? 'OK   internal-names' : 'FAIL internal-names: src/a.ts:1:');
  });
  test.each(['find', 'grep'] as const)('fails closed if %s cannot scan the tree', (command) => {
    const root = tree({ 'src/a.ts': 'const approved = true;\n' });
    const bin = tree({ [command]: command === 'find' ? '#!/bin/sh\nexit 2\n' :
      '#!/bin/sh\nfor arg do case "$arg" in */src/a.ts) exit 2 ;; esac; done\nexec /usr/bin/grep "$@"\n' });
    chmodSync(join(bin, command), 0o755);
    const result = run('internal-names', root, { PATH: `${bin}:${process.env.PATH}` });
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(/FAIL internal-names: .*could not (list|read)/);
    expect(result.out).not.toContain('OK   internal-names');
    expect(result.out).not.toMatch(/syntax error|command not found/);
  });

  test('FAILS on an internal agent or model name in any tracked file, any case, naming file and line', () => {
    const files: Record<string, string> = { 'README.md': 'fine\n' };
    AGENT_NAMES.forEach((n, i) => { files[`src/n${i}.ts`] = `// ok\n// needs ${i % 2 ? n.toLowerCase() : n} sign-off.\n`; });
    const r = run('internal-names', tree(files));
    expect(r.code, r.out).toBe(1);
    AGENT_NAMES.forEach((_n, i) => expect(r.out).toContain(`FAIL internal-names: src/n${i}.ts:2:`));
    expect(r.out).not.toContain('README.md');
  });
  test('ordinary words that merely contain a name do not fail; node_modules and the lockfile are skipped; the real tree is clean', () => {
    const r = run('internal-names', tree({
      'src/a.ts': 'const claudette = 1; const opuses = 2; const sonnets = 3; const unfabled = 4;\n',
      'package-lock.json': `{"name":"${AGENT_NAMES[4]}"}\n`,
      'node_modules/x/y.js': `// ${AGENT_NAMES[0]}\n`,
    }));
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/OK   internal-names/);
    expect(run('internal-names').code).toBe(0);
  });
});

describe('core-purity', () => {
  test('FAILS on a package import, an import leaving core, and a browser global', () => {
    const r = run('core-purity', tree({
      'src/core/a/bad.ts': "import x from 'react';\nimport { L } from '../../config/limits.ts';\nexport const f = () => fetch('x');\n",
      'src/config/limits.ts': 'export const L = 1;\n',
    }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/src\/core\/a\/bad\.ts:1: imports package 'react'/);
    expect(r.out).toMatch(/src\/core\/a\/bad\.ts:2: import '\.\.\/\.\.\/config\/limits\.ts' leaves src\/core/);
    expect(r.out).toMatch(/src\/core\/a\/bad\.ts:3: uses 'fetch'/);
  });
  test('passes on core-only imports with globals only in comments; passes on the real tree', () => {
    expect(run('core-purity', tree({ 'src/core/a.ts': "// window is fine in a comment\nimport { b } from './b.ts';\nexport const a = b;\n", 'src/core/b.ts': 'export const b = 1;\n' })).code).toBe(0);
    expect(run('core-purity').code).toBe(0);
  });
});

describe('lockfile-audit', () => {
  const lock = (resolved: string, deps: Record<string, string> = {}) => JSON.stringify({
    lockfileVersion: 3,
    packages: {
      '': {},
      'node_modules/a': { version: '1.0.0', resolved, integrity: 'sha512-x', dependencies: deps },
      'node_modules/b': { version: '2.0.0', resolved: 'https://registry.npmjs.org/b/-/b-2.0.0.tgz', integrity: 'sha512-y' },
    },
  });
  test('FAILS on a range in package.json, a non-registry tarball, and an unpinned loose spec', () => {
    const r = run('lockfile-audit', tree({
      'package.json': JSON.stringify({ dependencies: { a: '^1.0.0' }, overrides: {} }),
      'package-lock.json': lock('http://evil.example/a.tgz', { b: 'latest' }),
    }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/package\.json dependencies\.a is ""\^1\.0\.0""; pin an exact/);
    expect(r.out).toMatch(/node_modules\/a resolves from http:\/\/evil\.example/);
    expect(r.out).toMatch(/node_modules\/a dependencies "b": "latest" is unpinned/);
  });
  const lockOf = (packages: Record<string, unknown>) => JSON.stringify({ lockfileVersion: 3, packages: { '': {}, ...packages } });
  const pj = JSON.stringify({ dependencies: { react: '18.3.1' }, overrides: {} });
  const good = (name: string, version: string, extra: Record<string, unknown> = {}) => ({
    version, resolved: `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-${version}.tgz`, integrity: 'sha512-x', ...extra,
  });
  test('REL-6: FAILS when a package resolves to another package\'s tarball, naming the package', () => {
    const r = run('lockfile-audit', tree({
      'package.json': pj,
      'package-lock.json': lockOf({
        'node_modules/react': { ...good('scheduler', '0.23.2'), version: '18.3.1' },
        'node_modules/scheduler': good('scheduler', '0.23.2'),
      }),
    }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/node_modules\/react resolves to https:\/\/registry\.npmjs\.org\/scheduler\/-\/scheduler-0\.23\.2\.tgz, expected https:\/\/registry\.npmjs\.org\/react\/-\/react-18\.3\.1\.tgz/);
  });
  test('REL-6: FAILS when the tarball version differs from the entry version', () => {
    const r = run('lockfile-audit', tree({
      'package.json': pj,
      'package-lock.json': lockOf({ 'node_modules/react': { ...good('react', '18.3.0'), version: '18.3.1' } }),
    }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/node_modules\/react resolves to .*react-18\.3\.0\.tgz, expected .*react-18\.3\.1\.tgz/);
  });
  test('REL-6: FAILS on a link entry (a local path stands in for a registry package)', () => {
    const r = run('lockfile-audit', tree({
      'package.json': pj,
      'package-lock.json': lockOf({ 'node_modules/react': { resolved: '../evil', link: true } }),
    }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/node_modules\/react is a link to \.\.\/evil; links are not allowed/);
  });
  test('REL-6: scoped packages and nested copies are accepted when they match; a name field equal to the path is accepted', () => {
    const r = run('lockfile-audit', tree({
      'package.json': pj,
      'package-lock.json': lockOf({
        'node_modules/@scope/pkg': good('@scope/pkg', '1.2.3', { name: '@scope/pkg' }),
        'node_modules/a/node_modules/b': good('b', '2.0.0'),
      }),
    }));
    expect(r.code, r.out).toBe(0);
  });
  test('REL-6 (review S3 M1): a name field that differs from the node_modules path FAILS, naming the path; npm ci would install that package under the path name', () => {
    // The proven case: node_modules/isarray given "name": "inherits" and inherits' tarball and integrity.
    const r = run('lockfile-audit', tree({
      'package.json': pj,
      'package-lock.json': lockOf({
        'node_modules/isarray': { ...good('inherits', '1.0.0'), name: 'inherits' },
        'node_modules/a/node_modules/@s/b': { ...good('@s/c', '2.0.0'), name: '@s/c' },
      }),
    }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL lockfile-audit: node_modules\/isarray has "name": "inherits", but its path installs it as isarray; npm ci would put another package's tarball there \(aliases are not allowed\)/);
    expect(r.out).toMatch(/FAIL lockfile-audit: node_modules\/a\/node_modules\/@s\/b has "name": "@s\/c", but its path installs it as @s\/b/);
    expect(r.out).not.toMatch(/^OK/m);
  });
  test('REL-6: a nested copy resolving to another package fails with the full path', () => {
    const r = run('lockfile-audit', tree({
      'package.json': pj,
      'package-lock.json': lockOf({ 'node_modules/a/node_modules/b': good('c', '2.0.0') }),
    }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/node_modules\/a\/node_modules\/b resolves to/);
  });
  test('FAILS without a lockfile', () => {
    expect(run('lockfile-audit', tree({ 'package.json': '{}' })).out).toMatch(/package-lock\.json not found/);
  });
  test('passes when pinned by an override, and on the real tree', () => {
    expect(run('lockfile-audit', tree({
      'package.json': JSON.stringify({ dependencies: { a: '1.0.0' }, overrides: { b: '2.0.0' } }),
      'package-lock.json': lock('https://registry.npmjs.org/a/-/a-1.0.0.tgz', { b: '*' }),
    })).code).toBe(0);
    expect(run('lockfile-audit').code).toBe(0);
  });
});

describe('mainnet-nulls', () => {
  test('FAILS for a mainnet release on today’s config, naming each null', () => {
    const r = run('mainnet-nulls', undefined, { RELEASE_NETWORK: 'polkadex' });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL mainnet-nulls: mainnet value assets\.USDT is null/);
    expect(r.out).toMatch(/mainnet value pool\.lpTokenId is null/);
    expect(r.out).not.toMatch(/genesisHash/);
  });
  test('FAILS on a broken config shape in a copied tree', () => {
    const root = mkdtempSync(join(tmpdir(), 'polkapool-guard-'));
    made.push(root);
    cpSync(join(REPO, 'src'), join(root, 'src'), { recursive: true });
    const p = join(root, 'src/config/networks.ts');
    writeFileSync(p, readFileSync(p, 'utf8').replace("'wss://polkadex-testnet.polkadex.ee']),\n    crossCheck", "'https://polkadex-testnet.polkadex.ee']),\n    crossCheck"));
    const r = run('mainnet-nulls', root);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/config shape problem: testnet: rpc\.endpoints\[0\]: must be wss/);
  });
  test('passes for a testnet release and reports the mainnet nulls', () => {
    const r = run('mainnet-nulls');
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/mainnet still has 4 null value\(s\)/);
  });
});

describe('sdk-confinement', () => {
  test('FAILS on an SDK import outside the worker, the SDK in package.json, and SDK code in dist', () => {
    const r = run('sdk-confinement', tree({
      'package.json': JSON.stringify({ dependencies: { '@hyperbridge/sdk': '2.5.0' } }),
      'src/x.ts': "import { IsmpClient } from '@hyperbridge/sdk';\n",
      'dist/assets/main.js': 'function postRequestTimeoutStream(){}',
    }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/package\.json lists @hyperbridge\/sdk/);
    expect(r.out).toMatch(/src\/x\.ts:1: imports @hyperbridge\/sdk; only src\/bridge\/hbWorker\.ts may/);
    expect(r.out).toMatch(/dist\/assets\/main\.js: contains Hyperbridge SDK code/);
  });
  test('the worker file may import it; the real tree passes', () => {
    expect(run('sdk-confinement', tree({ 'package.json': '{}', 'src/bridge/hbWorker.ts': "import '@hyperbridge/sdk';\n" })).code).toBe(0);
    expect(run('sdk-confinement').code).toBe(0);
  });
});

describe('csp-present', () => {
  test('FAILS without dist, without the meta tag, with unsafe-inline, and with an inline or foreign script', () => {
    expect(run('csp-present', tree({ 'src/a.ts': '' })).out).toMatch(/dist\/index\.html not found .*Run npm run build first/);
    expect(run('csp-present', tree({ 'dist/index.html': html(null) })).out).toMatch(/has no <meta http-equiv="Content-Security-Policy"> tag/);
    const loose = run('csp-present', tree({ 'dist/index.html': html(GOOD_CSP.replace("script-src 'self' 'wasm-unsafe-eval'", "script-src 'self' 'unsafe-inline'")) }));
    expect(loose.code).toBe(1);
    expect(loose.out).toMatch(/script-src must be 'self'/);
    expect(loose.out).toMatch(/allows unsafe-inline/);
    const inline = run('csp-present', tree({ 'dist/index.html': html(GOOD_CSP, '<script>alert(1)</script><script src="https://cdn.example/x.js"></script>') }));
    expect(inline.code).toBe(1);
    expect(inline.out).toMatch(/inline or foreign script tag: <script>/);
    expect(inline.out).toMatch(/points at another origin/);
    const conn = run('csp-present', tree({ 'dist/index.html': html(GOOD_CSP.replace("connect-src 'self'", "connect-src 'self' http://plain.example")) }));
    expect(conn.out).toMatch(/connect-src entry 'http:\/\/plain\.example'/);
  });
  test('passes on a strict meta CSP with only same-origin scripts', () => {
    expect(run('csp-present', tree(goodDist())).code).toBe(0);
  });
  test('a canonical link to the public address is allowed; a foreign stylesheet or preload next to it is not', () => {
    const canonical = '<link rel="canonical" href="https://swap.polkadex.ee/" />';
    expect(run('csp-present', tree({ 'dist/index.html': html(GOOD_CSP, `${canonical}<script type="module" src="./assets/index-abc.js"></script>`) })).code).toBe(0);
    for (const bad of ['<link rel="stylesheet" href="https://fonts.example/x.css" />', '<link rel="modulepreload" href="//cdn.example/x.js" />']) {
      const r = run('csp-present', tree({ 'dist/index.html': html(GOOD_CSP, `${canonical}${bad}`) }));
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/points at another origin: <link rel="(stylesheet|modulepreload)"/);
    }
  });
});

// Issue #187 (DECISIONS 285): each tab has a share page (dist/pool.html, served at /pool) that loads the app. A
// share page is an entry point like index.html, so it must run under the same policy and the same scripts.
describe('csp-present: share pages', () => {
  test('passes when every share page has the CSP and scripts of index.html', () => {
    const r = run('csp-present', tree({ ...goodDist(), 'dist/pool.html': html(GOOD_CSP), 'dist/faucet.html': html(GOOD_CSP) }));
    expect(r.out).toMatch(/OK   csp-present/);
    expect(r.code).toBe(0);
  });
  test('FAILS on a share page with a weaker or missing CSP, naming the page', () => {
    const r = run('csp-present', tree({
      ...goodDist(),
      'dist/pool.html': html(GOOD_CSP.replace("script-src 'self' 'wasm-unsafe-eval'", "script-src 'self' 'unsafe-inline'")),
      'dist/help.html': html(null),
    }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL csp-present: dist\/pool\.html has a CSP meta tag that differs from dist\/index\.html/);
    expect(r.out).toMatch(/FAIL csp-present: dist\/help\.html has a CSP meta tag that differs from dist\/index\.html/);
  });
  test('FAILS on a share page that loads another script than index.html, naming the page', () => {
    const r = run('csp-present', tree({ ...goodDist(), 'dist/status.html': html(GOOD_CSP, '<script>alert(1)</script>') }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL csp-present: dist\/status\.html loads other scripts than dist\/index\.html/);
  });
});

describe('no-dev-bypass', () => {
  const GATE = 'const g = "status-gate-v1";';
  test('FAILS when the bypass marker is in dist, naming file and marker', () => {
    const r = run('no-dev-bypass', tree(goodDist(`${GATE}console.warn("POLKAPOOL_DEV_STATUS_BYPASS: on")`)));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL no-dev-bypass: dist\/assets\/index-abc\.js:1:POLKAPOOL_DEV_STATUS_BYPASS .*compiled into this build/);
  });
  test('FAILS when the gate itself is missing (absence of the bypass would prove nothing)', () => {
    const r = run('no-dev-bypass', tree(goodDist('console.log(1)')));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL no-dev-bypass: gate id 'status-gate-v1' not found in dist/);
  });
  test('FAILS when dist is missing', () => {
    const r = run('no-dev-bypass', tree({ 'src/a.ts': '' }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/dist\/index\.html not found/);
  });
  test('passes when the gate is present and the marker is not', () => {
    expect(run('no-dev-bypass', tree(goodDist(GATE))).code).toBe(0);
  });
  test('real builds: a development-mode build is caught, a production build passes', () => {
    const dev = mkdtempSync(join(tmpdir(), 'polkapool-devbuild-'));
    const prod = mkdtempSync(join(tmpdir(), 'polkapool-prodbuild-'));
    made.push(dev, prod);
    const vite = join(REPO, 'node_modules/vite/bin/vite.js');
    // NODE_ENV is set explicitly: vitest runs with NODE_ENV=test, which vite treats as not production.
    const b = (mode: string, out: string) => spawnSync('node', [vite, 'build', '--mode', mode, '--outDir', join(out, 'dist'), '--emptyOutDir'], { cwd: REPO, encoding: 'utf8', env: { ...process.env, NODE_ENV: mode } });
    expect(b('development', dev).status).toBe(0);
    expect(b('production', prod).status).toBe(0);
    const bad = run('no-dev-bypass', dev);
    expect(bad.code).toBe(1);
    expect(bad.out).toMatch(/POLKAPOOL_DEV_STATUS_BYPASS.*compiled into this build/);
    const good = run('no-dev-bypass', prod);
    expect(good.out).toMatch(/OK   no-dev-bypass/);
    expect(good.code).toBe(0);
  });
});

describe('no-test-signer', () => {
  test('FAILS when the test signer marker or a dev key reaches dist or src', () => {
    const r = run('no-test-signer', tree({ ...goodDist('const m = "POLKAPOOL_TEST_SIGNER";'), 'src/w.ts': "addFromUri('//Alice')\n" }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL no-test-signer: dist\/assets\/index-abc\.js:1:POLKAPOOL_TEST_SIGNER/);
    expect(r.out).toMatch(/src\/w\.ts:1:\/\/Alice/);
  });
  test('passes on a clean dist', () => {
    expect(run('no-test-signer', tree(goodDist())).code).toBe(0);
  });
});

describe('bundle-budget', () => {
  const noConf = join(tmpdir(), 'polkapool-no-such-budget.conf');
  test('FAILS over an explicit budget and when index.html points at a missing file', () => {
    const r = run('bundle-budget', tree(goodDist('x'.repeat(1000))), { BUNDLE_BUDGET_BYTES: '10', BUNDLE_BUDGET_CONF: noConf });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/first load is 1000 bytes, over the budget of 10 bytes/);
    const missing = run('bundle-budget', tree({ 'dist/index.html': html(GOOD_CSP) }), { BUNDLE_BUDGET_CONF: noConf });
    expect(missing.out).toMatch(/references assets\/index-abc\.js but the file is missing/);
  });
  test('FAILS over the gzip budget even when the raw budget is met, naming both numbers', () => {
    // Pseudo-random text does not compress, so gzip is close to the raw size.
    const noise = Array.from({ length: 3000 }, (_, i) => ((i * 2654435761) >>> 0).toString(36)).join('');
    const r = run('bundle-budget', tree(goodDist(noise)), { BUNDLE_BUDGET_BYTES: '1000000', BUNDLE_BUDGET_GZIP_BYTES: '100', BUNDLE_BUDGET_CONF: noConf });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL bundle-budget: first load is \d+ bytes gzip, over the gzip budget of 100 bytes/);
    expect(r.out).not.toMatch(/over the budget of/);
  });
  test('prints sizes and passes while no budget is set; passes within both budgets and says how much room is left', () => {
    const r = run('bundle-budget', tree(goodDist('x'.repeat(1000))), { BUNDLE_BUDGET_CONF: noConf });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/budget not set; measured first load 1000 bytes/);
    const ok = run('bundle-budget', tree(goodDist('x'.repeat(1000))), { BUNDLE_BUDGET_BYTES: '5000', BUNDLE_BUDGET_GZIP_BYTES: '5000', BUNDLE_BUDGET_CONF: noConf });
    expect(ok.code).toBe(0);
    expect(ok.out).toMatch(/first load 1000 bytes within budget 5000 \(gzip \d+ within 5000\)/);
  });
  test('the repository budget is set from a measurement (measured + 10%) and the real build is within it', () => {
    const conf = readFileSync(join(REPO, 'scripts/guards/bundle-budget.conf'), 'utf8');
    const raw = Number(/^BUDGET_FIRST_LOAD_BYTES="(\d+)"$/m.exec(conf)?.[1]);
    const gz = Number(/^BUDGET_FIRST_LOAD_GZIP_BYTES="(\d+)"$/m.exec(conf)?.[1]);
    expect(raw).toBeGreaterThan(100_000);
    expect(gz).toBeGreaterThan(30_000);
    expect(conf).toMatch(/measured \+ 10%/);
    const r = run('bundle-budget', realBuild());
    expect(r.out).toMatch(/OK   bundle-budget: first load \d+ bytes within budget \d+/);
    const measured = Number(/first-load JS\+CSS: (\d+) bytes/.exec(r.out)?.[1]);
    expect(measured).toBeLessThanOrEqual(raw);
    expect(raw / measured).toBeLessThan(1.5);
  });
});

describe('no-test-signer catches a status test key', () => {
  test('a throwaway status key file copied into dist FAILS the build', async () => {
    const { generateKeyPair } = await import('../../scripts/release/lib/status.ts');
    const r = run('no-test-signer', tree({ ...goodDist(), 'dist/key.pem': generateKeyPair(null).pem }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL no-test-signer: dist\/key\.pem:1:POLKAPOOL_TEST_SIGNER/);
  });
});

// A release's pages and preview images as the build writes them (issue #187, DECISIONS 285 and 289): index.html
// and one page per share tab of the network, each the repository's index.html template with the CSP and the bundle
// in place and its own head values, and one image per share tab. release-files fails when one is missing or a page
// differs from index.html in anything but its own head values.
async function releasePages(network: 'polkadex-testnet' | 'polkadex'): Promise<Record<string, string>> {
  const { buildCsp } = await import('../../src/config/csp.ts');
  const { getNetwork } = await import('../../src/config/networks.ts');
  const { renderPage, sharePages, shareTabs } = await import('../../src/ui/shareLinks.ts');
  const net = getNetwork(network);
  const template = readFileSync(join(REPO, 'index.html'), 'utf8')
    .replace('%CSP%', buildCsp(net).replace(/'/g, '&#39;'))
    .replace('<script type="module" src="./src/main.tsx"></script>', '<script type="module" crossorigin src="./assets/index-abc.js"></script>');
  return Object.fromEntries([
    ...sharePages(net).map((p) => [`dist/${p.file}`, renderPage(template, p)]),
    ...shareTabs(net).map((tab) => [`dist/og/${tab}.png`, `png ${tab}`]),
  ]);
}
describe('release-files', () => {
  async function releaseDist(edit: (files: Record<string, string>) => void = () => {}) {
    const { headersFileText } = await import('../../scripts/release/lib/headers.ts');
    const { buildManifest, manifestText } = await import('../../scripts/release/lib/manifest.ts');
    const { TESTNET } = await import('../../src/config/networks.ts');
    const files: Record<string, string> = {
      ...await releasePages('polkadex-testnet'),
      'dist/assets/index-abc.js': 'console.log(1)',
      'dist/_headers': headersFileText(TESTNET),
      'dist/version.json': JSON.stringify({ name: 'polkapool', version: '0.1.0', commit: 'abc1234', network: 'polkadex-testnet' }),
      'dist/sbom.cdx.json': '{"bomFormat":"CycloneDX","components":[{"bom-ref":"a@1"}],"metadata":{"component":{}}}\n',
    };
    const worker: Record<string, string> = { 'worker/index.ts': 'export default {};\n', 'worker/notFound.ts': 'export const x = 1;\n', 'wrangler.jsonc': '{}\n' };
    edit(files);
    const entries = Object.entries(files).map(([p, b]) => ({ path: p.slice(5), bytes: new TextEncoder().encode(b) }));
    const withSbom = entries.some((e) => e.path === 'sbom.cdx.json');
    const wEntries = Object.entries(worker).map(([p, b]) => ({ path: p, bytes: new TextEncoder().encode(b) }));
    files['dist/release-manifest.json'] = manifestText(buildManifest(entries, { name: 'polkapool', version: '0.1.0', commit: 'abc1234', network: 'polkadex-testnet' }, withSbom ? 'sbom.cdx.json' : undefined, undefined, wEntries));
    return { ...files, ...worker };
  }
  test('passes on consistent release files, and on the real build', async () => {
    const r = run('release-files', tree(await releaseDist()));
    expect(r.out).toMatch(/OK   release-files/);
    expect(r.code).toBe(0);
    const built = realBuild();
    expect(run('release-files', built).code).toBe(0);
  });
  test('FAILS on a CSP that differs from the meta tag, a missing security header, and wrong cache rules', async () => {
    const files = await releaseDist((f) => {
      f['dist/_headers'] = f['dist/_headers']!
        .replace("frame-ancestors 'none'", "frame-ancestors *")
        .replace('  X-Frame-Options: DENY\n', '')
        .replace('/*\n', '/*\n  Cache-Control: no-cache\n')
        .replace('public, max-age=31536000, immutable', 'no-cache')
        .replace('  Access-Control-Allow-Origin: *\n', '');
    });
    const r = run('release-files', tree(files));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL release-files: dist\/_headers CSP is not the index.html meta CSP/);
    expect(r.out).toMatch(/must set X-Frame-Options: DENY/);
    expect(r.out).toMatch(/\/\* must not set Cache-Control/);
    expect(r.out).toMatch(/\/assets\/\* must be Cache-Control: public, max-age=31536000, immutable/);
    expect(r.out).toMatch(/status.json must allow cross-origin reads/);
  });
  test('FAILS when a file changed after the manifest was written, and when files are missing', async () => {
    const files = await releaseDist();
    files['dist/assets/index-abc.js'] = 'console.log(2)';
    const r = run('release-files', tree(files));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/does not list the files in dist with their real sha256/);
    expect(r.out).toMatch(/filesDigest does not recompute/);
    const bare = run('release-files', tree(goodDist()));
    expect(bare.out).toMatch(/dist\/_headers is missing/);
    expect(bare.out).toMatch(/release-manifest.json is missing/);
    expect(bare.out).toMatch(/version.json is missing/);
    expect(run('release-files', tree({ 'src/a.ts': '' })).out).toMatch(/dist\/index.html not found/);
  });
});

// Issue #187 (DECISIONS 285): share pages and preview images are re-checked on every visit (each has a no-cache
// rule), and a release ships only its own network's set: no faucet page or image on mainnet.
describe('release-files: share pages and preview images', () => {
  async function shareDist(network: 'polkadex-testnet' | 'polkadex', edit: (f: Record<string, string>) => void = () => {}) {
    const { headersFileText } = await import('../../scripts/release/lib/headers.ts');
    const { buildManifest, manifestText } = await import('../../scripts/release/lib/manifest.ts');
    const { getNetwork } = await import('../../src/config/networks.ts');
    const net = getNetwork(network);
    const files: Record<string, string> = {
      ...await releasePages(network),
      'dist/assets/index-abc.js': 'console.log(1)',
      'dist/_headers': headersFileText(net),
      'dist/version.json': JSON.stringify({ name: 'polkapool', version: '0.1.0', commit: 'abc1234', network }),
      'dist/sbom.cdx.json': '{"bomFormat":"CycloneDX","components":[{"bom-ref":"a@1"}],"metadata":{"component":{}}}\n',
    };
    const worker: Record<string, string> = { 'worker/index.ts': 'export default {};\n', 'worker/notFound.ts': 'export const x = 1;\n', 'wrangler.jsonc': '{}\n' };
    edit(files);
    const entries = Object.entries(files).map(([p, b]) => ({ path: p.slice(5), bytes: new TextEncoder().encode(b) }));
    const wEntries = Object.entries(worker).map(([p, b]) => ({ path: p, bytes: new TextEncoder().encode(b) }));
    files['dist/release-manifest.json'] = manifestText(buildManifest(entries, { name: 'polkapool', version: '0.1.0', commit: 'abc1234', network }, 'sbom.cdx.json', undefined, wEntries));
    return { ...files, ...worker };
  }
  test('passes on a testnet and a mainnet release with their own share pages and images', async () => {
    for (const network of ['polkadex-testnet', 'polkadex'] as const) {
      const r = run('release-files', tree(await shareDist(network)));
      expect(r.out, network).toMatch(/OK   release-files/);
      expect(r.code, network).toBe(0);
    }
  });
  test('FAILS when a share page or the images may be kept by a browser (no no-cache rule), naming each', async () => {
    const r = run('release-files', tree(await shareDist('polkadex-testnet', (f) => {
      f['dist/_headers'] = f['dist/_headers']!.replace('/pool\n  Cache-Control: no-cache\n', '').replace('/og/*\n  Cache-Control: no-cache\n', '');
    })));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL release-files: dist\/_headers \/pool must be Cache-Control: no-cache \(the share page dist\/pool\.html\)/);
    expect(r.out).toMatch(/FAIL release-files: dist\/_headers \/og\/\* must be Cache-Control: no-cache \(the preview images\)/);
  });
  test('FAILS when a share page or preview image of the network is missing, naming each (review of #187)', async () => {
    const r = run('release-files', tree(await shareDist('polkadex-testnet', (f) => {
      delete f['dist/faucet.html'];
      delete f['dist/og/pool.png'];
    })));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL release-files: dist\/faucet\.html is missing: every share tab of polkadex-testnet has a page \(src\/ui\/shareLinks\.ts shareTabs\)/);
    expect(r.out).toMatch(/FAIL release-files: dist\/og\/pool\.png is missing: every share tab of polkadex-testnet has a preview image \(src\/ui\/shareLinks\.ts shareTabs\)/);
    const none = run('release-files', tree(await shareDist('polkadex', (f) => {
      for (const k of Object.keys(f)) if (/^dist\/(og\/|[a-z]+\.html$)/.test(k) && k !== 'dist/index.html') delete f[k];
    })));
    expect(none.code).toBe(1);
    for (const tab of ['swap', 'pool', 'activity', 'status', 'help']) {
      expect(none.out).toContain(`FAIL release-files: dist/${tab}.html is missing`);
      expect(none.out).toContain(`FAIL release-files: dist/og/${tab}.png is missing`);
    }
    expect(none.out).not.toContain('dist/faucet.html is missing');
  });
  test('FAILS on a mainnet release that ships a faucet page or image, or any page or image that is not a share tab', async () => {
    const r = run('release-files', tree(await shareDist('polkadex', (f) => {
      f['dist/faucet.html'] = f['dist/index.html']!;
      f['dist/og/faucet.png'] = 'png faucet';
      f['dist/og/extra.png'] = 'png extra';
    })));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL release-files: dist\/faucet\.html is not a share page of polkadex/);
    expect(r.out).toMatch(/FAIL release-files: dist\/og\/faucet\.png is not a preview image of polkadex/);
    expect(r.out).toMatch(/FAIL release-files: dist\/og\/extra\.png is not a preview image of polkadex/);
  });

  // Review of #199 (DECISIONS 289): each share page is dist/index.html with only its own head values, byte for byte.
  const NOT_INDEX = (file: string) => `FAIL release-files: dist/${file} is not dist/index.html with only its own head values`;
  test('FAILS on a share page that differs from index.html in anything but its own head values, naming each', async () => {
    const r = run('release-files', tree(await shareDist('polkadex-testnet', (f) => {
      f['dist/pool.html'] = f['dist/pool.html']!.replace('<div id="root"></div>', '<div id="root"></div><p>Extra text</p>');
      f['dist/status.html'] = f['dist/status.html']!.replace('<meta property="og:type" content="website" />', '<meta property="og:type" content="article" />');
      f['dist/swap.html'] = f['dist/swap.html']!.replace('./assets/index-abc.js', './assets/index-def.js');
      f['dist/help.html'] = f['dist/activity.html']!;
      f['dist/faucet.html'] = f['dist/faucet.html']!.replaceAll('https://swap-testnet.polkadex.ee/faucet"', 'https://swap-testnet.polkadex.ee/pool"');
    })));
    expect(r.code).toBe(1);
    for (const file of ['pool.html', 'status.html', 'swap.html', 'help.html', 'faucet.html']) expect(r.out).toContain(NOT_INDEX(file));
    for (const file of ['index.html', 'activity.html']) expect(r.out).not.toContain(NOT_INDEX(file));
  });
  test('FAILS when index.html does not hold the root page\'s head values, so no page can be checked against it', async () => {
    const r = run('release-files', tree(await shareDist('polkadex', (f) => { f['dist/index.html'] = f['dist/pool.html']!; })));
    expect(r.code).toBe(1);
    expect(r.out).toContain('FAIL release-files: share pages: index.html does not hold the head values of the root page exactly once (src/ui/shareLinks.ts pagesFromIndex)');
  });
  test('passes when every page is the template with its own values, on both networks (the real build is checked above)', async () => {
    for (const network of ['polkadex-testnet', 'polkadex'] as const) {
      const r = run('release-files', tree(await shareDist(network)));
      expect(r.out, network).toMatch(/OK   release-files: .*each share page is index\.html with only its own head values/);
      expect(r.out, network).not.toContain('FAIL');
    }
  });
});

describe('release-files: the not-found Worker source is fingerprinted', () => {
  async function dist(edit: (f: Record<string, string>) => void = () => {}) {
    const { headersFileText } = await import('../../scripts/release/lib/headers.ts');
    const { buildManifest, manifestText } = await import('../../scripts/release/lib/manifest.ts');
    const { TESTNET } = await import('../../src/config/networks.ts');
    const files: Record<string, string> = {
      ...await releasePages('polkadex-testnet'),
      'dist/assets/index-abc.js': 'console.log(1)',
      'dist/_headers': headersFileText(TESTNET),
      'dist/version.json': JSON.stringify({ name: 'polkapool', version: '0.1.0', commit: 'abc1234', network: 'polkadex-testnet' }),
      'dist/sbom.cdx.json': '{"bomFormat":"CycloneDX","components":[{"bom-ref":"a@1"}],"metadata":{"component":{}}}\n',
      'worker/index.ts': 'export default {};\n', 'worker/notFound.ts': 'export const x = 1;\n', 'wrangler.jsonc': '{}\n',
    };
    const enc = (p: string) => ({ path: p, bytes: new TextEncoder().encode(files[p]!) });
    const m = JSON.parse(manifestText(buildManifest(Object.keys(files).filter((k) => k.startsWith('dist/')).map((k) => ({ ...enc(k), path: k.slice(5) })), { name: 'polkapool', version: '0.1.0', commit: 'abc1234', network: 'polkadex-testnet' }, 'sbom.cdx.json', undefined, ['worker/index.ts', 'worker/notFound.ts', 'wrangler.jsonc'].map(enc)))) as Record<string, unknown>;
    edit(files);
    files['dist/release-manifest.json'] = `${JSON.stringify(m, null, 2)}\n`;
    return { files, manifest: m };
  }
  test('passes when the Worker source in the tree is what the manifest hashed', async () => {
    const r = run('release-files', tree((await dist()).files));
    expect(r.out).toMatch(/OK   release-files/);
    expect(r.out).toMatch(/Worker/);
    expect(r.code).toBe(0);
  });
  test('FAILS when the Worker source changed after the manifest was written (a different Worker would be uploaded)', async () => {
    const { files } = await dist((f) => { f['worker/notFound.ts'] = 'export const x = 2;\n'; });
    const r = run('release-files', tree(files));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL release-files: dist\/release-manifest\.json does not list the Worker source with its real sha256 \(worker\/notFound\.ts changed since the build; rebuild\)/);
    expect(r.out).toMatch(/filesDigest does not recompute/);
  });
  test('FAILS when wrangler.jsonc changed (the compatibility flag and routes are part of what is deployed)', async () => {
    const { files } = await dist((f) => { f['wrangler.jsonc'] = '{"compatibility_flags":[]}\n'; });
    const r = run('release-files', tree(files));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/wrangler\.jsonc changed since the build/);
  });
  test('FAILS when the manifest has no Worker fingerprint at all', async () => {
    const { files, manifest } = await dist();
    delete manifest.workerFiles; delete manifest.workerDigest;
    files['dist/release-manifest.json'] = `${JSON.stringify(manifest, null, 2)}\n`;
    const r = run('release-files', tree(files));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL release-files: dist\/release-manifest\.json has no Worker fingerprint/);
  });
  test('FAILS when a Worker source file is missing from the tree being checked', async () => {
    const { files } = await dist();
    delete files['worker/index.ts'];
    const r = run('release-files', tree(files));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL release-files: worker\/index\.ts is missing/);
  });
  test('FAILS when workerDigest was edited by hand', async () => {
    const { files, manifest } = await dist();
    manifest.workerDigest = 'a'.repeat(64);
    files['dist/release-manifest.json'] = `${JSON.stringify(manifest, null, 2)}\n`;
    const r = run('release-files', tree(files));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/workerDigest does not recompute/);
  });
});

describe('release-files: software bill of materials', () => {
  async function dist(edit: (f: Record<string, string>) => void = () => {}) {
    const { headersFileText } = await import('../../scripts/release/lib/headers.ts');
    const { buildManifest, manifestText } = await import('../../scripts/release/lib/manifest.ts');
    const { TESTNET } = await import('../../src/config/networks.ts');
    const files: Record<string, string> = {
      ...await releasePages('polkadex-testnet'),
      'dist/assets/index-abc.js': 'console.log(1)',
      'dist/_headers': headersFileText(TESTNET),
      'dist/version.json': JSON.stringify({ name: 'polkapool', version: '0.1.0', commit: 'abc1234', network: 'polkadex-testnet' }),
      'dist/sbom.cdx.json': '{"bomFormat":"CycloneDX","components":[{"bom-ref":"a@1"}],"metadata":{"component":{}}}\n',
    };
    const worker: Record<string, string> = { 'worker/index.ts': 'export default {};\n', 'worker/notFound.ts': 'export const x = 1;\n', 'wrangler.jsonc': '{}\n' };
    edit(files);
    const entries = Object.entries(files).map(([p, b]) => ({ path: p.slice(5), bytes: new TextEncoder().encode(b) }));
    const wEntries = Object.entries(worker).map(([p, b]) => ({ path: p, bytes: new TextEncoder().encode(b) }));
    const m = JSON.parse(manifestText(buildManifest(entries, { name: 'polkapool', version: '0.1.0', commit: 'abc1234', network: 'polkadex-testnet' }, files['dist/sbom.cdx.json'] === undefined ? undefined : 'sbom.cdx.json', undefined, wEntries)));
    files['dist/release-manifest.json'] = JSON.stringify(m, null, 2) + '\n';
    Object.assign(files, worker);
    return { files, manifest: m as Record<string, unknown> };
  }
  test('passes with a SBOM that the manifest hashes', async () => {
    const r = run('release-files', tree((await dist()).files));
    expect(r.out).toMatch(/OK   release-files/);
    expect(r.out).toMatch(/SBOM/);
  });
  test('FAILS when there is no SBOM file and no hash for it in the manifest', async () => {
    const { files } = await dist((f) => { delete f['dist/sbom.cdx.json']; });
    const r = run('release-files', tree(files));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL release-files: dist\/sbom\.cdx\.json is missing \(postbuild writes it\)/);
  });
  test('FAILS when the manifest has no sbom field, or its hash does not match the file, or the file is not CycloneDX', async () => {
    const a = await dist();
    delete a.manifest.sbom;
    a.files['dist/release-manifest.json'] = JSON.stringify(a.manifest);
    expect(run('release-files', tree(a.files)).out).toMatch(/FAIL release-files: dist\/release-manifest\.json has no sbom hash for dist\/sbom\.cdx\.json/);
    const b = await dist();
    (b.manifest.sbom as { sha256: string }).sha256 = 'f'.repeat(64);
    b.files['dist/release-manifest.json'] = JSON.stringify(b.manifest);
    expect(run('release-files', tree(b.files)).out).toMatch(/FAIL release-files: dist\/release-manifest\.json sbom hash does not match dist\/sbom\.cdx\.json/);
    const c = await dist((f) => { f['dist/sbom.cdx.json'] = '{"bomFormat":"SPDX"}\n'; });
    expect(run('release-files', tree(c.files)).out).toMatch(/FAIL release-files: dist\/sbom\.cdx\.json is not a CycloneDX bill of materials with components/);
    const d = await dist((f) => { f['dist/sbom.cdx.json'] = 'not json'; });
    expect(run('release-files', tree(d.files)).out).toMatch(/FAIL release-files: dist\/sbom\.cdx\.json is not a CycloneDX bill of materials with components/);
  });
});

describe('no-secrets', () => {
  const secrets: Array<[string, string]> = [
    ['dist/a.pem', '-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEI\n'],
    ['dist/assets/x.js', 'const e="CLOUDFLARE_API_TOKEN";'],
    ['dist/assets/y.js', 'var c={apiKey:"abcdefghijklmnopqrstuvwxyz012345"}'],
    ['dist/assets/z.js', 'x="ghp_' + 'a'.repeat(36) + '"'],
  ];
  test('FAILS on a private key, the token variable, a secret-named value and a known token format', () => {
    const r = run('no-secrets', tree({ ...goodDist(), ...Object.fromEntries(secrets) }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL no-secrets: dist\/a\.pem:1 \(private key block;/);
    expect(r.out).toMatch(/FAIL no-secrets: dist\/assets\/x\.js:1 \(secret variable name;/);
    expect(r.out).toMatch(/FAIL no-secrets: dist\/assets\/y\.js:1 \(secret-named assignment;/);
    expect(r.out).toMatch(/FAIL no-secrets: dist\/assets\/z\.js:1 \(known token format;/);
    expect(r.out).toMatch(/4 problem\(s\)/);
  });
  test('never prints the matched value, only file:line and the pattern class (dist and source tree)', () => {
    const token = `gh${'p'}_${'A1b2C3d4E5'.repeat(3)}abcdef`;
    const quoted = 'abcdefghijklmnopqrstuvwxyz012345';
    const bare = 'hunter2hunter2hunter2hunter2';
    const dist = run('no-secrets', tree({ ...goodDist(), 'dist/assets/a.js': `x="${token}"`, 'dist/assets/b.js': `var c={apiKey:"${quoted}"}`, 'dist/c.env': `API_SECRET=${bare}\n` }));
    expect(dist.code, dist.out).toBe(1);
    for (const v of [token, token.slice(0, 8), quoted, quoted.slice(0, 8), bare, bare.slice(0, 8)]) expect(dist.out).not.toContain(v);
    expect(dist.out).toMatch(/dist\/assets\/a\.js:1 \(known token format;/);
    expect(dist.out).toMatch(/dist\/assets\/b\.js:1 \(secret-named assignment;/);
    const src = run('no-secrets', tree({ ...goodDist(), 'src/leak.ts': `const t = "${token}";\n` }), { NO_SECRETS_SOURCE_ONLY: '1' });
    expect(src.code, src.out).toBe(1);
    expect(src.out).not.toContain(token); expect(src.out).not.toContain(token.slice(0, 8));
    expect(src.out).toMatch(/src\/leak\.ts:1 \(known token format;/);
  });
  test('public keys and signatures in status.json are not secrets; NO_SECRETS_DIR scans the deploy folder', () => {
    const status = JSON.stringify({ body: '{"v":1}', sigs: [{ key: `0x${'a'.repeat(64)}`, sig: `0x${'b'.repeat(128)}` }] });
    const root = tree({ ...goodDist(), '.deploy/site/index.html': '<html>', '.deploy/site/status.json': status });
    expect(run('no-secrets', root, { NO_SECRETS_DIR: '.deploy/site' }).out).toMatch(/OK   no-secrets: no secret-looking string in \.deploy\/site \(2 files\)/);
    expect(run('no-secrets', root, { NO_SECRETS_DIR: 'nope' }).out).toMatch(/FAIL no-secrets: nope not found/);
    expect(run('no-secrets', tree({ 'src/a.ts': '' })).out).toMatch(/dist\/index.html not found/);
  });
  describe('.envrc (the direnv file that may hold a Cloudflare token)', () => {
    const git = (root: string, ...args: string[]): void => {
      const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
      expect(r.status, r.stdout + r.stderr).toBe(0);
    };
    const withGit = (files: Record<string, string>): string => { const root = tree(files); git(root, 'init', '-q'); return root; };
    test('an untracked .envrc that is not ignored FAILS with a clear message; ignored it passes', () => {
      const root = withGit({ ...goodDist(), '.envrc': 'export X=1\n' });
      const r = run('no-secrets', root);
      expect(r.code, r.out).toBe(1);
      expect(r.out).toMatch(/FAIL no-secrets: \.envrc is in the repo tree .*not ignored/);
      writeFileSync(join(root, '.gitignore'), '.envrc\n.direnv/\n');
      expect(run('no-secrets', root).code).toBe(0);
    });
    test('a tracked .envrc FAILS even when ignored (git add -f), also in a subfolder; a tree without git fails too', () => {
      const root = withGit({ ...goodDist(), '.gitignore': '.envrc\n', 'tools/.envrc': 'x\n' });
      git(root, 'add', '-f', 'tools/.envrc');
      const r = run('no-secrets', root);
      expect(r.code, r.out).toBe(1); expect(r.out).toMatch(/FAIL no-secrets: tools\/\.envrc is in the repo tree/);
      expect(run('no-secrets', tree({ ...goodDist(), '.envrc': 'x\n' })).code).toBe(1);
    });
    test('the repo ignores .envrc and .direnv/', () => {
      const ig = readFileSync(join(REPO, '.gitignore'), 'utf8').split('\n');
      expect(ig).toContain('.envrc'); expect(ig).toContain('.direnv/');
    });
  });
  test('the real build passes', () => {
    expect(run('no-secrets', realBuild()).code).toBe(0);
  });
});

describe('ignore-hints', () => {
  const HINT = '/* v8 ignore if -- @preserve */';
  const good = () => ({
    'src/core/pool/plan.ts': `x;\n    ${HINT}\n    if (pdexOptimal > plan.pdexDesired) return 1;\n`,
    'src/core/amm/liquidity.ts': `x;\n    ${HINT}\n    if (amount1Optimal > a1Desired) return 1;\n`,
  });
  test('passes on exactly the two documented hints and says how many it found', () => {
    const r = run('ignore-hints', tree(good()));
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/OK   ignore-hints: exactly the 2 documented/);
  });
  test('FAILS on a third hint in any measured folder, naming file and line', () => {
    for (const where of ['src/ui/a.tsx', 'worker/index.ts', 'scripts/release/lib/x.ts', 'scripts/spikes/lib/x.ts']) {
      const r = run('ignore-hints', tree({ ...good(), [where]: `a;\n  /* v8 ignore next */\n  b();\n` }));
      expect(r.code, where).toBe(1);
      expect(r.out).toContain(`FAIL ignore-hints: ${where}:2: an ignore hint that is not one of the 2 documented`);
      expect(r.out).toMatch(/AGENTS\.md/);
    }
  });
  test('FAILS on istanbul and c8 spellings and on a documented file hint with a different following line', () => {
    const r = run('ignore-hints', tree({
      ...good(),
      'src/a.ts': '/* istanbul ignore next */\nx();\n',
      'src/b.ts': '// c8 ignore start\ny();\n',
      'src/core/pool/plan.ts': `x;\n    ${HINT}\n    if (somethingElse) return 1;\n`,
    }));
    expect(r.code).toBe(1);
    expect(r.out).toContain('FAIL ignore-hints: src/a.ts:1:');
    expect(r.out).toContain('FAIL ignore-hints: src/b.ts:1:');
    expect(r.out).toContain('FAIL ignore-hints: src/core/pool/plan.ts:2:');
  });
  test('FAILS when a documented hint is gone (the count is two, and the docs must change with it)', () => {
    const r = run('ignore-hints', tree({ 'src/core/amm/liquidity.ts': good()['src/core/amm/liquidity.ts'], 'src/x.ts': 'x\n' }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL ignore-hints: found 1 hint\(s\), the docs say 2 \(src\/core\/pool\/plan\.ts has none\)/);
  });
  test('FAILS when it scans nothing', () => {
    const r = run('ignore-hints', tree({ 'README.md': 'x\n' }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/scanned zero files/);
  });
});

describe('no-ts-directives', () => {
  // Built from pieces so this file does not contain the directives itself.
  const NOCHECK = `// @ts-${'nocheck'}`;
  const IGNORE = `// @ts-${'ignore'}`;
  test('FAILS on a nocheck or ignore directive in any script, naming file, line and the rule', () => {
    const r = run('no-ts-directives', tree({
      'scripts/release/a.mjs': `${NOCHECK}\nexport {};\n`,
      'scripts/spikes/b.mjs': `x;\n${IGNORE}\ny();\n`,
      'scripts/guards/c.mts': `/* @ts-${'nocheck'} */\n`,
      'scripts/ok.mjs': '// @ts-check\nexport {};\n',
    }));
    expect(r.code).toBe(1);
    expect(r.out).toContain(`FAIL no-ts-directives: scripts/release/a.mjs:1: carries a type-check escape directive; fix the type instead (DECISIONS 251)`);
    expect(r.out).toContain('FAIL no-ts-directives: scripts/spikes/b.mjs:2:');
    expect(r.out).toContain('FAIL no-ts-directives: scripts/guards/c.mts:1:');
    expect(r.out).not.toContain('scripts/ok.mjs');
  });
  test('passes on scripts with @ts-check and says what it looked at', () => {
    const r = run('no-ts-directives', tree({ 'scripts/a.mjs': '// @ts-check\n', 'src/x.ts': `${NOCHECK}\n` }));
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/OK   no-ts-directives: no escape directive in 1 file\(s\) under scripts\//);
  });
  test('FAILS when scripts/ is missing or empty (a guard that read nothing proves nothing)', () => {
    const r = run('no-ts-directives', tree({ 'src/x.ts': 'x\n' }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL no-ts-directives: .*scripts\/.*nothing was checked/);
  });
});
