// scripts/release/deploy-cloudflare.sh and the Cloudflare tokens (audit REL-4,
// CEO decision 2026-11-17): one token per network, each limited to its own
// Worker, named CLOUDFLARE_API_TOKEN_TESTNET and CLOUDFLARE_API_TOKEN_MAINNET.
// The deploy takes the token of its own network, refuses the shared old name,
// the other network's token alone and one token used for both, and then
// removes every token from its environment before it starts anything: only
// the `wrangler deploy` process gets the token, as CLOUDFLARE_API_TOKEN. The
// build, the tests, the guards and the live check run without it, so no
// dependency they load can read it.
// Also: the deploy no longer carries the status file (audit REL-7); it is
// published to KV by status-publish.sh, so the deploy refuses a status.json
// in the upload and the old STATUS_FILE habit.
// The full run happens in a throwaway git repository with the real deploy
// script and stub build, test, guard, wrangler and live-check commands that
// record the environment they were started with. No network.
import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = mkdtempSync(join(tmpdir(), 'polkapool-deploytok-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

const T_TEST = 'tok-testnet-0b1c2d3e4f-SECRET';
const T_MAIN = 'tok-mainnet-9a8b7c6d5e-SECRET';
const T_STATUS = 'tok-status-5f4e3d2c1b-SECRET';
const KV_TEST = '0123456789abcdef0123456789abcdef';
const KV_MAIN = 'fedcba9876543210fedcba9876543210';
const TOKEN_VARS = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_API_TOKEN_TESTNET', 'CLOUDFLARE_API_TOKEN_MAINNET', 'CLOUDFLARE_STATUS_TOKEN_TESTNET', 'CLOUDFLARE_STATUS_TOKEN_MAINNET', 'CLOUDFLARE_ACCOUNT_ID', 'STATUS_FILE', 'NO_STATUS', 'NETWORK', 'CF_API_TOKEN', 'CLOUDFLARE_API_KEY', 'CF_API_KEY'];
function cleanEnv(): NodeJS.ProcessEnv {
  const e = { ...process.env };
  for (const k of TOKEN_VARS) delete e[k];
  return e;
}

// A stub that appends one line per call: its name, its args and every
// environment variable whose value carries "SECRET" (the fake tokens).
const recorder = (name: string, log: string, tail: string) => `#!/usr/bin/env bash
{ printf '%s|%s|' "${name}" "$*"; env | grep -e '-SECRET$' | LC_ALL=C sort | tr '\\n' ' '; echo; } >> "${log}"
${tail}
`;

// The committed wrangler.jsonc with the two namespace ids filled in, as the
// CEO does once (docs/RELEASE.md section 1b). Fails loudly if the placeholders move.
function wranglerConfig(test: string, main: string) {
  const text = readFileSync(join(REPO, 'wrangler.jsonc'), 'utf8');
  expect(text).toContain('"id": "FILL_TESTNET_STATUS_KV_ID"');
  expect(text).toContain('"id": "FILL_MAINNET_STATUS_KV_ID"');
  return text.replace('FILL_TESTNET_STATUS_KV_ID', test).replace('FILL_MAINNET_STATUS_KV_ID', main);
}

interface Run { tag?: 'signed' | 'none' | 'lightweight' | 'unsigned' | 'unpushed'; env?: Record<string, string>; plantStatus?: boolean; kvTest?: string; input?: string }
let n = 0;
function deploy(target: 'testnet' | 'mainnet', o: Run = {}) {
  const dir = join(TMP, `d${++n}`), repo = join(dir, 'repo'), bin = join(dir, 'bin'), log = join(dir, 'calls.log');
  for (const d of [bin, join(repo, 'scripts/release'), join(repo, 'scripts/guards')]) mkdirSync(d, { recursive: true });
  copyFileSync(join(REPO, 'scripts/release/deploy-cloudflare.sh'), join(repo, 'scripts/release/deploy-cloudflare.sh'));
  copyFileSync(join(REPO, 'scripts/release/check-tag.sh'), join(repo, 'scripts/release/check-tag.sh'));
  mkdirSync(join(repo, 'scripts/release/lib'), { recursive: true });
  for (const f of ['tmp.sh']) copyFileSync(join(REPO, 'scripts/release/lib', f), join(repo, 'scripts/release/lib', f));
  writeFileSync(join(repo, 'wrangler.jsonc'), wranglerConfig(o.kvTest ?? KV_TEST, KV_MAIN));
  writeFileSync(join(repo, '.gitignore'), '.deploy/\ndist/\n');
  const net = target === 'testnet' ? 'polkadex-testnet' : 'polkadex';
  const put = (path: string, body: string) => { writeFileSync(path, body); chmodSync(path, 0o755); };
  put(join(repo, 'scripts/guards/mainnet-nulls.sh'), recorder('mainnet-nulls', log, 'exit 0'));
  put(join(repo, 'scripts/guards/no-secrets.sh'), recorder('no-secrets', log, 'exit 0'));
  put(join(repo, 'scripts/release/verify-live.sh'), recorder('verify-live', log, 'echo "OK   verify-live: stub"; exit 0'));
  put(join(repo, 'scripts/release/repro-check.sh'), recorder('repro-check', log, `mkdir -p dist
c="$(git rev-parse --short=12 HEAD)"
printf '{\\n  "network": "${net}",\\n  "commit": "%s"\\n}\\n' "$c" > dist/version.json
printf '{\\n  "filesDigest": "%s",\\n  "workerDigest": "%s"\\n}\\n' "${'a'.repeat(64)}" "${'b'.repeat(64)}" > dist/release-manifest.json
echo '<!doctype html>' > dist/index.html
${o.plantStatus ? "echo '{\"sigs\":[]}' > dist/status.json" : ''}
echo "OK   repro-check: stub"; exit 0`));
  put(join(bin, 'npm'), recorder('npm', log, 'case "$*" in *guards*) echo "ALL GUARDS OK";; esac; exit 0'));
  put(join(bin, 'npx'), recorder('npx', log, 'echo "Current Version ID: 11111111-2222-3333-4444-555555555555"; exit 0'));
  const git = (...a: string[]) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', env: { ...cleanEnv(), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  const key = join(dir, 'key');
  if (target === 'mainnet') {
    // The release signer is pinned in the repository (scripts/release/allowed-signers, review S3 M3).
    spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'rel@example.invalid', '-f', key]);
    writeFileSync(join(repo, 'scripts/release/allowed-signers'), `rel@example.invalid ${readFileSync(`${key}.pub`, 'utf8')}`);
  }
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'release');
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
  const r = spawnSync('bash', [join(repo, 'scripts/release/deploy-cloudflare.sh'), target], { cwd: repo, encoding: 'utf8', input: o.input ?? 'DEPLOY\n', env: { ...cleanEnv(), PATH: `${bin}:${process.env.PATH}`, CLOUDFLARE_ACCOUNT_ID: 'acc123', ...o.env } });
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}`, calls, repo };
}

describe('deploy: one token per network, given to wrangler only (audit REL-4)', () => {
  test('a full testnet run: build, tests, guards and the live check see no token; wrangler alone gets the testnet token as CLOUDFLARE_API_TOKEN', () => {
    const r = deploy('testnet', { env: { CLOUDFLARE_API_TOKEN_TESTNET: T_TEST, CLOUDFLARE_API_TOKEN_MAINNET: T_MAIN, CLOUDFLARE_STATUS_TOKEN_TESTNET: T_STATUS } });
    expect(r.code, r.out).toBe(0);
    const names = r.calls.map((l) => l.split('|')[0]);
    for (const want of ['mainnet-nulls', 'repro-check', 'npm', 'no-secrets', 'npx', 'verify-live']) expect(names, r.out).toContain(want);
    for (const line of r.calls) {
      const [name, args, env] = line.split('|');
      if (name === 'npx') {
        expect(args).toBe('--no-install wrangler deploy --env testnet');
        expect(env!.trim()).toBe(`CLOUDFLARE_API_TOKEN=${T_TEST}`);
      } else {
        expect(env!.trim(), `${name} ${args} must not see any token`).toBe('');
      }
    }
    expect(r.out).not.toMatch(/SECRET/);
    expect(r.out).toMatch(/DEPLOYED swap-testnet\.polkadex\.ee/);
  });
  test('mainnet gets the mainnet token, never the testnet one', () => {
    const r = deploy('mainnet', { env: { CLOUDFLARE_API_TOKEN_TESTNET: T_TEST, CLOUDFLARE_API_TOKEN_MAINNET: T_MAIN } });
    expect(r.code, r.out).toBe(0);
    const w = r.calls.find((l) => l.startsWith('npx|'))!;
    expect(w).toContain('wrangler deploy --env mainnet');
    expect(w.split('|')[2]!.trim()).toBe(`CLOUDFLARE_API_TOKEN=${T_MAIN}`);
  });
  test('the token of the other network alone is refused by name, before anything runs', () => {
    const r = deploy('testnet', { env: { CLOUDFLARE_API_TOKEN_MAINNET: T_MAIN } });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL deploy: CLOUDFLARE_API_TOKEN_TESTNET is not set; only CLOUDFLARE_API_TOKEN_MAINNET is, and that token is for the mainnet Worker/);
    expect(r.calls).toEqual([]);
    const m = deploy('mainnet', { env: { CLOUDFLARE_API_TOKEN_TESTNET: T_TEST } });
    expect(m.out).toMatch(/FAIL deploy: CLOUDFLARE_API_TOKEN_MAINNET is not set; only CLOUDFLARE_API_TOKEN_TESTNET is/);
    expect(m.calls).toEqual([]);
  });
  test('no token at all names the variable to set', () => {
    const r = deploy('testnet');
    expect(r.out).toMatch(/FAIL deploy: CLOUDFLARE_API_TOKEN_TESTNET is not set/);
    expect(r.calls).toEqual([]);
  });
  test('the shared old name CLOUDFLARE_API_TOKEN is refused even next to the right token: every program in that shell could read it', () => {
    const r = deploy('testnet', { env: { CLOUDFLARE_API_TOKEN: T_TEST, CLOUDFLARE_API_TOKEN_TESTNET: T_TEST } });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL deploy: CLOUDFLARE_API_TOKEN is set/);
    expect(r.out).not.toMatch(/SECRET/);
    expect(r.calls).toEqual([]);
  });
  test('one token for both networks, or the status publisher token used to deploy, is refused', () => {
    const same = deploy('testnet', { env: { CLOUDFLARE_API_TOKEN_TESTNET: T_TEST, CLOUDFLARE_API_TOKEN_MAINNET: T_TEST } });
    expect(same.out).toMatch(/FAIL deploy: CLOUDFLARE_API_TOKEN_TESTNET and CLOUDFLARE_API_TOKEN_MAINNET hold the same token/);
    expect(same.calls).toEqual([]);
    const status = deploy('testnet', { env: { CLOUDFLARE_API_TOKEN_TESTNET: T_STATUS, CLOUDFLARE_STATUS_TOKEN_TESTNET: T_STATUS } });
    expect(status.out).toMatch(/FAIL deploy: CLOUDFLARE_API_TOKEN_TESTNET is the same token as CLOUDFLARE_STATUS_TOKEN_TESTNET/);
    expect(status.calls).toEqual([]);
  });
  test('no account id is refused', () => {
    const r = deploy('testnet', { env: { CLOUDFLARE_API_TOKEN_TESTNET: T_TEST, CLOUDFLARE_ACCOUNT_ID: '' } });
    expect(r.out).toMatch(/FAIL deploy: CLOUDFLARE_ACCOUNT_ID is not set/);
  });
  test('the answer is not DEPLOY: nothing is uploaded and wrangler never starts', () => {
    const r = deploy('testnet', { env: { CLOUDFLARE_API_TOKEN_TESTNET: T_TEST }, input: 'no\n' });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL deploy: not deployed/);
    expect(r.calls.some((l) => l.startsWith('npx|'))).toBe(false);
  });
});

describe('deploy: the mainnet release tag gate (audit REL-8)', () => {
  const env = { CLOUDFLARE_API_TOKEN_MAINNET: T_MAIN };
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
    const r = deploy('testnet', { env: { CLOUDFLARE_API_TOKEN_TESTNET: T_TEST } });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/OK   check-tag: testnet deploy; no release tag required/);
  });
});

describe('deploy: the status file is not part of a code deploy (audit REL-7)', () => {
  test('a KV namespace id that is not filled in (the committed placeholder) stops the deploy before anything runs', () => {
    const r = deploy('testnet', { env: { CLOUDFLARE_API_TOKEN_TESTNET: T_TEST }, kvTest: 'FILL_TESTNET_STATUS_KV_ID' });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL deploy: wrangler\.jsonc env\.testnet has no STATUS KV namespace id \(32 hex characters; found 'FILL_TESTNET_STATUS_KV_ID'\)/);
    expect(r.calls).toEqual([]);
  });
  test('STATUS_FILE (the old way) is refused with the new command', () => {
    const r = deploy('testnet', { env: { CLOUDFLARE_API_TOKEN_TESTNET: T_TEST, STATUS_FILE: '/x/status.json' } });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL deploy: STATUS_FILE is set, but the deploy no longer publishes the status file.*status-publish\.sh/);
    expect(r.calls).toEqual([]);
  });
  test('a status.json in dist is refused: the Worker reads it from KV and a copy in the upload must never exist', () => {
    const r = deploy('testnet', { env: { CLOUDFLARE_API_TOKEN_TESTNET: T_TEST }, plantStatus: true });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL deploy: dist\/status\.json exists/);
    expect(r.calls.some((l) => l.startsWith('npx|'))).toBe(false);
  });
  test('the deploy never touches KV, and the summary says the live status is unchanged', () => {
    const r = deploy('testnet', { env: { CLOUDFLARE_API_TOKEN_TESTNET: T_TEST } });
    expect(r.code, r.out).toBe(0);
    expect(r.calls.filter((l) => l.startsWith('npx|'))).toHaveLength(1);
    expect(r.out).not.toMatch(/wrangler kv|previous-status/);
    expect(r.out).toMatch(/status:\s+not part of a deploy; the live status file in KV is unchanged/);
    expect(existsSync(join(r.repo, '.deploy/site/status.json'))).toBe(false);
    const hist = readdirSync(join(r.repo, '.deploy/history'));
    expect(hist).toEqual(['testnet.log']);
  });
});
