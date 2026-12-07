// scripts/release/release-artifact.sh (DECISIONS 271, review 2026-12-06 H1):
// the verify job of .github/workflows/deploy-testnet.yml stages the checked
// release (dist and the Worker source) and publishes its filesDigest; the
// deploy job checks the downloaded copy before it uploads anything. The
// script runs in a throwaway git repository with stand-in guards and npm;
// dist and its manifest are made by the project's own manifest code, so the
// stock-tool recomputation in the script is held to the definition in
// scripts/release/lib/manifest.ts.
import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { childEnv } from './childEnv.ts';
import { buildManifest, manifestText, readTree, readWorkerSources } from '../../scripts/release/lib/manifest.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = mkdtempSync(join(tmpdir(), 'polkapool-relart-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));
let n = 0;

interface Setup { network?: string; commit?: string; noDist?: boolean; statusJson?: boolean; tamper?: boolean; nullsFail?: boolean; guardsFail?: boolean }
function setup(o: Setup = {}) {
  const dir = join(TMP, `r${++n}`), repo = join(dir, 'repo'), bin = join(dir, 'bin'), log = join(dir, 'calls');
  for (const d of [bin, join(repo, 'scripts/release'), join(repo, 'scripts/guards'), join(repo, 'worker')]) mkdirSync(d, { recursive: true });
  if (existsSync(join(REPO, 'scripts/release/release-artifact.sh'))) copyFileSync(join(REPO, 'scripts/release/release-artifact.sh'), join(repo, 'scripts/release/release-artifact.sh'));
  for (const f of ['worker/index.ts', 'worker/notFound.ts', 'wrangler.jsonc']) copyFileSync(join(REPO, f), join(repo, f));
  writeFileSync(join(repo, '.gitignore'), 'dist/\n');
  const put = (p: string, body: string) => { writeFileSync(p, `#!/usr/bin/env bash\n${body}\n`); chmodSync(p, 0o755); };
  put(join(repo, 'scripts/guards/mainnet-nulls.sh'), `echo "mainnet-nulls RELEASE_NETWORK=$RELEASE_NETWORK" >> "${log}"; exit ${o.nullsFail ? 1 : 0}`);
  put(join(bin, 'npm'), `echo "npm $* RELEASE_NETWORK=$RELEASE_NETWORK" >> "${log}"; exit ${o.guardsFail ? 1 : 0}`);
  const git = (...a: string[]) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', env: childEnv({ GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }) });
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'release');
  const short = git('rev-parse', '--short=12', 'HEAD').stdout.trim();
  let digest = '';
  if (!o.noDist) {
    const dist = join(repo, 'dist');
    mkdirSync(join(dist, 'assets'), { recursive: true });
    writeFileSync(join(dist, 'index.html'), '<!doctype html>\n');
    writeFileSync(join(dist, 'assets/app-9f8e.js'), 'console.log(2);\n');
    writeFileSync(join(dist, 'assets/z last.css'), 'a{}\n');
    writeFileSync(join(dist, 'version.json'), `${JSON.stringify({ name: 'polkapool', version: '0.1.0', commit: o.commit ?? short, network: o.network ?? 'polkadex-testnet' }, null, 2)}\n`);
    const m = buildManifest(readTree(dist), { name: 'polkapool', version: '0.1.0', commit: short, network: 'polkadex-testnet' }, undefined, undefined, readWorkerSources(repo));
    writeFileSync(join(dist, 'release-manifest.json'), manifestText(m));
    digest = m.filesDigest;
    if (o.statusJson) writeFileSync(join(dist, 'status.json'), '{}\n');
    if (o.tamper) writeFileSync(join(dist, 'index.html'), '<!doctype html><script>x</script>\n');
  }
  const out = join(dir, 'github-output');
  writeFileSync(out, '');
  const run = (...args: string[]) => {
    const r = spawnSync('bash', [join(repo, 'scripts/release/release-artifact.sh'), ...args], { cwd: repo, encoding: 'utf8', env: childEnv({ PATH: `${bin}:${process.env.PATH}`, GITHUB_OUTPUT: out }) });
    return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
  };
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []);
  return { dir, repo, digest, run, calls, output: () => readFileSync(out, 'utf8') };
}
const listing = (root: string): string[] => {
  const r = spawnSync('find', ['.', '-type', 'f'], { cwd: root, encoding: 'utf8' });
  return r.stdout.trim().split('\n').sort();
};

describe('stage (verify job): checks the testnet release and hands it over', () => {
  test('runs the mainnet-nulls guard and every guard for testnet, copies dist and the Worker source, and publishes the filesDigest the project\'s manifest code computed', () => {
    const s = setup();
    const to = join(s.dir, 'staged');
    const r = s.run('stage', 'testnet', to);
    expect(r.code, r.out).toBe(0);
    expect(s.calls()).toEqual(['mainnet-nulls RELEASE_NETWORK=polkadex-testnet', 'npm run guards RELEASE_NETWORK=polkadex-testnet']);
    expect(s.output()).toBe(`files_digest=${s.digest}\n`);
    expect(r.out).toContain(`OK   release: staged polkadex-testnet`);
    expect(listing(to)).toEqual(['./dist/assets/app-9f8e.js', './dist/assets/z last.css', './dist/index.html', './dist/release-manifest.json', './dist/version.json', './worker/index.ts', './worker/notFound.ts', './wrangler.jsonc']);
    for (const f of ['worker/index.ts', 'worker/notFound.ts', 'wrangler.jsonc', 'dist/index.html']) expect(readFileSync(join(to, f), 'utf8'), f).toBe(readFileSync(join(s.repo, f), 'utf8'));
  });
  test('the staged folder passes check with the published digest (the round trip the two jobs make)', () => {
    const s = setup();
    const to = join(s.dir, 'staged');
    expect(s.run('stage', 'testnet', to).code).toBe(0);
    const c = s.run('check', 'testnet', to, s.digest);
    expect(c.code, c.out).toBe(0);
    expect(c.out).toContain(`filesDigest ${s.digest}, recomputed here`);
  });
  test.each<[string, Setup, RegExp]>([
    ['no dist', { noDist: true }, /dist\/ is missing or a symlink/],
    ['the mainnet-nulls guard fails', { nullsFail: true }, /the polkadex-testnet configuration is not releasable/],
    ['a guard fails', { guardsFail: true }, /guards failed for polkadex-testnet/],
    ['dist is for mainnet', { network: 'polkadex' }, /the release is for 'polkadex', not polkadex-testnet/],
    ['dist names another commit', { commit: 'abcdefabcdef' }, /the release names commit 'abcdefabcdef', not HEAD/],
    ['dist holds status.json', { statusJson: true }, /the release holds status\.json/],
    ['a dist file changed after the manifest was written', { tamper: true }, /the release files hash to filesDigest [0-9a-f]{64}, but the manifest says/],
  ])('%s: refused, nothing staged and no digest published', (_what, o, re) => {
    const s = setup(o);
    const to = join(s.dir, 'staged');
    const r = s.run('stage', 'testnet', to);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(re);
    expect(existsSync(to)).toBe(false);
    expect(s.output()).toBe('');
  });
  test('an existing target folder is refused', () => {
    const s = setup();
    const to = join(s.dir, 'staged');
    mkdirSync(to);
    expect(s.run('stage', 'testnet', to).out).toContain('exists; stage writes a new folder');
    symlinkSync(join(s.dir, 'nowhere'), join(s.dir, 'link'));
    expect(s.run('stage', 'testnet', join(s.dir, 'link')).code).toBe(1);
  });
});

describe('check (deploy job): the downloaded release before anything is uploaded', () => {
  const staged = () => { const s = setup(); const to = join(s.dir, 'staged'); expect(s.run('stage', 'testnet', to).code).toBe(0); return { ...s, to }; };
  test.each<[string, (to: string, repo: string) => void, RegExp]>([
    ['a changed dist file', (to) => writeFileSync(join(to, 'dist/index.html'), 'changed\n'), /the release files hash to filesDigest/],
    ['an added dist file', (to) => writeFileSync(join(to, 'dist/extra.js'), 'x\n'), /the release files hash to filesDigest/],
    ['a removed dist file', (to) => rmSync(join(to, 'dist/assets/app-9f8e.js')), /the release files hash to filesDigest/],
    ['a changed manifest', (to) => writeFileSync(join(to, 'dist/release-manifest.json'), readFileSync(join(to, 'dist/release-manifest.json'), 'utf8').replace(/"filesDigest": "[0-9a-f]{64}"/, `"filesDigest": "${'1'.repeat(64)}"`)), /the release files hash to filesDigest [0-9a-f]{64}, but the manifest says 1{64}/],
    ['a Worker source that differs from the checkout', (to) => writeFileSync(join(to, 'wrangler.jsonc'), '{}\n'), /wrangler\.jsonc in the release differs from this checkout/],
    ['a missing Worker source file', (to) => rmSync(join(to, 'worker/notFound.ts')), /outside dist the release must hold exactly/],
    ['a file outside dist', (to) => writeFileSync(join(to, 'package.json'), '{}\n'), /outside dist the release must hold exactly/],
    ['a symlink in dist', (to) => symlinkSync('/etc/hostname', join(to, 'dist/assets/l.js')), /not a regular file or a folder/],
    ['no dist', (to) => rmSync(join(to, 'dist'), { recursive: true }), /has no dist folder/],
    ['a status.json in dist', (to) => writeFileSync(join(to, 'dist/status.json'), '{}\n'), /the release holds status\.json/],
  ])('%s is refused', (_what, spoil, re) => {
    const s = staged();
    spoil(s.to, s.repo);
    const r = s.run('check', 'testnet', s.to, s.digest);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(re);
  });
  test('a digest that is not the recomputed one, or not 64 hex characters, is refused', () => {
    const s = staged();
    expect(s.run('check', 'testnet', s.to, 'e'.repeat(64)).out).toMatch(/but the verify job published e{64}; nothing is uploaded/);
    expect(s.run('check', 'testnet', s.to, 'xyz').out).toMatch(/the expected filesDigest 'xyz' is not 64 hex characters/);
    expect(s.run('check', 'mainnet', s.to, s.digest).out).toMatch(/the release is for 'polkadex-testnet', not polkadex/);
  });
  test('the folder itself may not be a symlink or missing', () => {
    const s = staged();
    symlinkSync(s.to, join(s.dir, 'link'));
    expect(s.run('check', 'testnet', join(s.dir, 'link'), s.digest).out).toContain('is not a folder');
    expect(s.run('check', 'testnet', join(s.dir, 'missing'), s.digest).out).toContain('is not a folder');
  });
  test.each([[[]], [['stage']], [['stage', 'devnet', '/x']], [['check', 'testnet', '/x']], [['stage', 'testnet', '/x', 'y']], [['publish', 'testnet', '/x']], [['stage', 'testnet', '']]])('wrong arguments %j print the usage', (args) => {
    const s = setup({ noDist: true });
    const r = s.run(...args);
    expect(r.code).toBe(1);
    expect(r.out).toContain('usage: bash scripts/release/release-artifact.sh');
  });
});
