// scripts/guards/status-min-seq.sh (DECISIONS 264): a network's status.minSeq never goes down. A release that lowered
// it would let an older open file, put back in KV after a halt, open swaps again for a first visit. The guard reads
// the value from the config module of this tree, of every release tag reachable from HEAD (review L1: the highest
// value, not the nearest tag) and of the merge base with the main branch, in throwaway git repositories built here.
import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const made: string[] = [];
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

const ID = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
function git(root: string, ...args: string[]): string {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', env: { ...process.env, ...ID } });
  expect(r.status, r.stdout + r.stderr).toBe(0);
  return r.stdout.trim();
}
function copy(): string {
  const root = mkdtempSync(join(tmpdir(), 'polkapool-minseq-'));
  made.push(root);
  cpSync(join(REPO, 'src'), join(root, 'src'), { recursive: true });
  return root;
}
const NETS = join('src', 'config', 'networks.ts');
/** Sets one network's minSeq in the tree's config (a number, or the source text of any value), or takes the field out
 * (a tree from before DECISIONS 264). */
function setMin(root: string, net: 'TESTNET' | 'MAINNET', v: number | string | null): void {
  const p = join(root, NETS);
  const re = new RegExp(`(export const ${net}[\\s\\S]*?threshold: 2,)(\\n\\s*minSeq: [^,\\n]+,[^\\n]*)?`);
  const before = readFileSync(p, 'utf8');
  expect(re.test(before), `${net} status block`).toBe(true);
  writeFileSync(p, before.replace(re, (_m, head: string) => (v === null ? head : `${head}\n    minSeq: ${v},`)));
}
function commit(root: string, msg: string): void {
  git(root, 'add', '-A'); git(root, 'commit', '-qm', msg);
}
function run(root: string): { code: number; out: string } {
  const r = spawnSync('bash', [join(REPO, 'scripts/guards/status-min-seq.sh')], { encoding: 'utf8', env: { ...process.env, GUARD_ROOT: root } });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
}
/** A git repository whose last release tag v9.9.9-testnet has testnet minSeq 5 and mainnet 2. */
function tagged(): string {
  const root = copy(); git(root, 'init', '-q');
  setMin(root, 'TESTNET', 5); setMin(root, 'MAINNET', 2); commit(root, 'release'); git(root, 'tag', 'v9.9.9-testnet');
  return root;
}

describe('status-min-seq', () => {
  test('FAILS when a network\'s minSeq is below the last release tag, naming the network, both values and the tag', () => {
    const root = tagged(); setMin(root, 'TESTNET', 3);
    const r = run(root);
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('FAIL status-min-seq: src/config/networks.ts: polkadex-testnet status.minSeq 3 is below 5 at the release tag v9.9.9-testnet; it never goes down (DECISIONS 264)');
    expect(r.out).not.toMatch(/FAIL status-min-seq: .*polkadex status\.minSeq/);
    setMin(root, 'TESTNET', 5); setMin(root, 'MAINNET', 1);
    expect(run(root).out).toContain('FAIL status-min-seq: src/config/networks.ts: polkadex status.minSeq 1 is below 2 at the release tag v9.9.9-testnet');
  });
  test('FAILS when a network\'s minSeq is below the merge base with the main branch', () => {
    const root = copy(); git(root, 'init', '-q');
    setMin(root, 'TESTNET', 4); commit(root, 'base');
    git(root, 'update-ref', 'refs/remotes/main/main', 'HEAD');
    const base = git(root, 'rev-parse', '--short=12', 'HEAD');
    setMin(root, 'TESTNET', 6); commit(root, 'branch raises it');
    setMin(root, 'TESTNET', 2);
    const r = run(root);
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain(`FAIL status-min-seq: src/config/networks.ts: polkadex-testnet status.minSeq 2 is below 4 at the merge base ${base} with refs/remotes/main/main`);
  });
  test('passes at or above the reference values, and a reference from before minSeq counts as 0', () => {
    const root = tagged();
    const ok = run(root);
    expect(ok.code, ok.out).toBe(0);
    expect(ok.out).toMatch(/OK   status-min-seq: polkadex-testnet 5, polkadex 2; not below the 1 release tag\(s\) reachable from HEAD \(highest: polkadex-testnet 5 at v9\.9\.9-testnet, polkadex 2 at v9\.9\.9-testnet\)/);
    setMin(root, 'TESTNET', 1000);
    expect(run(root).code).toBe(0);
    const old = copy(); git(old, 'init', '-q');
    setMin(old, 'TESTNET', null); setMin(old, 'MAINNET', null); commit(old, 'before DECISIONS 264'); git(old, 'tag', 'v0.0.1-testnet');
    setMin(old, 'TESTNET', 0); setMin(old, 'MAINNET', 0);
    const r = run(old);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/not below the 1 release tag\(s\) reachable from HEAD/);
  });
  // Review L1: git describe takes the nearest tag. A hotfix tagged from an older release (minSeq 0) and merged back is
  // nearer than the release that raised minSeq to 1000; lowering to 0 must still fail against the 1000.
  test('FAILS against the highest value among the release tags, not the nearest tag (review L1)', () => {
    const root = copy(); git(root, 'init', '-q'); git(root, 'checkout', '-q', '-b', 'main');
    setMin(root, 'TESTNET', 0); commit(root, 'v0.1.0'); git(root, 'tag', 'v0.1.0-testnet');
    setMin(root, 'TESTNET', 1000); commit(root, 'raise after a halt'); git(root, 'tag', 'v0.2.0-testnet');
    git(root, 'checkout', '-q', '-b', 'hotfix', 'v0.1.0-testnet');
    for (const n of [1, 2, 3]) { writeFileSync(join(root, `hotfix-${n}.txt`), `${n}\n`); commit(root, `hotfix ${n}`); }
    git(root, 'tag', 'v0.1.1-testnet');
    git(root, 'checkout', '-q', 'main'); git(root, 'merge', '-q', '--no-ff', '--no-edit', 'hotfix');
    // The hotfix tag is the nearer one (fewer commits from HEAD), which is what made the old guard's git describe pick
    // it. Counted with rev-list, not asserted through git describe: describe's choice among tags differs across git
    // versions when commits share a timestamp (CI's git picked v0.2.0-testnet here), and the guard no longer uses it.
    const behind = (tag: string) => Number(git(root, 'rev-list', '--count', `${tag}..HEAD`));
    expect(behind('v0.1.1-testnet')).toBeLessThan(behind('v0.2.0-testnet'));
    setMin(root, 'TESTNET', 0);
    const r = run(root);
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('FAIL status-min-seq: src/config/networks.ts: polkadex-testnet status.minSeq 0 is below 1000 at the release tag v0.2.0-testnet');
    setMin(root, 'TESTNET', 1000);
    const ok = run(root);
    expect(ok.code, ok.out).toBe(0);
    expect(ok.out).toMatch(/not below the 3 release tag\(s\) reachable from HEAD \(highest: polkadex-testnet 1000 at v0\.2\.0-testnet, /);
  });
  // Review L4: NaN < was is false, so NaN printed OK. The app refuses such a config too, but the guard must say so.
  test.each(['NaN', '-1', '1.5', 'Infinity', "'3'", 'null'])('FAILS when this tree\'s minSeq is %s, not a safe whole number (review L4)', (v) => {
    const root = tagged(); setMin(root, 'TESTNET', v);
    const r = run(root);
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('FAIL status-min-seq: src/config/networks.ts: polkadex-testnet status.minSeq');
    expect(r.out).toContain('is not a safe whole number, 0 or more');
    expect(r.out).not.toMatch(/^OK /m);
  });
  test('FAILS when a reference commit\'s minSeq is not a safe whole number, rather than counting it as 0', () => {
    const root = copy(); git(root, 'init', '-q');
    setMin(root, 'TESTNET', 'NaN'); commit(root, 'broken'); git(root, 'tag', 'v9.9.9-testnet');
    setMin(root, 'TESTNET', 0);
    const r = run(root);
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('FAIL status-min-seq: polkadex-testnet status.minSeq NaN at the release tag v9.9.9-testnet is not a safe whole number, 0 or more');
  });
  test('FAILS when there is nothing to compare with, or the config cannot be read', () => {
    const plain = copy();
    const r = run(plain);
    expect(r.code, r.out).toBe(1);
    expect(r.out).toMatch(/FAIL status-min-seq: no release tag and no main branch to compare with/);
    const none = copy(); git(none, 'init', '-q'); commit(none, 'only');
    expect(run(none).out).toMatch(/FAIL status-min-seq: no release tag and no main branch to compare with/);
    const broken = tagged(); rmSync(join(broken, NETS));
    const b = run(broken);
    expect(b.code, b.out).toBe(1);
    expect(b.out).toMatch(/FAIL status-min-seq: cannot read .*networks\.ts/);
  });
  test('passes on this repository, and CI fetches the history and tags it compares with', () => {
    const r = spawnSync('bash', [join(REPO, 'scripts/guards/status-min-seq.sh')], { encoding: 'utf8' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toMatch(/OK   status-min-seq: polkadex-testnet \d+, polkadex \d+; not below /);
    const ci = readFileSync(join(REPO, '.github/workflows/ci.yml'), 'utf8');
    const check = ci.slice(ci.indexOf('  check:'), ci.indexOf('\n  e2e:'));
    expect(check).toMatch(/uses: actions\/checkout@[0-9a-f]{40} # v[\d.]+\n\s+with:\n(\s+[a-z-]+: .+\n)*\s+fetch-depth: 0\n/);
    expect(spawnSync('bash', [join(REPO, 'scripts/guards/run-all.sh'), '--list'], { encoding: 'utf8' }).stdout.split('\n')).toContain('status-min-seq');
  });
});

// Review M1: the incident step is one line in src/config/networks.ts, and the pre-signed halt file of section 7b stays.
describe('docs/RELEASE.md sections 7a and 7b', () => {
  const doc = readFileSync(join(REPO, 'docs/RELEASE.md'), 'utf8');
  const a = doc.slice(doc.indexOf('### 7a.'), doc.indexOf('### 7b.')), b = doc.slice(doc.indexOf('### 7b.'), doc.indexOf('## 8.'));
  test('7a: the raise is a one-line change of minSeq in src/config/networks.ts that needs no test edit, then the deploy and the token roll', () => {
    expect(a).toMatch(/1\. Change one line: that network's `minSeq` in `src\/config\/networks\.ts`/);
    expect(a).toMatch(/No test\s+needs editing/);
    expect(a).toMatch(/2\. Roll the status token/);
    expect(a).toMatch(/3\. Reopening then needs a file above it/);
  });
  test('7b: the pre-signed halt intent closes everything at sequence 1000 and parses with the signing tools\' own parser', async () => {
    const { parseIntent, closedFeatures } = await import('../../scripts/release/lib/status.ts');
    const text = /cat > ~\/polkapool-halt-intent\.json <<'EOF'\n([\s\S]*?)\nEOF\n/.exec(b)?.[1];
    expect(text).toBeDefined();
    const r = parseIntent(text!);
    expect(r.ok, r.ok ? '' : r.error).toBe(true);
    if (!r.ok) return;
    expect(r.value).toMatchObject({ network: 'polkadex-testnet', sequence: 1000, swapsOpen: false, poolOpen: false, moveOpen: false, message: 'investigating' });
    expect(closedFeatures(r.value).length).toBeGreaterThan(0);
    expect(b).toContain('bash scripts/release/status-publish.sh testnet ~/polkapool-halt-testnet.json');
  });
});
