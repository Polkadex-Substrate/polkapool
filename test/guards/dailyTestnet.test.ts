// Exercise the command a scheduled run uses, with no network, credentials or real repository writes.
import { afterEach, expect, test } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readWorkflow } from '../helpers/workflowYaml.ts';

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const sha = 'abcd12345678';
const version = JSON.stringify({ network: 'polkadex-testnet', commit: sha });
const workflow = () => readFileSync('.github/workflows/daily-testnet-check.yml', 'utf8');

function run(extra: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'testnet-check-'));
  dirs.push(dir);
  const fake = (name: string, body: string) => writeFileSync(join(dir, name),
    '#!/bin/sh\necho "' + name + ' $*" >> "$LOG"\n' + body + '\n', { mode: 0o755 });
  fake('curl', 'if [ -f "$TMPDIR/read" ] && [ -n "$NEXT_VERSION" ]; then echo "$NEXT_VERSION"; else echo "$VERSION"; fi\ntouch "$TMPDIR/read"');
  fake('git', `case "$1 $2" in
    "rev-list --first-parent") echo "abcd123456780000000000000000000000000000" ;;
    "worktree add") mkdir -p "$4" ;;
    "worktree remove") rmdir "$4" ;;
    *) exit 2 ;;
  esac`);
  fake('npm', 'test "$1" = ci');
  fake('bash', `case "$1" in
    scripts/release/build.sh) test "$NETWORK" = "polkadex-testnet" ;;
    scripts/release/verify-live.sh)
      test "$2 $3" = "testnet --daily" && test -d "$4" || exit 2
      if [ -n "$SITE_FAIL" ]; then echo "OK site"; echo "$SITE_FAIL"; echo "FAIL secondary"; exit 1; fi ;;
    *) exit 2 ;;
  esac`);
  fake('node', `if [ -n "$RPC_FAIL" ] && [ ! -f "$TMPDIR/tried" ]; then
    touch "$TMPDIR/tried"
    echo "$RPC_FAIL" >&2
    exit 1
  fi`);
  const output = join(dir, 'output'), log = join(dir, 'log');
  const r = spawnSync(process.execPath, ['scripts/ci/daily-testnet-check.mjs'], {
    encoding: 'utf8', env: { PATH: dir + ':/usr/bin:/bin', LOG: log, TMPDIR: dir, GITHUB_OUTPUT: output, VERSION: version, ...extra },
  });
  const read = (path: string) => existsSync(path) ? readFileSync(path, 'utf8') : '';
  return { code: r.status, out: read(output), calls: read(log), log: r.stdout + r.stderr };
}

test('a daily and manual workflow runs on main and isolates issue posting from checkout and build', () => {
  const yaml = workflow();
  expect(yaml).toContain('name: daily-testnet-check');
  expect(yaml).toMatch(/workflow_dispatch:/);
  expect(yaml.match(/cron: ['"]\d+ \d+ \* \* \*['"]/g)).toHaveLength(1);
  const parsed = readWorkflow('.github/workflows/daily-testnet-check.yml');
  expect(parsed.permissions).toEqual({ contents: 'none' });
  expect(parsed.jobs.check!.permissions).toEqual({ contents: 'read' });
  expect(parsed.jobs.report!.permissions).toEqual({ issues: 'write' });
  const [check, post] = yaml.split('\n  report:');
  expect(check).toContain("github.ref == 'refs/heads/main'");
  expect(check).toContain('contents: read');
  expect(check).toContain('fetch-depth: 0');
  expect(check).toContain('persist-credentials: false');
  expect(check).toContain('node scripts/ci/daily-testnet-check.mjs');
  expect(check).not.toMatch(/issues: write|github.token|GH_TOKEN/);
  expect(post).toContain('issues: write');
  expect(post).toContain('always()');
  expect(post).toContain('gh issue comment 157');
  expect(post).toContain('date -u');
  expect(post).not.toMatch(/checkout@|contents:|npm |uses:|scripts\//);
  expect(yaml).not.toMatch(/secrets\.|--send|pull_request|CLOUDFLARE|wallet/i);
});

test('builds the deployed mainline commit and runs the public checks for both directions', () => {
  const r = run();
  expect(r.code, r.log).toBe(0);
  expect(r.out).toContain('commit=' + sha);
  expect(r.out).toContain('result=PASS');
  expect(r.calls).toContain('https://swap-testnet.polkadex.ee/version.json');
  expect(r.calls).toMatch(/git worktree add --detach .* abcd123456780{28}/);
  expect(r.calls).toContain('npm ci --ignore-scripts');
  expect(r.calls).toContain('bash scripts/release/verify-live.sh testnet --daily');
  expect(r.calls).toContain('scripts/spikes/bridge-live-roundtrip.mjs --checks-only --sepolia-rpc https://sepolia.gateway.tenderly.co --relayer-hours 336 --relayer-max-age-hours 336');
  expect(r.calls).not.toContain('--send');
  expect(r.calls).toContain('git worktree remove');
});

test.each(['{', '{"commit":"abcd12345678","network":"polkadex"}', '{"commit":"HEAD","network":"polkadex-testnet"}',
  '{"commit":"111111111111","network":"polkadex-testnet"}'])('invalid or foreign live version %s cannot choose a build', (VERSION) => {
  const r = run({ VERSION });
  expect(r.code).toBe(1);
  expect(r.out).toContain('result=FAIL');
  expect(r.calls).not.toMatch(/worktree add|npm ci/);
});

test('a new deployment during the check invalidates the result for the previous commit', () => {
  const r = run({ NEXT_VERSION: version.replace(sha, '112233445566') });
  expect(r.code).toBe(1);
  expect(r.out).toContain('result=FAIL');
  expect(r.out).toContain('release changed');
});

test.each([
  'FAILED: connection timed out',
  'readiness check failed: could not connect to wss://rpc.example\nproblem: the readiness check did not say READY',
  'FAILED: no Polkadex endpoint usable: (websocket error)',
  'FAILED: connection closed',
])('reports a recovered transient dry-run failure and retries only that step (%s)', (RPC_FAIL) => {
  const r = run({ RPC_FAIL });
  expect(r.code, r.log).toBe(0);
  expect(r.calls.match(/--checks-only/g)).toHaveLength(2);
  expect(r.calls.match(/verify-live.sh/g)).toHaveLength(1);
  expect(r.out).toContain('retried=yes');
  expect(r.out).toContain('result=PASS');
});

test('two transient failures stop before the bridge and preserve the first failing line', () => {
  const r = run({ SITE_FAIL: 'FAIL verify-live: curl exit 22, HTTP 503' });
  expect(r.code).toBe(1);
  expect(r.calls.match(/verify-live.sh/g)).toHaveLength(2);
  expect(r.calls).not.toContain('--checks-only');
  expect(r.out).toContain('result=FAIL');
  expect(r.out).toContain('retried=yes');
  expect(r.out).toContain('failure=FAIL verify-live: curl exit 22, HTTP 503');
  expect(r.out).not.toContain('secondary');
  expect(r.calls).toContain('git worktree remove');
});

test('only the exact FAILED: and FAIL markers name the first failing line, as before', () => {
  const r = run({ RPC_FAIL: 'Failed to fetch a price hint\nproblem: relayer NOT OBSERVED' });
  expect(r.out).toContain('failure=problem: relayer NOT OBSERVED');
});

test('a bad signature or missing delivery fails at once and the report is safe to post', () => {
  const bad = run({ SITE_FAIL: 'FAIL verify-live: status.json signature rejected @everyone https://example.org/hidden' });
  expect(bad.code).toBe(1);
  expect(bad.calls.match(/verify-live.sh/g)).toHaveLength(1);
  expect(bad.out).toContain('signature rejected');
  expect(bad.out).not.toMatch(/@everyone|hidden/);
  const stale = run({ RPC_FAIL: 'problem: relayer NOT OBSERVED' });
  expect(stale.code).toBe(1);
  expect(stale.calls.match(/--checks-only/g)).toHaveLength(1);
  expect(stale.out).toContain('relayer NOT OBSERVED');
});

test.each([
  ['success', 'PASS', '', 'PASS'],
  ['failure', 'FAIL', 'FAIL verify-live: signature rejected', 'FAIL verify-live: signature rejected'],
  ['failure', '', '', 'FAIL'],
])('the reporting job posts a dated result on #157 even after a %s step (%s)', (state, result, failure, expected) => {
  const step = workflow().split('\n  report:')[1]!.split('run: |\n')[1]!;
  const body = step.replace(/^          /gm, '');
  const r = spawnSync('bash', ['-c', 'gh() { printf "%s\\n" "$@"; }\n' + body], {
    encoding: 'utf8', env: { PATH: '/usr/bin:/bin', GITHUB_REPOSITORY: 'owner/repo', CHECK_STATE: state,
      RESULT: result, COMMIT: sha, FAILURE: failure, RETRIED: 'yes' },
  });
  expect(r.status, r.stderr).toBe(0);
  expect(r.stdout).toContain('issue\ncomment\n157');
  expect(r.stdout).toContain(new Date().toISOString().slice(0, 10));
  expect(r.stdout).toContain(sha);
  expect(r.stdout).toContain(expected);
  expect(r.stdout).toMatch(/retried/i);
  if (state === 'failure') expect(r.stdout).not.toContain('PASS');
});

test('the daily check guide uses the five-day launch gate on one candidate (#157)', () => {
  const guide = readFileSync('docs/RELEASE.md', 'utf8');
  const daily = guide.split('### Daily testnet check (#228)')[1]!.split(/^## /m)[0]!.replace(/\s+/g, ' ');
  expect(daily).toMatch(/#157 requires (?:five|5) consecutive UTC days of PASS on the same release candidate/i);
  expect(daily).not.toMatch(/\b(?:seven|7)[ -](?:consecutive )?(?:UTC )?days?\b/i);
  expect(daily).toMatch(/a missing day, a failed day or a new release breaks the streak/i);
  expect(daily).toMatch(/keep #228 open until the full (?:five|5)-day count is met/i);
});
