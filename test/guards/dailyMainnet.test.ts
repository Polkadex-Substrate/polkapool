// The daily mainnet check (#496): what a scheduled run does, with no network, credentials or real repository writes.
import { afterEach, expect, test } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readWorkflow } from '../helpers/workflowYaml.ts';

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const sha = 'abcd12345678', full = sha + '0'.repeat(28);
const version = JSON.stringify({ network: 'polkadex', commit: sha });
const FILE = '.github/workflows/daily-mainnet-check.yml';
const workflow = () => (existsSync(FILE) ? readFileSync(FILE, 'utf8') : '');

function run(extra: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mainnet-check-'));
  dirs.push(dir);
  const fake = (name: string, body: string) => writeFileSync(join(dir, name),
    '#!/bin/sh\necho "' + name + ' $*" >> "$LOG"\n' + body + '\n', { mode: 0o755 });
  fake('curl', 'case "$*" in *--head*) printf "%s\\n" "$HEADERS"; exit 0 ;; esac\nif [ -f "$TMPDIR/read" ] && [ -n "$NEXT_VERSION" ]; then echo "$NEXT_VERSION"; else echo "$VERSION"; fi\ntouch "$TMPDIR/read"');
  fake('git', `case "$1 $2" in
    "tag -l") printf '%s\\n' "$TAGS" ;;
    "rev-list -n") if [ "$4" = v1.0.0-mainnet ]; then echo "${full}"; else echo 1111111111111111111111111111111111111111; fi ;;
    "rev-list --first-parent") echo "${full}" ;;
    "worktree add") mkdir -p "$4" ;;
    "worktree remove") rmdir "$4" ;;
    "update-ref refs/remotes/main/main") : ;;
    *) exit 2 ;;
  esac`);
  fake('npm', 'test "$1" = ci');
  fake('bash', `case "$1" in
    scripts/release/check-tag.sh) test "$2" = mainnet || exit 2; if [ -n "$TAG_FAIL" ]; then echo "$TAG_FAIL"; exit 1; fi ;;
    scripts/release/build.sh) test "$NETWORK" = "polkadex" ;;
    scripts/release/verify-live.sh)
      test "$2 $3" = "mainnet --daily" && test -d "$4" || exit 2
      if [ -n "$SITE_FAIL" ]; then echo "$SITE_FAIL"; exit 1; fi ;;
    *) exit 2 ;;
  esac`);
  fake('node', 'if [ -n "$CHAIN_FAIL" ]; then echo "$CHAIN_FAIL"; exit 1; fi');
  const output = join(dir, 'output'), log = join(dir, 'log');
  const r = spawnSync(process.execPath, ['scripts/ci/daily-mainnet-check.mjs'], {
    encoding: 'utf8', env: { PATH: dir + ':/usr/bin:/bin', LOG: log, TMPDIR: dir, GITHUB_OUTPUT: output, VERSION: version, TAGS: 'v1.0.0-mainnet', HEADERS: 'HTTP/2 200', ...extra },
  });
  const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '');
  return { code: r.status, out: read(output), calls: read(log), log: r.stdout + r.stderr };
}

test('without a release tag, anything but the look-only preview on the mainnet address fails', () => {
  // The preview tells search engines to skip it; a release never does (test/unit/mainnetPreview.test.ts).
  for (const HEADERS of ['HTTP/2 200', 'HTTP/2 200\nx-robots-tag: all']) {
    const r = run({ TAGS: '', HEADERS });
    expect(r.out).toContain('result=FAIL'); expect(r.out).toContain('failure=Mainnet serves a release, but no v*-mainnet tag exists');
    expect(r.code).toBe(1);
  }
});

test('an older release than the newest tag fails, so a silent rollback is seen', () => {
  const r = run({ TAGS: 'v1.1.0-mainnet\nv1.0.0-mainnet' });
  expect(r.out).toContain('failure=The live release is not the newest tag, v1.1.0-mainnet'); expect(r.code).toBe(1);
  expect(r.calls).toContain('git tag -l --sort=-v:refname v*-mainnet');
});

test('before the first mainnet release there is nothing to check, and it says so', () => {
  const r = run({ TAGS: '', HEADERS: 'HTTP/2 200\nX-Robots-Tag: noindex' });
  expect(r.out).toContain('result=SKIP');
  expect(r.code, r.log).toBe(0);
  expect(r.calls).not.toMatch(/worktree|npm|verify-live/);
});

test('it checks the signed tag, builds the live commit for mainnet, compares the site and reads the settings against the chain', () => {
  const r = run();
  expect(r.out).toContain('result=PASS'); expect(r.out).toContain('commit=' + sha);
  expect(r.code, r.log).toBe(0);
  expect(r.calls).toContain('https://swap.polkadex.ee/version.json');
  expect(r.calls).toMatch(/git worktree add --detach .* abcd123456780{28}/);
  const order = ['scripts/release/check-tag.sh mainnet', 'npm ci --ignore-scripts', 'scripts/release/build.sh', 'scripts/release/verify-live.sh mainnet --daily', 'scripts/spikes/mainnet-smoke.mjs --network polkadex'];
  expect(order.map((x) => r.calls.indexOf(x)).every((at, i, all) => at >= 0 && (i === 0 || at > all[i - 1]!)), r.calls).toBe(true);
  // Nothing of the test network, and nothing that could send.
  expect(r.calls).not.toMatch(/testnet|sepolia|--send/i);
  expect(r.calls).toContain('git worktree remove');
});

test.each([
  ['a release without a valid signed tag', { TAG_FAIL: 'FAIL check-tag: no vX.Y.Z-mainnet tag on HEAD' }, 'FAIL check-tag: no vX.Y.Z-mainnet tag on HEAD', /npm|build\.sh|verify-live/],
  ['a site that differs', { SITE_FAIL: 'FAIL verify-live: index.html differs' }, 'FAIL verify-live: index.html differs', /mainnet-smoke/],
  ['settings that no longer match the chain', { CHAIN_FAIL: 'FAILED  USDT asset is not sufficient' }, 'FAILED  USDT asset is not sufficient', /--send/],
  ['a testnet build on the mainnet address', { VERSION: version.replace('"polkadex"', '"polkadex-testnet"') }, 'Expected a mainnet release commit in version.json', /worktree add/],
  ['a commit that is not on main', { VERSION: version.replace(sha, '999999999999') }, 'Live commit does not uniquely identify a mainline release', /worktree add/],
  ['a release change during the check', { NEXT_VERSION: version.replace(sha, '112233445566') }, 'Mainnet release changed during the check', /--send/],
])('%s fails', (_name, extra, failure, never) => {
  const r = run(extra as Record<string, string>);
  expect(r.out).toContain('result=FAIL'); expect(r.out).toContain('failure=' + failure);
  expect(r.code).toBe(1);
  expect(r.calls).not.toMatch(never);
});

test('the workflow runs daily and by hand on main, holds no secret, and only its reporting job can write an issue', () => {
  const yaml = workflow();
  expect(yaml).toContain('name: daily-mainnet-check');
  expect(yaml).toMatch(/workflow_dispatch:/);
  expect(yaml.match(/cron: ['"]\d+ \d+ \* \* \*['"]/g)).toHaveLength(1);
  const parsed = readWorkflow(FILE);
  expect(parsed.permissions).toEqual({ contents: 'none' });
  expect(parsed.jobs.check!.permissions).toEqual({ contents: 'read' });
  expect(parsed.jobs.report!.permissions).toEqual({ issues: 'write' });
  const [check, post] = yaml.split('\n  report:');
  expect(check).toContain("github.ref == 'refs/heads/main'"); expect(check).toContain('fetch-depth: 0'); expect(check).toContain('persist-credentials: false');
  expect(check).toContain('node scripts/ci/daily-mainnet-check.mjs');
  expect(check).not.toMatch(/issues: write|github.token|GH_TOKEN/);
  expect(post).not.toMatch(/checkout@|contents:|npm |uses:|scripts\//);
  expect(yaml).not.toMatch(/secrets\.|--send|pull_request|CLOUDFLARE|environment:/i);
});

test.each([
  ['success', 'PASS', '', null], ['success', 'SKIP', '', null], ['success', 'SKIP', '', null, '1'], ['success', 'PASS', '', 'PASS', '1'],
  ['failure', 'FAIL', 'FAIL verify-live: index.html differs', 'FAIL verify-live: index.html differs'], ['failure', '', '', 'Check did not complete'], ['cancelled', '', '', 'Check did not complete'],
])('a %s day with result %o is reported on #496 when it failed, and a good Monday once so that silence means a stopped check', (state, result, failure, expected, weekday = '3') => {
  const step = (workflow().split('\n  report:')[1] ?? '').split('run: |\n')[1] ?? '';
  expect(step).not.toBe('');
  const r = spawnSync('bash', ['-c', 'gh() { printf "%s\\n" "$@"; }\ndate() { case "$*" in *%u*) echo "$WEEKDAY" ;; *) echo 2027-01-04 ;; esac; }\n' + step.replace(/^ {10}/gm, '')], {
    encoding: 'utf8', env: { PATH: '/usr/bin:/bin', GITHUB_REPOSITORY: 'owner/repo', GITHUB_RUN_ID: '42', CHECK_STATE: state, RESULT: result, COMMIT: sha, FAILURE: failure, WEEKDAY: weekday },
  });
  expect(r.status, r.stderr).toBe(0);
  if (expected === null) { expect(r.stdout).toBe(''); return; }
  expect(r.stdout).toContain('issue\ncomment\n496'); expect(r.stdout).toContain(expected); expect(r.stdout).toContain('actions/runs/42');
});

test('a failure line cannot mention, link or refer to anything in the issue', () => {
  const r = run({ SITE_FAIL: 'FAIL verify-live: see #157, www.example.org, https://example.org/x and @everyone' });
  const failure = /^failure=(.*)$/m.exec(r.out)![1]!;
  expect(failure).toContain('FAIL verify-live: see'); expect(failure).not.toMatch(/[@#]|www\.|https?:/);
});
