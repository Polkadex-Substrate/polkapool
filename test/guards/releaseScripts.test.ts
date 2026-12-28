// The release command line scripts, run as a key holder and the release
// person would run them, with throwaway test keys made in a temp dir (never
// committed). Also the refusals of build.sh and deploy-cloudflare.sh that
// happen before anything is built or any network is touched.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { childEnv } from './childEnv.ts';
import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { legacyBody, legacySigFile } from '../helpers/legacyStatus.ts';
import { TESTNET } from '../../src/config/networks.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = mkdtempSync(join(tmpdir(), 'polkapool-status-'));
// status-verify.mjs holds files to this checkout's testnet minSeq (DECISIONS 264), so the sequences signed here count up
// from it (review M1): raising it after a halt needs no edit here.
const BASE = TESTNET.status.minSeq;
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

function node(script: string, args: string[]) {
  const r = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', join(REPO, 'scripts/release', script), ...args], { encoding: 'utf8', cwd: REPO, env: childEnv() });
  return { code: r.status ?? -1, out: r.stdout, err: r.stderr };
}
function bash(script: string, args: string[], env: Record<string, string>) {
  // deploy-cloudflare.sh creates .deploy/logs and .deploy/history under its own root, so it runs
  // from a temporary copy of what it reads, never the real checkout (audit REL-22).
  let root = REPO;
  if (script === 'deploy-cloudflare.sh') {
    root = mkdtempSync(join(TMP, 'deploy-root-'));
    cpSync(join(REPO, 'scripts'), join(root, 'scripts'), { recursive: true });
    for (const f of ['wrangler.jsonc', '.npmrc', '.env.example', 'package.json']) cpSync(join(REPO, f), join(root, f));
  }
  const r = spawnSync('bash', [join(root, 'scripts/release', script), ...args], { encoding: 'utf8', cwd: root, env: childEnv(env) });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
}

describe('status key ceremony and signing, end to end with test keys', () => {
  // The three test keys and the intent every test signs are made before any test, so the
  // tests share no order (they used to be made by the first two tests; vitest --sequence.shuffle).
  const pubs: string[] = [];
  const made: Array<{ code: number; out: string }> = [];
  beforeAll(() => {
    for (const n of ['a', 'b', 'c']) {
      const r = node('status-keygen.mjs', ['--network', 'polkadex-testnet', '--out', join(TMP, `${n}.pem`), '--test-key']);
      made.push(r); pubs.push(r.out.trim());
    }
    const now = Math.floor(Date.now() / 1000);
    writeFileSync(join(TMP, 'intent.json'), JSON.stringify({ network: 'polkadex-testnet', sequence: BASE + 1, issuedAt: now - 60, swapsOpen: true, poolOpen: true, moveOpen: false, message: 'maintenance' }));
  });
  test('keygen prints only the public key, writes a 0600 marked test key, refuses the repo and overwrites', () => {
    for (const r of made) {
      expect(r.code).toBe(0);
      expect(r.out).toMatch(/^0x[0-9a-f]{64}\n$/);
    }
    expect(statSync(join(TMP, 'a.pem')).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(TMP, 'a.pem'), 'utf8')).toMatch(/^POLKAPOOL_TEST_SIGNER/);
    const again = node('status-keygen.mjs', ['--network', 'polkadex-testnet', '--out', join(TMP, 'a.pem'), '--test-key']);
    expect(again.code).toBe(1);
    expect(again.err).toMatch(/already exists/);
    expect(again.out).toBe('');
    const inRepo = node('status-keygen.mjs', ['--network', 'polkadex-testnet', '--out', join(REPO, 'k.pem'), '--test-key']);
    expect(inRepo.err).toMatch(/inside a git repository/);
    expect(node('status-keygen.mjs', ['--network', 'kusama', '--out', join(TMP, 'x.pem')]).err).toMatch(/--network must be/);
    expect(node('status-keygen.mjs', ['--network', 'polkadex-testnet']).err).toMatch(/--out <file> is required/);
    expect(node('status-keygen.mjs', ['--network', 'polkadex-testnet', '--out', join(TMP, 'real.pem')]).err).toMatch(/not an interactive terminal/);
  });

  test('two holders sign one intent; combine and verify accept it; configured real keys reject the throwaway signatures', () => {
    const keys = pubs.join(',');
    for (const n of ['a', 'b']) {
      const r = node('status-sign.mjs', ['--intent', join(TMP, 'intent.json'), '--key', join(TMP, `${n}.pem`), '--keys', keys, '--yes', '--out', join(TMP, `sig-${n}.json`)]);
      expect(r.code, r.err).toBe(0);
      expect(r.err).toMatch(/moves:      CLOSED/);
      expect(r.err).toMatch(/TEST KEY/);
      expect(readFileSync(join(TMP, `sig-${n}.json`), 'utf8')).not.toMatch(/PRIVATE/);
    }
    const noConfirm = node('status-sign.mjs', ['--intent', join(TMP, 'intent.json'), '--key', join(TMP, 'c.pem'), '--keys', keys]);
    expect(noConfirm.err).toMatch(/not an interactive terminal/);
    const combined = node('status-combine.mjs', ['--network', 'polkadex-testnet', '--keys', keys, '--out', join(TMP, 'status.json'), join(TMP, 'sig-a.json'), join(TMP, 'sig-b.json')]);
    expect(combined.code, combined.err).toBe(0);
    expect(combined.err).toMatch(/Signed by 2 of 3 keys/);
    const ok = node('status-verify.mjs', ['--network', 'polkadex-testnet', '--keys', keys, join(TMP, 'status.json')]);
    expect(ok.code, ok.err).toBe(0);
    expect(ok.out).toMatch(/^OK   .*the app accepts this status file for polkadex-testnet/);
    // No expiry (DECISIONS 262): the old time-left option is gone, and a stale command line fails loudly.
    expect(node('status-verify.mjs', ['--network', 'polkadex-testnet', '--keys', keys, '--min-hours', '24', join(TMP, 'status.json')]).err).toMatch(/Unknown option '--min-hours'/);
    expect(node('status-verify.mjs', ['--network', 'polkadex', '--keys', keys, join(TMP, 'status.json')]).err).toMatch(/different network/);
    expect(node('status-combine.mjs', ['--network', 'polkadex-testnet', '--keys', keys, join(TMP, 'sig-a.json')]).err).toMatch(/at least two/);
    expect(node('status-combine.mjs', ['--network', 'polkadex-testnet', '--keys', keys, join(TMP, 'sig-a.json'), join(TMP, 'sig-a.json')]).err).toMatch(/appears twice/);
    for (const [script, args] of [
      ['status-verify.mjs', ['--network', 'polkadex-testnet', join(TMP, 'status.json')]],
      ['status-combine.mjs', ['--network', 'polkadex-testnet', join(TMP, 'sig-a.json'), join(TMP, 'sig-b.json')]],
      ['status-sign.mjs', ['--intent', join(TMP, 'intent.json'), '--key', join(TMP, 'a.pem'), '--yes']],
    ] as const) {
      const r = node(script, [...args]);
      expect(r.code).toBe(1);
      expect(r.err).toMatch(/configured|valid signatures/);
    }
  });

  // DECISIONS 262: the files signed before the change carry expiresAt. The scripts take their signature files and
  // the combined file long after that time, and read the sequence floor from one, as status-publish.sh does.
  test('files signed before the change, their expiresAt passed: combine and verify take them, and the floor is read from one', () => {
    const keys = pubs.join(','), now = Math.floor(Date.now() / 1000);
    const pems = ['a', 'b'].map((n) => readFileSync(join(TMP, `${n}.pem`), 'utf8'));
    for (const n of [1, 2]) {
      const seq = BASE + n;
      const body = legacyBody({ seq, issuedAt: now - 8 * 86_400, expiresAt: now - 86_400 });
      pems.forEach((pem, i) => writeFileSync(join(TMP, `legacy${n}-sig${i}.json`), JSON.stringify(legacySigFile(body, pem))));
      const r = node('status-combine.mjs', ['--network', 'polkadex-testnet', '--keys', keys, '--out', join(TMP, `legacy${n}.json`), join(TMP, `legacy${n}-sig0.json`), join(TMP, `legacy${n}-sig1.json`)]);
      expect(r.code, r.err).toBe(0);
      expect(JSON.parse(readFileSync(join(TMP, `legacy${n}.json`), 'utf8')).body).toBe(body);
    }
    const ok = node('status-verify.mjs', ['--network', 'polkadex-testnet', '--keys', keys, '--previous', join(TMP, 'legacy1.json'), '--strict-previous', join(TMP, 'legacy2.json')]);
    expect(ok.code, ok.err).toBe(0);
    expect(ok.out).toMatch(/^OK   .*the app accepts this status file for polkadex-testnet/);
    const back = node('status-verify.mjs', ['--network', 'polkadex-testnet', '--keys', keys, '--previous', join(TMP, 'legacy2.json'), '--strict-previous', join(TMP, 'legacy1.json')]);
    expect(back.code).toBe(1);
    expect(back.err).toContain(`its sequence ${BASE + 1} is not higher than the last published ${BASE + 2}`);
  });

  // Review of #509: a file made without the country list opens the app everywhere again, and nothing else says so.
  test('a file that drops a country from the live list says which countries open again, before anyone publishes it', () => {
    const keys = pubs.join(','), now = Math.floor(Date.now() / 1000);
    const pems = ['a', 'b'].map((n) => readFileSync(join(TMP, `${n}.pem`), 'utf8'));
    const make = (name: string, seq: number, blockedCountries?: string[]) => {
      const body = JSON.stringify({ v: 1, network: 'polkadex-testnet', seq: BASE + seq, issuedAt: now - 60, mode: 'normal', off: [], messageKey: null, ...(blockedCountries ? { blockedCountries } : {}) });
      const parts = pems.map((pem, i) => { const f = join(TMP, `${name}-sig${i}.json`); writeFileSync(f, JSON.stringify(legacySigFile(body, pem))); return f; });
      const r = node('status-combine.mjs', ['--network', 'polkadex-testnet', '--keys', keys, '--out', join(TMP, `${name}.json`), ...parts]);
      expect(r.code, r.err).toBe(0);
    };
    make('list', 11, ['IN', 'US']); make('dropped', 12); make('shorter', 13, ['US']); make('longer', 14, ['IN', 'KP', 'US']);
    const verify = (from: string | null, to: string) => node('status-verify.mjs', ['--network', 'polkadex-testnet', '--keys', keys, ...(from ? ['--previous', join(TMP, `${from}.json`)] : []), join(TMP, `${to}.json`)]);
    const all = verify('list', 'dropped');
    expect(all.code, all.err).toBe(0); expect(all.err).toContain('WARNING: this file offers the app again in: India (IN), United States (US)');
    expect(verify('list', 'shorter').err).toContain('offers the app again in: India (IN)\n');
    for (const r of [verify('list', 'longer'), verify(null, 'dropped'), verify('dropped', 'shorter')]) { expect(r.code, r.err).toBe(0); expect(r.err).not.toContain('WARNING'); }
  });

  // Second review of #143 (thread on lib/status.ts:342): combine and verify refuse a message key this checkout has no
  // copy for, as the app does. Such a file, made the way an older checkout signs, can still be the live one: read as
  // the previous file it gives the sequence floor only, so it never blocks the file that replaces it (status-publish.sh).
  test('a message key this checkout does not know: combine and verify refuse the file, and as the live file it still gives the floor', () => {
    const keys = pubs.join(','), now = Math.floor(Date.now() / 1000);
    const pems = ['a', 'b'].map((n) => readFileSync(join(TMP, `${n}.pem`), 'utf8'));
    const write = (name: string, seq: number, messageKey: string | null) => {
      const body = JSON.stringify({ v: 1, network: 'polkadex-testnet', seq, issuedAt: now - 60, mode: 'maintenance', off: ['poolAdd'], messageKey });
      const sigs = pems.map((pem) => legacySigFile(body, pem));
      sigs.forEach((s, i) => writeFileSync(join(TMP, `${name}-sig${i}.json`), JSON.stringify(s)));
      writeFileSync(join(TMP, `${name}.json`), JSON.stringify({ body, sigs: sigs.map(({ key, sig }) => ({ key, sig })) }));
      return join(TMP, `${name}.json`);
    };
    const retired = write('retired7', BASE + 7, 'status.message.retired'), next = write('next8', BASE + 8, null), other = write('other7', BASE + 7, null);
    const combined = node('status-combine.mjs', ['--network', 'polkadex-testnet', '--keys', keys, join(TMP, 'retired7-sig0.json'), join(TMP, 'retired7-sig1.json')]);
    expect(combined.code).toBe(1);
    expect(combined.err).toMatch(/the combined file would be refused by the app: the file or its body is malformed/);
    const alone = node('status-verify.mjs', ['--network', 'polkadex-testnet', '--keys', keys, retired]);
    expect(alone.code).toBe(1);
    expect(alone.err).toMatch(/the app would refuse this status file: the file or its body is malformed/);
    const replaced = node('status-verify.mjs', ['--network', 'polkadex-testnet', '--keys', keys, '--previous', retired, '--strict-previous', next]);
    expect(replaced.code, replaced.err).toBe(0);
    const same = node('status-verify.mjs', ['--network', 'polkadex-testnet', '--keys', keys, '--previous', retired, '--strict-previous', other]);
    expect(same.code).toBe(1);
    expect(same.err).toContain(`its sequence ${BASE + 7} is not higher than the last published ${BASE + 7}`);
  });

  test('a key that is not configured cannot sign, and a bad intent is explained', () => {
    const others = [pubs[1], pubs[2], `0x${'1'.repeat(64)}`].join(',');
    expect(node('status-sign.mjs', ['--intent', join(TMP, 'intent.json'), '--key', join(TMP, 'a.pem'), '--keys', others, '--yes']).err).toMatch(/is not one of the configured status keys/);
    writeFileSync(join(TMP, 'bad.json'), '{"network":"polkadex-testnet"}');
    expect(node('status-sign.mjs', ['--intent', join(TMP, 'bad.json'), '--key', join(TMP, 'a.pem'), '--yes']).err).toMatch(/intent file: sequence/);
    expect(node('status-sign.mjs', ['--key', join(TMP, 'a.pem')]).err).toMatch(/--intent <file> and --key <file> are required/);
    expect(node('status-sign.mjs', ['--intent', join(TMP, 'intent.json'), '--key', join(TMP, 'a.pem'), '--keys', 'x,y', '--yes']).err).toMatch(/exactly three/);
    expect(node('status-sign.mjs', ['--intent', join(TMP, 'intent.json'), '--key', join(TMP, 'a.pem'), '--keys', `${pubs[0]},${pubs[0]},${pubs[1]}`, '--yes']).err).toMatch(/three different keys/);
  });
});

describe('build.sh and deploy-cloudflare.sh refuse early', () => {
  test('build.sh needs NETWORK and refuses a mainnet build while mainnet config has nulls', () => {
    expect(bash('build.sh', [], {}).out).toMatch(/FAIL build: set NETWORK=polkadex-testnet or NETWORK=polkadex/);
    const main = bash('build.sh', [], { NETWORK: 'polkadex' });
    expect(main.code).toBe(1);
    expect(main.out).toMatch(/mainnet value assets\.USDT is null/);
    expect(main.out).not.toMatch(/genesisHash/);
    expect(main.out).toMatch(/FAIL build: the polkadex configuration is not releasable/);
  });
  test('deploy needs an environment name and the account; no token is ever printed (the token rules: deployTokens.test.ts)', () => {
    expect(bash('deploy-cloudflare.sh', [], {}).out).toMatch(/usage: bash scripts\/release\/deploy-cloudflare.sh testnet\|mainnet/);
    expect(bash('deploy-cloudflare.sh', ['testnet'], {}).out).toMatch(/FAIL deploy: CLOUDFLARE_ACCOUNT_ID is not set/);
    expect(bash('deploy-cloudflare.sh', ['mainnet'], {}).out).toMatch(/FAIL deploy: CLOUDFLARE_ACCOUNT_ID is not set/);
    // The mainnet STATUS namespace id is committed (mainnet Worker setup), so the KV check passes and a later
    // gate refuses instead (in this copy outside git, the committed-file check; the signed mainnet tag gate and
    // the placeholder refusal are tested in deployTokens.test.ts).
    const main = bash('deploy-cloudflare.sh', ['mainnet'], { CLOUDFLARE_ACCOUNT_ID: 'acc' });
    expect(main.code).toBe(1);
    expect(main.out).not.toMatch(/has no STATUS KV namespace id/);
    expect(main.out).toMatch(/FAIL deploy: .*(nothing has run|no valid release tag for mainnet)/);
    const tok = bash('deploy-cloudflare.sh', ['testnet'], { CLOUDFLARE_API_TOKEN_TESTNET: 'fake-token-value-123', CLOUDFLARE_ACCOUNT_ID: 'acc' });
    expect(tok.code).toBe(1);
    expect(tok.out).not.toMatch(/fake-token-value-123/);
    expect(bash('verify-live.sh', [], {}).out).toMatch(/usage: bash scripts\/release\/verify-live.sh testnet\|mainnet/);
  });
  test('REL-22: running the deploy refusals above leaves the real checkout\'s .deploy folder exactly as it was', () => {
    const snap = (dir: string): string[] => {
      if (!existsSync(dir)) return ['<absent>'];
      return readdirSync(dir, { recursive: true, withFileTypes: false }).map((f) => `${f}:${statSync(join(dir, String(f))).mtimeMs}`).sort();
    };
    const before = snap(join(REPO, '.deploy'));
    bash('deploy-cloudflare.sh', ['testnet'], { CLOUDFLARE_ACCOUNT_ID: 'acc' });
    bash('deploy-cloudflare.sh', ['mainnet'], { CLOUDFLARE_ACCOUNT_ID: 'acc' });
    expect(snap(join(REPO, '.deploy'))).toEqual(before);
  });
  test('review S3 L8: the scripts read the same STATUS namespace id from wrangler.jsonc as wrangler (JSONC) does, for both environments', () => {
    const text = readFileSync(join(REPO, 'wrangler.jsonc'), 'utf8');
    // No block comments (the awk in the scripts skips // lines only); then // lines are all JSONC adds here.
    expect(text).not.toMatch(/^\s*\/\*/m);
    const c = JSON.parse(text.replace(/^\s*\/\/.*$/gm, ''));
    for (const env of ['testnet', 'mainnet']) {
      const r = spawnSync('bash', ['-c', `. scripts/release/lib/wrangler.sh && wrangler_kv_id ${env}`], { cwd: REPO, encoding: 'utf8', env: childEnv() });
      expect(r.stdout.trim(), env).toBe(c.env[env].kv_namespaces[0].id);
      expect(c.env[env].kv_namespaces).toHaveLength(1);
      expect(c.env[env].kv_namespaces[0].binding).toBe('STATUS');
    }
  });
  test('wrangler config: two environments on the two hosts, static assets from .deploy/site, no SPA fallback (a missing file is a 404), no workers.dev', () => {
    const text = readFileSync(join(REPO, 'wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    const c = JSON.parse(text);
    expect(c.assets).toEqual({ directory: './.deploy/site', not_found_handling: 'none', html_handling: 'auto-trailing-slash', run_worker_first: ['/status.json', '/api/feedback'] });
    // The not-found Worker runs on a miss and first for /status.json (read
    // from KV, audit REL-7) and /api/feedback (DECISIONS 280); no assets binding, and every miss reaches it
    // (navigations too), so no 404 is ever served under the /assets/* rule.
    expect(c.main).toBe('./worker/index.ts');
    expect(existsSync(join(REPO, c.main))).toBe(true);
    expect(c.compatibility_flags).toEqual(['assets_navigation_has_no_effect']);
    for (const e of ['testnet', 'mainnet']) {
      expect(c.env[e].main, e).toBeUndefined();
      expect(c.env[e].assets, e).toBeUndefined();
      expect(c.env[e].compatibility_flags, e).toBeUndefined();
    }
    expect(c.workers_dev).toBe(false);
    expect(c.env.testnet.routes).toEqual([{ pattern: 'swap-testnet.polkadex.ee', custom_domain: true }]);
    expect(c.env.mainnet.routes).toEqual([{ pattern: 'swap.polkadex.ee', custom_domain: true }]);
    expect(c.routes).toBeUndefined();
    const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
    expect(pkg.devDependencies.wrangler).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

describe('M7 review fixes: build order, previous status, missing assets, exec bits', () => {
  test('the deploy summary and repro-check show the Worker source digest; repro-check recomputes it with stock tools', () => {
    const deploy = readFileSync(join(REPO, 'scripts/release/deploy-cloudflare.sh'), 'utf8');
    const repro = readFileSync(join(REPO, 'scripts/release/repro-check.sh'), 'utf8');
    expect(deploy).toMatch(/workerDigest/);
    expect(deploy).toMatch(/echo "worker source: *\$WORKER_DIGEST/);
    expect(deploy.match(/worker source: /g)!.length).toBeGreaterThanOrEqual(2);
    expect(repro).toMatch(/for f in worker\/index\.ts worker\/notFound\.ts wrangler\.jsonc/);
    expect(repro).toMatch(/worker source digest: /);
    expect(repro).toMatch(/FAIL repro-check: the Worker source digest in the manifest/);
  });
  test('npm run check builds before anything that reads dist; deploy builds before it tests and runs guards', () => {
    const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
    const steps = (pkg.scripts.check as string).split(' && ');
    const at = (name: string) => steps.findIndex((s) => s === `npm run ${name}`);
    expect(at('build')).toBeGreaterThanOrEqual(0);
    expect(at('build')).toBeLessThan(at('test:coverage'));
    expect(at('build')).toBeLessThan(at('guards'));
    const deploy = readFileSync(join(REPO, 'scripts/release/deploy-cloudflare.sh'), 'utf8');
    const pos = (needle: string) => deploy.indexOf(needle);
    expect(pos('repro-check.sh')).toBeGreaterThan(0);
    expect(pos('repro-check.sh')).toBeLessThan(pos('npm test >'));
    expect(pos('repro-check.sh')).toBeLessThan(pos('npm run guards'));
  });
  test('deploy removes the previous upload copy (.deploy/site only) before any check runs, and says so', () => {
    const deploy = readFileSync(join(REPO, 'scripts/release/deploy-cloudflare.sh'), 'utf8');
    const rm = deploy.indexOf('rm -rf .deploy/site');
    expect(rm).toBeGreaterThan(0);
    expect(rm).toBeLessThan(deploy.indexOf('repro-check.sh'));
    expect(rm).toBeLessThan(deploy.indexOf('npm test >'));
    expect(rm).toBeLessThan(deploy.indexOf('npm run guards'));
    expect(deploy).toMatch(/echo "removed the previous upload copy \.deploy\/site/);
    expect(deploy).not.toMatch(/rm -rf \.deploy(\s|\/?"|$)/m);
  });
  test('deploy refuses a symlinked .deploy or .deploy/site before it creates or removes anything', () => {
    const deploy = readFileSync(join(REPO, 'scripts/release/deploy-cloudflare.sh'), 'utf8');
    const check = deploy.indexOf('[ ! -L .deploy ] && [ ! -L .deploy/site ]');
    expect(check).toBeGreaterThan(0);
    expect(deploy).toMatch(/die "\.deploy must be a real directory, not a symlink/);
    expect(check).toBeLessThan(deploy.indexOf('mkdir -p .deploy'));
    expect(check).toBeLessThan(deploy.indexOf('rm -rf .deploy/site'));
  });
  test('the guard tests never read the repository dist; postbuild can write to DIST_DIR', () => {
    const src = readFileSync(join(REPO, 'test/guards/guards.test.ts'), 'utf8');
    expect(src).not.toMatch(/run\('(release-files|no-secrets)'\)/);
    const dir = join(TMP, 'pb');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), '<html></html>');
    const r = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', join(REPO, 'scripts/release/postbuild.mjs')], { encoding: 'utf8', cwd: REPO, env: childEnv({ DIST_DIR: dir, NETWORK: 'polkadex-testnet' }) });
    expect(r.status).toBe(0);
    for (const f of ['version.json', '_headers', 'release-manifest.json']) expect(existsSync(join(dir, f))).toBe(true);
  });
  test('verify-live checks that a missing asset is a 404 and is not immutable', () => {
    const t = readFileSync(join(REPO, 'scripts/release/verify-live.sh'), 'utf8');
    expect(t).toMatch(/assets\/does-not-exist/);
    expect(t).toMatch(/missing asset is a 404/);
  });
  describe('previous-status.sh: the rollback floor is what is live, else the local history', () => {
    const stubDir = join(TMP, 'stub');
    const prev = (live: string | null, local: string | null, name: string) => {
      const work = join(TMP, `prev-${name}`);
      mkdirSync(join(work, 'history'), { recursive: true });
      mkdirSync(stubDir, { recursive: true });
      const body = live === null ? 'exit 22' : `printf '%s' '${live}' > "$OUT"; exit 0`;
      writeFileSync(join(stubDir, 'curl'), `#!/usr/bin/env bash\nwhile [ $# -gt 0 ]; do [ "$1" = "-o" ] && OUT="$2"; ARGS="$ARGS $1"; shift; done\necho "$ARGS" > "${work}/curl.args"\n${body}\n`);
      chmodSync(join(stubDir, 'curl'), 0o755);
      if (local !== null) writeFileSync(join(work, 'history/testnet-status.json'), local);
      const r = spawnSync('bash', [join(REPO, 'scripts/release/previous-status.sh'), 'testnet', 'swap-testnet.polkadex.ee', work], { encoding: 'utf8', env: childEnv({ PATH: `${stubDir}:${process.env.PATH}` }) });
      return { work, code: r.status ?? -1, out: r.stdout.trim(), err: r.stderr };
    };
    test('uses the live file when it is fetched and looks like a status file', () => {
      const r = prev('{"body":"{}","sigs":[]}', '{"local":1}', 'live');
      expect(r.code).toBe(0);
      expect(r.out).toBe(join(r.work, 'live-status.json'));
      expect(readFileSync(r.out, 'utf8')).toMatch(/"sigs"/);
      expect(readFileSync(join(r.work, 'curl.args'), 'utf8')).toMatch(/https:\/\/swap-testnet\.polkadex\.ee\/status\.json/);
      expect(r.err).toMatch(/live status\.json/);
    });
    test('falls back to local history when the fetch fails or the answer is not a status file (an HTML page)', () => {
      const down = prev(null, '{"local":1}', 'down');
      expect(down.out).toBe(join(down.work, 'history/testnet-status.json'));
      expect(down.err).toMatch(/could not read the live status\.json/);
      const html = prev('<html>index</html>', '{"local":1}', 'html');
      expect(html.out).toBe(join(html.work, 'history/testnet-status.json'));
      expect(existsSync(join(html.work, 'live-status.json'))).toBe(false);
    });
    test('prints a path that does not exist when there is nothing at all (first deploy): the verifier then skips the floor', () => {
      const r = prev(null, null, 'none');
      expect(r.code).toBe(0);
      expect(existsSync(r.out)).toBe(false);
    });
  });
  test('every shell script in scripts/ is executable', () => {
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith('.sh') ? [join(d, e.name)] : []));
    const bad = walk(join(REPO, 'scripts')).filter((f) => (statSync(f).mode & 0o111) === 0).map((f) => f.slice(REPO.length + 1));
    expect(bad).toEqual([]);
  });
});

describe('a Vite env file never changes release bytes silently (audit REL-3)', () => {
  // In a throwaway copy of the release scripts, never the real checkout. A fake
  // npm records whether a build was started; mainnet-nulls is stubbed to pass.
  function release(script: 'build.sh' | 'repro-check.sh', files: string[], env: Record<string, string> = {}, planted?: string, gitState?: 'clean' | 'dirty') {
    const dir = mkdtempSync(join(TMP, 'envfiles-')), bin = join(dir, 'bin');
    for (const d of [bin, join(dir, 'scripts/release/lib'), join(dir, 'scripts/guards')]) mkdirSync(d, { recursive: true });
    writeFileSync(join(dir, 'scripts/release', script), readFileSync(join(REPO, 'scripts/release', script)));
    for (const f of readdirSync(join(REPO, 'scripts/release/lib'))) writeFileSync(join(dir, 'scripts/release/lib', f), readFileSync(join(REPO, 'scripts/release/lib', f)));
    writeFileSync(join(dir, 'scripts/guards/mainnet-nulls.sh'), 'exit 0\n');
    // A consistent installed tree (empty), so the REL-9 check passes unless a test plants a difference.
    mkdirSync(join(dir, 'node_modules'), { recursive: true });
    writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/a': { version: '1.0.0', resolved: 'https://registry.npmjs.org/a/-/a-1.0.0.tgz', integrity: 'sha512-a' } } }));
    writeFileSync(join(dir, 'node_modules/.package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/a': { version: planted ?? '1.0.0', resolved: 'https://registry.npmjs.org/a/-/a-1.0.0.tgz', integrity: 'sha512-a' } } }));
    mkdirSync(join(dir, 'node_modules/a'), { recursive: true });
    writeFileSync(join(dir, 'node_modules/a/package.json'), JSON.stringify({ name: 'a', version: planted ?? '1.0.0' }));
    writeFileSync(join(bin, 'npm'), `#!/usr/bin/env bash\necho "npm $* APP_COMMIT=$APP_COMMIT" >> "${join(dir, 'npm.calls')}"\nexit 1\n`); chmodSync(join(bin, 'npm'), 0o755);
    for (const f of files) writeFileSync(join(dir, f), 'VITE_POLKADEX_RPC_URL=wss://override.example\n');
    let sha = '';
    if (gitState) {
      // A real repository holding exactly these files, so the clean-tree check (REL-17) has something to read.
      const ident = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];
      const g = (...a: string[]) => spawnSync('git', [...ident, ...a], { cwd: dir, encoding: 'utf8', env: childEnv() });
      g('init', '-q'); writeFileSync(join(dir, '.gitignore'), 'node_modules\nnpm.calls\nbin\n'); g('add', '-A'); g('commit', '-q', '-m', 'x');
      sha = g('rev-parse', '--short=12', 'HEAD').stdout.trim();
      if (gitState === 'dirty') writeFileSync(join(dir, 'scripts/release/changed.txt'), 'uncommitted\n');
    }
    const r = spawnSync('bash', [join(dir, 'scripts/release', script)], { encoding: 'utf8', cwd: dir, env: childEnv({ PATH: `${bin}:${process.env.PATH}`, NETWORK: 'polkadex-testnet', ...(gitState ? {} : { ALLOW_DIRTY: '1' }), ...env }) });
    const calls = existsSync(join(dir, 'npm.calls')) ? readFileSync(join(dir, 'npm.calls'), 'utf8') : '';
    return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}`, built: calls !== '', calls, sha };
  }
  test.each(['.env', '.env.local', '.env.production', '.env.production.local'])('build.sh refuses while %s exists, names it, and builds nothing', (file) => {
    const r = release('build.sh', [file]);
    expect(r.code).toBe(1); expect(r.built).toBe(false);
    expect(r.out).toContain(`FAIL build: ${file} is present; Vite would read it into the build`);
  });
  test('build.sh refuses VITE_POLKADEX_RPC_URL set in the environment, without printing its value', () => {
    const r = release('build.sh', [], { VITE_POLKADEX_RPC_URL: 'wss://user:secret@override.example' });
    expect(r.code).toBe(1); expect(r.built).toBe(false);
    expect(r.out).toContain('FAIL build: VITE_POLKADEX_RPC_URL is set in the environment');
    expect(r.out).not.toMatch(/secret|override\.example/);
  });
  test('two files are both named', () => {
    const r = release('build.sh', ['.env', '.env.local']);
    expect(r.out).toContain('FAIL build: .env is present'); expect(r.out).toContain('FAIL build: .env.local is present');
  });
  test('files Vite does not read for a release (.env.example, .env.development) do not stop it', () => {
    const r = release('build.sh', ['.env.example', '.env.development']);
    expect(r.out).not.toMatch(/is present; Vite would read it/); expect(r.built).toBe(true);
  });
  test('repro-check (which the deploy runs) refuses the same way, so a deploy from such a checkout stops', () => {
    const r = release('repro-check.sh', ['.env.local']);
    expect(r.code).toBe(1); expect(r.built).toBe(false);
    expect(r.out).toContain('FAIL repro-check: .env.local is present; Vite would read it into the build');
  });

  // Audit REL-17: the stamped commit is the commit the bytes were built from.
  test('build.sh refuses a dirty tree, names the changed file, and builds nothing (REL-17)', () => {
    const r = release('build.sh', [], {}, undefined, 'dirty');
    expect(r.code).toBe(1); expect(r.built).toBe(false);
    expect(r.out).toContain('FAIL build: the working tree has uncommitted changes (?? scripts/release/changed.txt)');
    expect(r.out).toContain('ALLOW_DIRTY=1');
  });
  test('build.sh refuses a tree that is not a git checkout, because the commit would be "unknown" (REL-17)', () => {
    const r = release('build.sh', [], { ALLOW_DIRTY: '' });
    expect(r.code).toBe(1); expect(r.built).toBe(false);
    expect(r.out).toContain('FAIL build: this is not a git checkout with a commit, so the build cannot name the commit it is built from');
  });
  test('build.sh on a clean tree stamps HEAD; with ALLOW_DIRTY=1 on a dirty tree it stamps <sha>-dirty and says so (REL-17)', () => {
    const clean = release('build.sh', [], {}, undefined, 'clean');
    expect(clean.built).toBe(true);
    expect(clean.calls).toContain(`APP_COMMIT=${clean.sha}\n`);
    const dirty = release('build.sh', [], { ALLOW_DIRTY: '1' }, undefined, 'dirty');
    expect(dirty.calls).toContain(`APP_COMMIT=${dirty.sha}-dirty\n`);
    expect(dirty.out).toContain(`WARN build: ALLOW_DIRTY=1, stamping ${dirty.sha}-dirty; never deploy or publish this build`);
    const nogit = release('build.sh', [], { ALLOW_DIRTY: '1' });
    expect(nogit.calls).toContain('APP_COMMIT=unknown-dirty\n');
  });

  // Audit REL-9: a stale or hand-edited node_modules never reaches a release build.
  test.each(['build.sh', 'repro-check.sh'] as const)('%s refuses a node_modules that differs from the lockfile, names the package, and builds nothing (REL-9)', (script) => {
    const r = release(script, [], {}, '1.0.1');
    expect(r.code).toBe(1); expect(r.built).toBe(false);
    expect(r.out).toContain('FAIL node-modules: node_modules/a is version 1.0.1 in node_modules but 1.0.0 in package-lock.json');
    expect(r.out).toContain(`FAIL ${script === 'build.sh' ? 'build' : 'repro-check'}: node_modules does not match package-lock.json`);
  });
  test.each(['build.sh', 'repro-check.sh'] as const)('%s proceeds to the build when node_modules matches the lockfile (REL-9)', (script) => {
    expect(release(script, []).built).toBe(true);
  });
});

describe('REL-5: status-rewrap.mjs and the legacy-key offer in status-sign.mjs', () => {
  const legacy = (name: string) => {
    const f = join(TMP, name);
    writeFileSync(f, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'correct horse battery staple' }) as string, { mode: 0o600 });
    return f;
  };
  test('status-rewrap needs --key and --out, refuses the repo, an existing output, a test key and a non-terminal', () => {
    expect(node('status-rewrap.mjs', []).err).toMatch(/--key <file> and --out <file> are required/);
    const old = legacy('legacy-1.pem');
    expect(node('status-rewrap.mjs', ['--key', old, '--out', join(REPO, 'k.pem')]).err).toMatch(/inside a git repository/);
    writeFileSync(join(TMP, 'exists.pem'), 'x');
    expect(node('status-rewrap.mjs', ['--key', old, '--out', join(TMP, 'exists.pem')]).err).toMatch(/already exists/);
    const test_ = node('status-rewrap.mjs', ['--key', join(TMP, 'a.pem'), '--out', join(TMP, 'new-a.pem')]);
    expect(test_.code).toBe(1);
    expect(test_.err).toMatch(/test key or an unencrypted key; there is nothing to re-wrap/);
    const nonTty = node('status-rewrap.mjs', ['--key', old, '--out', join(TMP, 'new-1.pem')]);
    expect(nonTty.code).toBe(1);
    expect(nonTty.err).toMatch(/not an interactive terminal/);
    expect(existsSync(join(TMP, 'new-1.pem'))).toBe(false);
  });
  test('status-sign warns about a legacy key file and offers status-rewrap (source wiring; the prompt itself needs a terminal)', () => {
    const src = readFileSync(join(REPO, 'scripts/release/status-sign.mjs'), 'utf8');
    expect(src).toContain('isLegacyEncryptedKey(pem)');
    expect(src).toContain('legacyKeyNotice()');
    expect(src).toContain("askConfirm('Type REWRAP");
    const keygen = readFileSync(join(REPO, 'scripts/release/status-keygen.mjs'), 'utf8');
    expect(keygen).toContain('MIN_PASSPHRASE_CHARS');
  });
  test('the key ceremony section of RELEASE.md states the 16 character floor and the re-wrap command', () => {
    const d = readFileSync(join(REPO, 'docs/RELEASE.md'), 'utf8');
    expect(d).toContain('at least 16 characters');
    expect(d).toContain('status-rewrap.mjs');
    expect(d).toMatch(/scrypt/);
  });
});
