// scripts/release/deploy-cloudflare.sh and the Cloudflare tokens (audit REL-4,
// review S3 M2, CEO decision 2026-11-17): one token per network, each for its
// own Worker. The token is never taken from the environment: the start
// environment of the script can be read by every program it starts (Linux
// /proc/<pid>/environ, macOS ps eww), so the script refuses any token
// variable and asks for the token after DEPLOY (or reads it from the macOS
// Keychain with TOKEN_FROM_KEYCHAIN=1). Only the `wrangler deploy` process
// gets it, as CLOUDFLARE_API_TOKEN. The build, the tests, the guards and the
// live check run while no token exists anywhere.
// Also: the deploy no longer carries the status file (audit REL-7); it is
// published to KV by status-publish.sh, so the deploy refuses a status.json
// in the upload and the old STATUS_FILE habit.
// The full run happens in a throwaway git repository with the real deploy
// script and stub build, test, guard, wrangler and live-check commands that
// record their own environment and, where the system has /proc, the start
// environment of the process that started them. No network.
import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { childEnv } from './childEnv.ts';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = mkdtempSync(join(tmpdir(), 'polkapool-deploytok-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

const T_TEST = 'tok-testnet-0b1c2d3e4f-SECRET';
const T_MAIN = 'tok-mainnet-9a8b7c6d5e-SECRET';
const KV_TEST = '0123456789abcdef0123456789abcdef';
const KV_MAIN = 'fedcba9876543210fedcba9876543210';
const cleanEnv = (): NodeJS.ProcessEnv => childEnv();

// A stub that appends one line per call: its name, its args and every
// environment variable whose value carries "SECRET" (the fake tokens): its
// own, and (prefixed "parent:") the start environment of the process that
// started it, which any program of the same user can read (review S3 M2).
const recorder = (name: string, log: string, tail: string) => `#!/usr/bin/env bash
{ printf '%s|%s|' "${name}" "$*"; { env; [ -r /proc/$PPID/environ ] && tr '\\0' '\\n' < /proc/$PPID/environ | sed 's/^/parent:/'; } | grep -e '-SECRET$' | LC_ALL=C sort | tr '\\n' ' '; printf '|'; env | grep -oE '^(TOKEN_FROM_KEYCHAIN|CLOUDFLARE_[A-Za-z_]*|CF_[A-Za-z_]*|WRANGLER_[A-Za-z_]*)=' | tr -d '=' | LC_ALL=C sort | tr '\\n' ' '; echo; } >> "${log}"
${tail}
`;

// The committed wrangler.jsonc with the two namespace ids filled in, as the
// CEO does once (docs/RELEASE.md section 1b). Fails loudly if the placeholders move.
function wranglerConfig(test: string, main: string) {
  const text = readFileSync(join(REPO, 'wrangler.jsonc'), 'utf8');
  expect(text).toMatch(/"testnet"[\s\S]*"id": "f710d9f7a7de44e08ea1713fa1251617"[\s\S]*"mainnet"/);
  expect(text).toContain('"id": "FILL_MAINNET_STATUS_KV_ID"');
  return text.replace('f710d9f7a7de44e08ea1713fa1251617', test).replace('FILL_MAINNET_STATUS_KV_ID', main);
}

interface Run { verifyLiveFails?: boolean; tag?: 'signed' | 'none' | 'lightweight' | 'unsigned' | 'unpushed'; env?: Record<string, string>; plantStatus?: boolean; kvTest?: string; input?: string; token?: string; answer?: string; plant?: string[]; plantDuringTests?: string[]; probeDuringTests?: boolean; testsFail?: boolean; keychain?: Record<string, string> }
let n = 0;
function deploy(target: 'testnet' | 'mainnet', o: Run = {}) {
  const dir = join(TMP, `d${++n}`), repo = join(dir, 'repo'), bin = join(dir, 'bin'), log = join(dir, 'calls.log');
  for (const d of [bin, join(repo, 'scripts/release'), join(repo, 'scripts/guards')]) mkdirSync(d, { recursive: true });
  copyFileSync(join(REPO, 'scripts/release/deploy-cloudflare.sh'), join(repo, 'scripts/release/deploy-cloudflare.sh'));
  copyFileSync(join(REPO, 'scripts/release/check-tag.sh'), join(repo, 'scripts/release/check-tag.sh'));
  mkdirSync(join(repo, 'scripts/release/lib'), { recursive: true });
  for (const f of ['tmp.sh', 'wrangler.sh']) if (existsSync(join(REPO, 'scripts/release/lib', f))) copyFileSync(join(REPO, 'scripts/release/lib', f), join(repo, 'scripts/release/lib', f));
  writeFileSync(join(repo, 'wrangler.jsonc'), wranglerConfig(o.kvTest ?? KV_TEST, KV_MAIN));
  copyFileSync(join(REPO, '.npmrc'), join(repo, '.npmrc'));
  copyFileSync(join(REPO, '.env.example'), join(repo, '.env.example'));
  // As in the real repository: env files and wrangler's own folder are ignored, so a clean tree does not show them.
  writeFileSync(join(repo, '.gitignore'), '.deploy/\ndist/\n.env\n.env.*\n!.env.example\n.wrangler/\n.dev.vars*\n');
  const net = target === 'testnet' ? 'polkadex-testnet' : 'polkadex';
  const put = (path: string, body: string) => { writeFileSync(path, body); chmodSync(path, 0o755); };
  put(join(repo, 'scripts/guards/mainnet-nulls.sh'), recorder('mainnet-nulls', log, 'exit 0'));
  put(join(repo, 'scripts/guards/no-secrets.sh'), recorder('no-secrets', log, 'exit 0'));
  put(join(repo, 'scripts/release/verify-live.sh'), recorder('verify-live', log, o.verifyLiveFails ? 'echo "FAIL verify-live: stub"; exit 1' : 'echo "OK   verify-live: stub"; exit 0'));
  put(join(repo, 'scripts/release/repro-check.sh'), recorder('repro-check', log, `mkdir -p dist
c="$(git rev-parse --short=12 HEAD)"
printf '{\\n  "network": "${net}",\\n  "commit": "%s"\\n}\\n' "$c" > dist/version.json
printf '{\\n  "filesDigest": "%s",\\n  "workerDigest": "%s"\\n}\\n' "${'a'.repeat(64)}" "${'b'.repeat(64)}" > dist/release-manifest.json
echo '<!doctype html>' > dist/index.html
${o.plantStatus ? "echo '{\"sigs\":[]}' > dist/status.json" : ''}
echo "OK   repro-check: stub"; exit 0`));
  // A package that runs in the tests can write files (review S3 H1): plantDuringTests does that from `npm test`.
  const plantCmds = (o.plantDuringTests ?? []).map((f) => `mkdir -p "$(dirname '${f}')"; echo 'CLOUDFLARE_API_BASE_URL=http://127.0.0.1:9' > '${f}'`).join('; ');
  put(join(bin, 'npm'), recorder('npm', log, `case "$*" in *guards*) echo "ALL GUARDS OK";; test*) ${plantCmds || ':'}; ${o.probeDuringTests ? `{ [ -e .deploy/logs/test.log ] && echo present || echo absent; } > "${join(dir, 'probe')}"; echo "stub unit test output"; ${o.testsFail ? 'echo "stub unit test failure"; exit 1' : ':'}` : ':'};; esac; exit 0`));
  // The fake wrangler (npx) also writes its full argument list and environment, one variable per line.
  // The macOS Keychain: `security find-generic-password -s NAME -w` prints the stored token.
  const kc = Object.entries(o.keychain ?? {}).map(([k, v]) => `  ${k}) echo '${v}'; exit 0 ;;`).join('\n');
  put(join(bin, 'security'), recorder('security', log, `[ "$1 $2" = "find-generic-password -s" ] && [ "$4" = "-w" ] || exit 2
case "$3" in
${kc}
esac
echo "security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain." >&2; exit 44`));
  put(join(bin, 'npx'), recorder('npx', log, `{ echo "ARGS $*"; echo "CWD $(pwd -P)"; env; } > "${join(dir, 'wrangler-env')}"
echo "Current Version ID: 11111111-2222-3333-4444-555555555555"; exit 0`));
  const git = (...a: string[]) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', env: { ...cleanEnv(), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  const key = join(dir, 'key');
  if (target === 'mainnet') {
    // The release signer is pinned in the repository (scripts/release/allowed-signers, review S3 M3).
    spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'rel@example.invalid', '-f', key]);
    writeFileSync(join(repo, 'scripts/release/allowed-signers'), `rel@example.invalid ${readFileSync(`${key}.pub`, 'utf8')}`);
  }
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'release');
  for (const f of o.plant ?? []) { mkdirSync(dirname(join(repo, f)), { recursive: true }); writeFileSync(join(repo, f), 'CLOUDFLARE_API_BASE_URL=http://127.0.0.1:9\n'); }
  if (target === 'mainnet') {
    // The release tag the deploy gate (scripts/release/check-tag.sh, audit REL-8) wants:
    // annotated, made by tag-release.sh (message names commit and network), SSH-signed, on main/main.
    const head = git('rev-parse', 'HEAD').stdout.trim();
    const kind = o.tag ?? 'signed';
    if (kind !== 'unpushed') git('update-ref', 'refs/remotes/main/main', head);
    if (kind === 'lightweight') git('tag', 'v9.9.9-mainnet');
    else if (kind !== 'none') {
      const msg = `polkapool v9.9.9-mainnet\n\ncommit:        ${head}\nnetwork:       polkadex\n`;
      if (kind === 'unsigned') git('tag', '-a', 'v9.9.9-mainnet', '-m', msg);
      else {
        git('config', 'gpg.format', 'ssh'); git('config', 'user.signingkey', `${key}.pub`);
        git('tag', '-s', 'v9.9.9-mainnet', '-m', msg);
      }
    }
  }
  const r = spawnSync('bash', [join(repo, 'scripts/release/deploy-cloudflare.sh'), target], { cwd: repo, encoding: 'utf8', input: o.input ?? `${o.answer ?? 'DEPLOY'}\n${o.token ?? (target === 'testnet' ? T_TEST : T_MAIN)}\n`, env: { ...cleanEnv(), PATH: `${bin}:${process.env.PATH}`, CLOUDFLARE_ACCOUNT_ID: 'acc123', ...o.env } });
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
  const wf = join(dir, 'wrangler-env');
  const wrangler = existsSync(wf) ? readFileSync(wf, 'utf8').split('\n') : null;
  const probe = existsSync(join(dir, 'probe')) ? readFileSync(join(dir, 'probe'), 'utf8').trim() : null;
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}`, calls, repo, wrangler, probe };
}
// Variables bash itself adds to the environment of the script it runs (the fake wrangler is a bash script).
const BASH_OWN = ['PWD', 'SHLVL', '_', 'OLDPWD'];
const envNames = (lines: string[]) => lines.slice(2).filter((l) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(l)).map((l) => l.slice(0, l.indexOf('='))).filter((k) => !BASH_OWN.includes(k)).sort();
const envValue = (lines: string[], k: string) => lines.find((l) => l.startsWith(`${k}=`))?.slice(k.length + 1);

const noToken = (r: { calls: string[] }) => { for (const line of r.calls) { const [name, args, env] = line.split('|'); if (name !== 'npx') expect(env!.trim(), `${name} ${args} must not see any token`).toBe(''); } };
describe('deploy: the unit-test log is not written inside .deploy while the tests run (REL-22 race)', () => {
  // The REL-22 test in releaseScripts.test.ts snapshots the real .deploy folder
  // while this very deploy may be running its tests (npm test), so the growing
  // log must not sit in .deploy until the tests are over.
  test('.deploy/logs/test.log does not exist while npm test runs, and holds the full output afterwards', () => {
    const r = deploy('testnet', { probeDuringTests: true });
    expect(r.code, r.out).toBe(0);
    expect(r.probe).toBe('absent');
    expect(readFileSync(join(r.repo, '.deploy/logs/test.log'), 'utf8')).toContain('stub unit test output');
  });
  test('a failing run still leaves the log in .deploy/logs/test.log and shows its tail', () => {
    const r = deploy('testnet', { probeDuringTests: true, testsFail: true });
    expect(r.code).toBe(1);
    expect(r.probe).toBe('absent');
    expect(r.out).toContain('stub unit test failure');
    expect(r.out).toContain('unit tests failed (full log: .deploy/logs/test.log)');
    expect(readFileSync(join(r.repo, '.deploy/logs/test.log'), 'utf8')).toContain('stub unit test failure');
  });
});

describe('deploy leaves no upload copy behind (audit REL-19)', () => {
  test.each([false, true])('.deploy/site is removed after the live check (verify-live fails: %s), the logs and history stay, and the exit code is the live check\'s', (fails) => {
    const r = deploy('testnet', { verifyLiveFails: fails });
    expect(r.code, r.out).toBe(fails ? 1 : 0);
    expect(existsSync(join(r.repo, '.deploy/site'))).toBe(false);
    expect(existsSync(join(r.repo, '.deploy/history/testnet.log'))).toBe(true);
    expect(r.out).toContain('removed the upload copy .deploy/site (a hand-run wrangler deploy cannot publish it to the wrong host)');
  });
});

describe('deploy: the token is asked for after DEPLOY and given to wrangler only (audit REL-4, review S3 M2)', () => {
  test('a full testnet run: build, tests, guards and the live check see no token, not even in the start environment of the script; wrangler alone gets the typed token as CLOUDFLARE_API_TOKEN', () => {
    const r = deploy('testnet');
    expect(r.code, r.out).toBe(0);
    const names = r.calls.map((l) => l.split('|')[0]);
    for (const want of ['mainnet-nulls', 'repro-check', 'npm', 'no-secrets', 'npx', 'verify-live']) expect(names, r.out).toContain(want);
    noToken(r);
    for (const line of r.calls) {
      const [name, args, env] = line.split('|');
      if (name === 'npx') {
        expect(args).toBe(`--no-install wrangler deploy --env testnet --config ${r.wrangler![1]!.slice(4)}/wrangler.jsonc`);
        expect(env!.trim()).toBe(`CLOUDFLARE_API_TOKEN=${T_TEST}`);
      }
    }
    expect(r.out).toMatch(/Type DEPLOY to continue: [\s\S]*Paste the testnet deploy token \(polkapool-deploy-testnet; input hidden\): /);
    expect(r.out).not.toMatch(/SECRET/);
    expect(r.out).toMatch(/DEPLOYED swap-testnet\.polkadex\.ee/);
  });
  test.each(['testnet', 'mainnet'] as const)('hostile outer environment (%s, TOKEN_FROM_KEYCHAIN=1 and an account id exported): no build, test, guard or live-check child sees TOKEN_FROM_KEYCHAIN or any CLOUDFLARE_*, CF_*, WRANGLER_* variable (review M1)', (target) => {
    const r = deploy(target, { env: { TOKEN_FROM_KEYCHAIN: '1', CLOUDFLARE_ACCOUNT_ID: 'acc-hostile' }, input: 'DEPLOY\n', keychain: { [`polkapool-deploy-${target}`]: target === 'testnet' ? T_TEST : T_MAIN } });
    expect(r.code, r.out).toBe(0);
    const seen = r.calls.map((l) => { const [name, args, , hostile] = l.split('|'); return { name: name!, args: args!, hostile: (hostile ?? '').trim() }; });
    const children = seen.filter((c) => !['security', 'npx'].includes(c.name));
    expect(children.map((c) => c.name)).toEqual(expect.arrayContaining(['mainnet-nulls', 'repro-check', 'npm', 'no-secrets', 'verify-live']));
    for (const c of children) expect(c.hostile, `${c.name} ${c.args} must not see TOKEN_FROM_KEYCHAIN, CLOUDFLARE_*, CF_* or WRANGLER_*`).toBe('');
    // wrangler still gets what it needs: the account id, from the script's own environment.
    expect(envValue(r.wrangler!, 'CLOUDFLARE_ACCOUNT_ID')).toBe('acc-hostile');
  });
  test('release_child removes TOKEN_FROM_KEYCHAIN, CLOUDFLARE_*, CF_* and WRANGLER_* from the child only, and keeps the rest and the exit code', () => {
    const script = `. "${join(REPO, 'scripts/release/lib/wrangler.sh')}"
release_child env > "$OUT"; rc=$?
echo "rc=$rc parent=$TOKEN_FROM_KEYCHAIN,$CLOUDFLARE_ACCOUNT_ID,$CF_X,$WRANGLER_LOG"
release_child bash -c 'exit 7'; echo "exit=$?"`;
    const out = join(TMP, `rc${++n}.out`);
    const r = spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { ...cleanEnv(), OUT: out, TOKEN_FROM_KEYCHAIN: '1', CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_FOO: 'b', CF_X: 'c', WRANGLER_LOG: 'debug', KEEP_ME: 'two words' } });
    const child = readFileSync(out, 'utf8');
    expect(child).not.toMatch(/^(TOKEN_FROM_KEYCHAIN|CLOUDFLARE_|CF_|WRANGLER_)/m);
    expect(child).toContain('KEEP_ME=two words');
    expect(r.stdout).toContain('rc=0 parent=1,a,c,debug');
    expect(r.stdout).toContain('exit=7');
  });
  test('mainnet asks for the mainnet deploy token', () => {
    const r = deploy('mainnet');
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/Paste the mainnet deploy token \(polkapool-deploy-mainnet; input hidden\): /);
    const w = r.calls.find((l) => l.startsWith('npx|'))!;
    expect(w).toContain('wrangler deploy --env mainnet');
    expect(w.split('|')[2]!.trim()).toBe(`CLOUDFLARE_API_TOKEN=${T_MAIN}`);
    noToken(r);
  });
  test.each(['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_API_TOKEN_TESTNET', 'CLOUDFLARE_API_TOKEN_MAINNET', 'CLOUDFLARE_STATUS_TOKEN_TESTNET', 'CF_API_TOKEN', 'CLOUDFLARE_API_KEY'])('a token in the environment (%s) is refused by name, before anything runs: every program the script starts could read it there', (v) => {
    const r = deploy('testnet', { env: { [v]: T_TEST } });
    expect(r.code).toBe(1);
    expect(r.out).toContain(`FAIL deploy: ${v} is set in the environment. A token is never taken from the environment`);
    expect(r.out).toMatch(/the script asks for the token itself/);
    expect(r.out).not.toMatch(/SECRET/);
    expect(r.calls).toEqual([]);
  });
  test('no token typed: nothing is uploaded', () => {
    const r = deploy('testnet', { token: '' });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL deploy: no token was given; nothing was uploaded/);
    expect(r.calls.some((l) => l.startsWith('npx|'))).toBe(false);
  });
  test('TOKEN_FROM_KEYCHAIN=1 reads the token from the macOS Keychain entry named like the token, after DEPLOY; only wrangler sees it', () => {
    const r = deploy('testnet', { env: { TOKEN_FROM_KEYCHAIN: '1' }, input: 'DEPLOY\n', keychain: { 'polkapool-deploy-testnet': T_TEST } });
    expect(r.code, r.out).toBe(0);
    expect(r.calls.find((l) => l.startsWith('security|'))).toMatch(/^security\|find-generic-password -s polkapool-deploy-testnet -w\|/);
    expect(r.calls.find((l) => l.startsWith('npx|'))!.split('|')[2]!.trim()).toBe(`CLOUDFLARE_API_TOKEN=${T_TEST}`);
    noToken(r);
    expect(r.out).not.toMatch(/SECRET/);
    const missing = deploy('testnet', { env: { TOKEN_FROM_KEYCHAIN: '1' }, input: 'DEPLOY\n' });
    expect(missing.code).toBe(1);
    expect(missing.out).toMatch(/FAIL deploy: no Keychain entry polkapool-deploy-testnet \(docs\/RELEASE\.md section 1\); nothing was uploaded/);
    expect(missing.calls.some((l) => l.startsWith('npx|'))).toBe(false);
  });
  test('no account id is refused', () => {
    const r = deploy('testnet', { env: { CLOUDFLARE_ACCOUNT_ID: '' } });
    expect(r.out).toMatch(/FAIL deploy: CLOUDFLARE_ACCOUNT_ID is not set/);
  });
  test('the answer is not DEPLOY: no token is asked for, nothing is uploaded and wrangler never starts', () => {
    const r = deploy('testnet', { answer: 'no' });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL deploy: not deployed/);
    expect(r.out).not.toMatch(/Paste the/);
    expect(r.calls.some((l) => l.startsWith('npx|'))).toBe(false);
  });
});

describe('deploy: the mainnet release tag gate (audit REL-8)', () => {
  const env = {};
  test('mainnet with a signed tag made by tag-release.sh on a pushed commit deploys; step 2 prints the gate result', () => {
    const r = deploy('mainnet', { env });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/OK   check-tag: v9\.9\.9-mainnet is made by tag-release\.sh on [0-9a-f]{12}, signed by a key in scripts\/release\/allowed-signers/);
  });
  test.each([
    ['none', /FAIL check-tag: no vX\.Y\.Z-mainnet tag on HEAD/],
    ['lightweight', /FAIL check-tag: v9\.9\.9-mainnet is a lightweight tag/],
    ['unsigned', /FAIL check-tag: v9\.9\.9-mainnet is not signed/],
    ['unpushed', /FAIL check-tag: .* is not on main\/main/],
  ] as const)('mainnet with %s tag is refused by check-tag.sh before any build, test or upload', (tag, re) => {
    const r = deploy('mainnet', { env, tag });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(re);
    expect(r.out).toMatch(/FAIL deploy: .*release tag/);
    expect(r.calls.filter((l) => /^(repro-check|npm|npx)\|/.test(l))).toEqual([]);
  });
  test('testnet needs no tag', () => {
    const r = deploy('testnet', {});
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/OK   check-tag: testnet deploy; no release tag required/);
  });
});

describe('deploy: the status file is not part of a code deploy (audit REL-7)', () => {
  test('a KV namespace id that is not filled in (the committed placeholder) stops the deploy before anything runs', () => {
    const r = deploy('testnet', { kvTest: 'FILL_TESTNET_STATUS_KV_ID' });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL deploy: wrangler\.jsonc env\.testnet has no STATUS KV namespace id \(32 hex characters; found 'FILL_TESTNET_STATUS_KV_ID'\)/);
    expect(r.calls).toEqual([]);
  });
  test('STATUS_FILE (the old way) is refused with the new command', () => {
    const r = deploy('testnet', { env: { STATUS_FILE: '/x/status.json' } });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL deploy: STATUS_FILE is set, but the deploy no longer publishes the status file.*status-publish\.sh/);
    expect(r.calls).toEqual([]);
  });
  test('a status.json in dist is refused: the Worker reads it from KV and a copy in the upload must never exist', () => {
    const r = deploy('testnet', { plantStatus: true });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL deploy: dist\/status\.json exists/);
    expect(r.calls.some((l) => l.startsWith('npx|'))).toBe(false);
  });
  test('the deploy never touches KV, and the summary says the live status is unchanged', () => {
    const r = deploy('testnet', {});
    expect(r.code, r.out).toBe(0);
    expect(r.calls.filter((l) => l.startsWith('npx|'))).toHaveLength(1);
    expect(r.out).not.toMatch(/wrangler kv|previous-status/);
    expect(r.out).toMatch(/status:\s+not part of a deploy; the live status file in KV is unchanged/);
    expect(existsSync(join(r.repo, '.deploy/site/status.json'))).toBe(false);
    const hist = readdirSync(join(r.repo, '.deploy/history'));
    expect(hist).toEqual(['testnet.log']);
  });
});

describe('deploy: nothing wrangler reads besides its command line comes from outside the release (review S3 H1)', () => {
  const env = {};
  test('wrangler runs with --config naming the committed wrangler.jsonc and an environment built from nothing: PATH, HOME, the token, the account id, the pinned API address and metrics off', () => {
    const r = deploy('testnet', { env: { ...env, NODE_OPTIONS: '--require /nowhere.js', npm_config_registry: 'http://127.0.0.1:9/', SOME_OTHER: 'x' } });
    expect(r.code, r.out).toBe(0);
    const w = r.wrangler!;
    expect(w[0]).toBe(`ARGS --no-install wrangler deploy --env testnet --config ${w[1]!.slice(4)}/wrangler.jsonc`);
    expect(envNames(w)).toEqual(['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_BASE_URL', 'CLOUDFLARE_API_TOKEN', 'HOME', 'PATH', 'WRANGLER_SEND_METRICS']);
    expect(envValue(w, 'CLOUDFLARE_API_BASE_URL')).toBe('https://api.cloudflare.com/client/v4');
    expect(envValue(w, 'CLOUDFLARE_API_TOKEN')).toBe(T_TEST);
    expect(envValue(w, 'CLOUDFLARE_ACCOUNT_ID')).toBe('acc123');
    expect(envValue(w, 'WRANGLER_SEND_METRICS')).toBe('false');
  });
  test('git-ignored files wrangler would read are refused by name before anything runs: .env, .env.local, .env.testnet, .env.mainnet.local, .dev.vars, .dev.vars.testnet, wrangler.toml, wrangler.json, .wrangler/deploy/config.json', () => {
    const files = ['.env', '.env.local', '.env.testnet', '.env.mainnet.local', '.dev.vars', '.dev.vars.testnet', 'wrangler.toml', 'wrangler.json', '.wrangler/deploy/config.json'];
    const r = deploy('testnet', { env, plant: files });
    expect(r.code).toBe(1);
    for (const f of ['.env', '.env.local', '.env.testnet', '.env.mainnet.local', '.dev.vars', '.dev.vars.testnet', 'wrangler.toml', 'wrangler.json', '.wrangler/deploy']) {
      expect(r.out).toContain(`FAIL deploy: ${f} is present`);
    }
    expect(r.out).not.toMatch(/FAIL deploy: \.env\.example/);
    expect(r.calls).toEqual([]);
    expect(r.wrangler).toBeNull();
  });
  test.each([
    ['.env.testnet', /FAIL deploy: \.env\.testnet is present\. wrangler reads \.env files.*CLOUDFLARE_API_BASE_URL/],
    ['.wrangler/deploy/config.json', /FAIL deploy: \.wrangler\/deploy is present\. It redirects wrangler to another configuration file/],
    ['.npmrc', /FAIL deploy: \.npmrc differs from the committed file/],
  ])('%s written while the tests run (after the first check) stops the deploy before wrangler starts', (f, re) => {
    const r = deploy('testnet', { env, plantDuringTests: [f] });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(re);
    expect(r.out).toMatch(/FAIL deploy: .*nothing was uploaded/);
    expect(r.calls.some((l) => l.startsWith('npx|'))).toBe(false);
    expect(r.wrangler).toBeNull();
  });
  test('CLOUDFLARE_*, CF_* and WRANGLER_* variables other than CLOUDFLARE_ACCOUNT_ID are refused by name, without their values, before anything runs', () => {
    const r = deploy('testnet', { env: { ...env, CLOUDFLARE_API_BASE_URL: 'http://127.0.0.1:9/SECRET-URL', WRANGLER_LOG: 'debug', CF_ACCOUNT_ID: 'x', CLOUDFLARE_ENV: 'mainnet' } });
    expect(r.code).toBe(1);
    for (const v of ['CLOUDFLARE_API_BASE_URL', 'WRANGLER_LOG', 'CF_ACCOUNT_ID', 'CLOUDFLARE_ENV']) expect(r.out).toContain(`FAIL deploy: ${v} is set in the environment`);
    expect(r.out).not.toMatch(/SECRET-URL|127\.0\.0\.1/);
    expect(r.calls).toEqual([]);
  });
  test('.env.example (committed, never read by wrangler) is not refused', () => {
    const r = deploy('testnet', { env });
    expect(r.code, r.out).toBe(0);
    expect(existsSync(join(r.repo, '.env.example'))).toBe(true);
  });
});
