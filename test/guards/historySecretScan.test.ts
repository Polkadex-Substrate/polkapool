// scripts/release/history-secret-scan.sh (S10-9 prep): the repo's no-secrets
// source patterns over every commit of git history, reporting commit and path
// and never the matched value.
import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { childEnv } from './childEnv.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const made: string[] = [];
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

const GIT_ID = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
// Secret-looking values built from pieces so this file holds none.
const TOKEN = `gh${'p'}_${'A1b2C3d4E5'.repeat(3)}${'abcdef'}`; // 36 chars after ghp_
const AWS = `AK${'IA'}${'ABCDEFGHIJKLMNOP'}`;
const PASSWORD = 'correct-horse-battery-staple-9';
// A real-looking key body: 64 base64 characters (an ed25519 PKCS#8 key is 64).
const BODY = `${'MC4CAQAwBQYDK2VwBCIEI'}${'Zk3xQ9vLw0TnR7aYb2PdUe5HcJmGs8FiOq1Vt4XyNAB'}`;
const HEADER = `-----BEGIN ${'PRIVATE'} KEY-----`;

function git(dir: string, ...args: string[]): string {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: childEnv(GIT_ID) });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout.trim();
}
/** A repo with one commit per entry: files written (null deletes), then committed. Returns the dir and the commit ids. */
function repo(commits: Array<Record<string, string | null>>): { dir: string; ids: string[] } {
  const dir = mkdtempSync(join(tmpdir(), 'polkapool-hist-'));
  made.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  const ids: string[] = [];
  for (const files of commits) {
    for (const [p, body] of Object.entries(files)) {
      if (body === null) { rmSync(join(dir, p)); continue; }
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      writeFileSync(join(dir, p), body);
    }
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'c');
    ids.push(git(dir, 'rev-parse', 'HEAD'));
  }
  return { dir, ids };
}
function scan(dir: string, env: Record<string, string> = {}) {
  const r = spawnSync('bash', [join(REPO, 'scripts/release/history-secret-scan.sh')], { encoding: 'utf8', env: childEnv({ HISTORY_SCAN_ROOT: dir, ...env }) });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
}

describe('history-secret-scan.sh', () => {
  test('a clean history passes and says how many commits it read', () => {
    const { dir } = repo([{ 'a.txt': 'hello\n' }, { 'b.txt': 'world\n' }]);
    const r = scan(dir);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/OK   history-secret-scan: no secret-looking string in 2 commit\(s\)/);
  });

  test('a secret added in one commit and deleted in the next is still found: commit and path, never the value', () => {
    const { dir, ids } = repo([{ 'a.txt': 'x\n' }, { 'config/env.ts': `export const t = '${TOKEN}';\n` }, { 'config/env.ts': null }]);
    const r = scan(dir);
    expect(r.code).toBe(1);
    expect(r.out).toContain(`FAIL history-secret-scan: commit ${ids[1]!.slice(0, 12)} path config/env.ts`);
    expect(r.out).toMatch(/FAIL history-secret-scan: 1 hit\(s\) in 1 commit\(s\)/);
    expect(r.out).not.toContain(TOKEN);
    expect(r.out).not.toContain(TOKEN.slice(0, 12));
  });

  test('finds a key block, an AWS id and a long quoted password; each file counted once per commit', () => {
    const { dir, ids } = repo([{
      'k.pem': `-----BEGIN ${'RSA PRIVATE'} KEY-----\n${BODY}\n-----END ${'RSA PRIVATE'} KEY-----\n`,
      'aws.txt': `${AWS}\nand again ${AWS}\n`,
      'src/p.ts': `const PassWord = "${PASSWORD}";\n`,
    }]);
    const r = scan(dir);
    expect(r.code).toBe(1);
    for (const p of ['k.pem', 'aws.txt', 'src/p.ts']) expect(r.out).toContain(`commit ${ids[0]!.slice(0, 12)} path ${p}`);
    expect(r.out).toMatch(/3 hit\(s\) in 1 commit\(s\)/);
    for (const v of [AWS, PASSWORD, 'BEGIN RSA']) expect(r.out).not.toContain(v);
  });

  test('an unquoted assignment in history is found, by commit and path, never the value; ordinary code with secret-looking names is not', () => {
    const hex = `0x${'ab12cd34'.repeat(8)}`;
    const words = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
    const clean = repo([{ 'src/a.ts': 'const key = x;\nconst apiKey = process.env.POLKAPOOL_API_KEY;\n  apiKey: someLongIdentifierNameHere,\nPRIVATE_KEY=changeme\nsecret: ${{ secrets.DEPLOY_SECRET_NAME }}\n' }]);
    const c = scan(clean.dir);
    expect(c.code, c.out).toBe(0);
    const { dir, ids } = repo([
      { 'a.txt': 'x\n' },
      { 'deploy/.env': `PRIVATE_KEY=${hex}\n`, 'ci/x.sh': 'export API_TOKEN=abcdefghijklmnop1234\n' },
      { 'ci/c.yml': 'env:\n  client_secret: abcdefghijklmnopqrstuv\n', 'w.env': `MNEMONIC=${words}\n` },
    ]);
    const r = scan(dir);
    expect(r.code).toBe(1);
    for (const [i, p] of [[1, 'deploy/.env'], [1, 'ci/x.sh'], [2, 'ci/c.yml'], [2, 'w.env']] as const) {
      expect(r.out).toContain(`FAIL history-secret-scan: commit ${ids[i]!.slice(0, 12)} path ${p}`);
    }
    expect(r.out).toMatch(/4 hit\(s\) in 2 commit\(s\)/);
    for (const v of [hex, 'abcdefghijklmnop1234', 'abcdefghijklmnopqrstuv', 'abandon ability']) expect(r.out).not.toContain(v);
  });

  test('a key header literal alone is not a hit (format checks in code, a stub body, a body-less comment); a header followed by a key body is, in each layout', () => {
    const lits = repo([{
      'lib/s.ts': `export const isPem = (s: string) => s.includes('${HEADER}');\nconst re = /${HEADER}/;\n`,
      'test/t.ts': `const stub = '${HEADER}\\nAAAA\\n-----END ${'PRIVATE'} KEY-----';\nconst start = '${HEADER}\\nMC4CAQAwBQYDK2VwBCIEI';\n`,
      'doc.md': `${HEADER}\n\nthe next line is blank\n`,
    }]);
    const a = scan(lits.dir);
    expect(a.code, a.out).toBe(0);
    const kinds: Array<[string, string]> = [
      ['next line', `${HEADER}\n${BODY}\n`],
      ['same line, escaped newline', `const k = '${HEADER}\\n${BODY}\\n';\n`],
      ['same line, space', `${HEADER} ${BODY}\n`],
      ['indented next line', `  ${HEADER}\n    ${BODY}\n`],
    ];
    for (const [name, text] of kinds) {
      const { dir, ids } = repo([{ 'a.txt': 'x\n' }, { 'keys/k.txt': text }]);
      const r = scan(dir);
      expect(r.code, name).toBe(1);
      expect(r.out, name).toContain(`commit ${ids[1]!.slice(0, 12)} path keys/k.txt`);
      expect(r.out, name).not.toContain(BODY.slice(0, 20));
    }
  });

  test('every ref is read: a secret only on a side branch is found', () => {
    const { dir } = repo([{ 'a.txt': 'x\n' }]);
    git(dir, 'checkout', '-q', '-b', 'side');
    writeFileSync(join(dir, 's.txt'), `${AWS}\n`);
    git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 's');
    git(dir, 'checkout', '-q', 'main');
    const r = scan(dir);
    expect(r.code).toBe(1);
    expect(r.out).toContain('path s.txt');
  });

  test('the same exclusions as the working-tree guard: marked fixtures, the guard files that hold the patterns, binaries and lockfiles', () => {
    const { dir } = repo([{
      'a.ts': `const t = '${TOKEN}'; // secret-scan: test-fixture\n`,
      'k.pem': `-----BEGIN ${'EC PRIVATE'} KEY----- secret-scan: format-header\n`,
      'scripts/guards/no-secrets.sh': `${AWS}\n`,
      'test/guards/g.test.ts': `${AWS}\n`,
      'logo.png': `${AWS}\n`,
      'package-lock.json': `${AWS}\n`,
    }]);
    const r = scan(dir);
    expect(r.code, r.out).toBe(0);
  });

  test('only added lines count: a secret that was in the tree before the first scanned change but removed is reported once, in the commit that added it', () => {
    const { dir, ids } = repo([{ 'a.txt': `${AWS}\n` }, { 'a.txt': 'clean\n' }, { 'b.txt': 'more\n' }]);
    const r = scan(dir);
    expect(r.out.match(/FAIL history-secret-scan: commit /g)).toHaveLength(1);
    expect(r.out).toContain(ids[0]!.slice(0, 12));
  });

  test('not a git repository, or no commits: one FAIL naming it, never a pass on nothing', () => {
    const empty = mkdtempSync(join(tmpdir(), 'polkapool-hist-')); made.push(empty);
    const a = scan(empty);
    expect(a.code).toBe(1);
    expect(a.out).toMatch(/FAIL history-secret-scan: .* is not a git repository/);
    const none = mkdtempSync(join(tmpdir(), 'polkapool-hist-')); made.push(none);
    git(none, 'init', '-q', '-b', 'main');
    const b = scan(none);
    expect(b.code).toBe(1);
    expect(b.out).toMatch(/FAIL history-secret-scan: no commits found/);
  });
});
