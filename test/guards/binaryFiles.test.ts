// Guards must not depend on grep's binary-file message. GNU grep (3.5+) writes
// "binary file matches" to stderr; BSD grep (macOS) writes "Binary file X
// matches" to STDOUT, which a guard reads as a finding. These tests put a stub
// grep first on PATH that behaves like BSD grep, so the failure shows on Linux.

import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const made: string[] = [];
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

// A grep that delegates to the real one but, like BSD grep, prints
// "Binary file F matches" on stdout (exit 0) for a file holding a NUL byte and
// a match when neither -I nor -a is given. -l, -q and -c behave normally.
const STUB = readFileSync(join(REPO, 'test/guards/bsd-grep-stub.sh'), 'utf8');

let stubDir: string | undefined;
function stubPath(): string {
  if (stubDir) return stubDir;
  stubDir = mkdtempSync(join(tmpdir(), 'polkapool-bsdgrep-'));
  made.push(stubDir);
  writeFileSync(join(stubDir, 'grep'), STUB);
  chmodSync(join(stubDir, 'grep'), 0o755);
  return stubDir;
}
const REAL_GREP = spawnSync('bash', ['-c', 'command -v grep'], { encoding: 'utf8' }).stdout.trim();

function tree(files: Record<string, string | Buffer>): string {
  const root = mkdtempSync(join(tmpdir(), 'polkapool-bin-'));
  made.push(root);
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  return root;
}

function run(guard: string, root?: string, env: Record<string, string> = {}): { code: number; out: string; err: string } {
  const r = spawnSync('bash', [join(REPO, 'scripts/guards', `${guard}.sh`)], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${stubPath()}:${process.env.PATH}`,
      BSD_REAL_GREP: REAL_GREP,
      ...(root ? { GUARD_ROOT: root } : {}),
      ...env,
    },
  });
  return { code: r.status ?? -1, out: r.stdout ?? '', err: r.stderr ?? '' };
}

/** NUL first, so the file is binary to every grep, then the text that matches. */
const bin = (text: string): Buffer => Buffer.concat([Buffer.from([0x89, 0x50, 0x00, 0x01]), Buffer.from(text), Buffer.from([0x00, 0xff])]);
const EM = String.fromCharCode(0x2014);

describe('the BSD grep stub', () => {
  test('prints the binary-file message on stdout without -I, and nothing with -I', () => {
    const root = tree({ 'b.bin': bin('hello needle'), 't.txt': 'needle\n' });
    const sh = (flags: string) => spawnSync('bash', ['-c', `grep ${flags} needle b.bin t.txt`], { cwd: root, encoding: 'utf8', env: { ...process.env, PATH: `${stubPath()}:${process.env.PATH}`, BSD_REAL_GREP: REAL_GREP } }).stdout;
    expect(sh('-n')).toMatch(/Binary file b\.bin matches/);
    expect(sh('-nI')).not.toMatch(/Binary file/);
    expect(sh('-nI')).toMatch(/t\.txt:1:needle/);
  });
});

interface Case {
  guard: string;
  env?: Record<string, string>;
  /** A binary file that holds what the guard looks for. It must not fail the guard. */
  binary: Record<string, Buffer>;
  /** The same content as text. It must fail with a readable message. */
  text: Record<string, string>;
  /** Files both trees need so the guard has something to read. */
  base?: Record<string, string>;
  message: RegExp;
}

const SOURCE_CASES: Case[] = [
  { guard: 'dashes', binary: { 'docs/shot.png': bin(`a ${EM} b`) }, text: { 'docs/a.md': `a ${EM} b\n` }, message: /FAIL dashes: docs\/a\.md:1: contains an en or em dash/ },
  {
    guard: 'keyed-url',
    binary: { 'assets/blob.bin': bin("wss://lb.drpc.org/ogws?dkey=0123456789abcdef0123456789abcdef and polkadex.api.onfinality.io") },
    text: { 'src/a.ts': "export const u = 'wss://lb.drpc.org/ogws?dkey=0123456789abcdef0123456789abcdef';\n" },
    message: /FAIL keyed-url: src\/a\.ts:1: wss:\/\/lb\.drpc\.org.*looks like a key/,
  },
  { guard: 'keyed-url', binary: { 'assets/blob.bin': bin('polkadex.api.onfinality.io/public-ws') }, text: { 'src/b.ts': "export const d = 'wss://polkadex.api.onfinality.io/public-ws';\n" }, message: /FAIL keyed-url: src\/b\.ts:1: dead RPC vendor/ },
  { guard: 'config-literals', binary: { 'src/a.ts': bin('const x = { chainId: 11155111 };') }, text: { 'src/a.ts': 'const x = { chainId: 11155111 };\n' }, message: /FAIL config-literals: src\/a\.ts:1/ },
  {
    guard: 'ignore-hints',
    base: {
      'src/core/pool/plan.ts': '/* v8 ignore if -- @preserve */\nif (pdexOptimal > plan.pdexDesired) {}\n',
      'src/core/amm/liquidity.ts': '/* v8 ignore if -- @preserve */\nif (amount1Optimal > a1Desired) {}\n',
    },
    binary: { 'src/a.ts': bin('/* v8 ignore next */') },
    text: { 'src/a.ts': '/* v8 ignore next */\nexport const a = 1;\n' },
    message: /FAIL ignore-hints: src\/a\.ts/,
  },
  { guard: 'core-purity', base: { 'src/core/ok.ts': 'export const ok = 1;\n' }, binary: { 'src/core/a.ts': bin('export const w = window;') }, text: { 'src/core/a.ts': 'export const w = window;\n' }, message: /FAIL core-purity: .*a\.ts:1/ },
  { guard: 'no-ts-directives', base: { 'scripts/ok.ts': 'export const ok = 1;\n' }, binary: { 'scripts/a.ts': bin('// @ts-' + 'ignore') }, text: { 'scripts/a.ts': '// @ts-' + 'ignore\n' }, message: /FAIL no-ts-directives: scripts\/a\.ts:1/ },
  { guard: 'sdk-confinement', base: { 'src/ok.ts': 'export const ok = 1;\n' }, binary: { 'src/a.ts': bin("import x from '@hyperbridge/sdk';") }, text: { 'src/a.ts': "import x from '@hyperbridge/sdk';\n" }, message: /FAIL sdk-confinement: src\/a\.ts:1: imports @hyperbridge\/sdk/ },
];

describe.each(SOURCE_CASES)('$guard skips a binary file and still reads text', (c) => {
  test('a binary file holding the match passes, with no binary-file message', () => {
    const r = run(c.guard, tree({ ...(c.base ?? {}), ...c.binary }), c.env);
    expect(r.out + r.err).not.toMatch(/Binary file/i);
    expect(r.code, r.out + r.err).toBe(0);
  });
  test('the same content as text fails with the readable message', () => {
    const r = run(c.guard, tree({ ...(c.base ?? {}), ...c.text }), c.env);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(c.message);
    expect(r.out).not.toMatch(/Binary file/i);
  });
});

// Secret and bypass scans read a binary as text: a token hidden behind a NUL
// byte must still be found, and found the same way on every grep.
const GOOD_HTML = '<!doctype html><html><head></head><body>status-gate-v1</body></html>';
const TOKEN = 'AKIA' + 'ABCDEFGHIJKLMNOP';
describe('secret and bypass scans read binaries as text, on every grep', () => {
  test('no-secrets (dist): a token inside a binary fails with file and line, no binary-file message', () => {
    const r = run('no-secrets', tree({ 'dist/index.html': GOOD_HTML, 'dist/assets/blob.bin': bin(`key ${TOKEN} end`) }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL no-secrets: dist\/assets\/blob\.bin:1 \(known token format/);
    expect(r.out).not.toMatch(/Binary file/i);
  });
  test('no-secrets (source): a token inside a binary fails with file and line, no binary-file message', () => {
    const r = run('no-secrets', tree({ 'tools/blob.dat': bin(`key ${TOKEN} end`), 'tools/ok.ts': 'export const ok = 1;\n' }), { NO_SECRETS_SOURCE_ONLY: '1' });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL no-secrets: tools\/blob\.dat:1 \(known token format/);
    expect(r.out).not.toMatch(/Binary file/i);
  });
  test('no-secrets: a clean binary passes', () => {
    const r = run('no-secrets', tree({ 'dist/index.html': GOOD_HTML, 'dist/assets/blob.bin': bin('nothing here') }));
    expect(r.code, r.out).toBe(0);
  });
  test('no-dev-bypass: the marker inside a binary fails with file and line', () => {
    const r = run('no-dev-bypass', tree({ 'dist/index.html': GOOD_HTML, 'dist/assets/blob.bin': bin('POLKAPOOL_DEV_STATUS_BYPASS') }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL no-dev-bypass: dist\/assets\/blob\.bin:1:POLKAPOOL_DEV_STATUS_BYPASS/);
    expect(r.out).not.toMatch(/Binary file/i);
  });
  test('no-test-signer: the marker inside a binary fails with file and line', () => {
    const r = run('no-test-signer', tree({ 'dist/index.html': GOOD_HTML, 'dist/assets/blob.bin': bin('POLKAPOOL_TEST_SIGNER') }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL no-test-signer: dist\/assets\/blob\.bin:1:POLKAPOOL_TEST_SIGNER/);
    expect(r.out).not.toMatch(/Binary file/i);
  });
});

// The stub starts a shell for every grep call, and keyed-url makes about 4300
// of them over the tracked tree: 3.6 s here against 1.7 s without the stub
// (dashes 0.6 s, the other guards under 0.4 s each). Process spawning is much
// slower on macOS, where one run passed 30 s, so this block gets an explicit
// budget instead of the 30 s default. The test proves behaviour, not speed.
const REAL_TREE_TIMEOUT_MS = 180_000;
describe('the real tree under BSD grep behaviour', { timeout: REAL_TREE_TIMEOUT_MS }, () => {
  test.each(['dashes', 'keyed-url', 'config-literals', 'ignore-hints', 'core-purity', 'no-ts-directives', 'sdk-confinement'])('%s passes', (guard) => {
    const r = run(guard);
    expect(r.code, r.out + r.err).toBe(0);
  });
  test('no-secrets (source only) passes', () => {
    const r = run('no-secrets', undefined, { NO_SECRETS_SOURCE_ONLY: '1' });
    expect(r.code, r.out + r.err).toBe(0);
  });
});
