// Shared by the daily checks of the live apps (daily-testnet-check.mjs, daily-mainnet-check.mjs). Public reads only.
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const transient = /curl (?:exit |\()(?:5|6|7|18|28|35|52|55|56|92)\b|\bHTTP (?:408|429|5\d\d)\b|returned error: (?:408|429|5\d\d)|timed? ?out|ECONNRESET|ENOTFOUND|EAI_AGAIN|fetch failed|does not resolve|could not connect to|connection closed|websocket (?:error|closed)|move\.rpc|unreachable|\bUNREADABLE\b/i;

const FIRST_FAILURE = /^(FAIL\b|FAILED:|readiness check failed:|problem:|ERROR:|curl:|npm error)/i;

/** @param {{ name: string, network: string, site: string, failures?: RegExp }} live `failures`: how a tool's first failing line starts */
export function dailyCheck({ name, network, site, failures = FIRST_FAILURE }) {
  const report = { commit: 'unknown', result: 'FAIL', retried: 'no', failure: '' };

  function run(command, args, cwd = process.cwd()) {
    const r = spawnSync(command, args, {
      cwd, encoding: 'utf8', timeout: 600_000, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NETWORK: network },
    });
    if (r.status === 0) return r.stdout;
    const lines = (r.stdout + '\n' + r.stderr).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const first = lines.find(line => failures.test(line));
    throw new Error(first ?? r.error?.message ?? lines.at(-1) ?? command + ' failed');
  }

  async function read(command, args, cwd) {
    try {
      return run(command, args, cwd);
    } catch (error) {
      if (!transient.test(error.message)) throw error;
      report.retried = 'yes';
      await wait(1000);
      return run(command, args, cwd);
    }
  }

  async function liveCommit() {
    const raw = await read('curl', ['-fsS', '--max-time', '20', '--max-filesize', '4096', site + '/version.json']);
    let version;
    try { version = JSON.parse(raw); } catch { throw new Error('Invalid version.json'); }
    if (version?.network !== network || typeof version.commit !== 'string' || !/^[a-f0-9]{12}$/.test(version.commit)) {
      throw new Error(`Expected a ${name} release commit in version.json`);
    }
    return version.commit;
  }

  /** Runs `check` in a clean checkout of the live commit, with that directory and the full commit. */
  async function inLiveRelease(check) {
    report.commit = await liveCommit();
    // Never execute an arbitrary revision supplied by a server. Resolve the
    // short stamp against the workflow's own mainline history only.
    const history = run('git', ['rev-list', '--first-parent', 'HEAD']).split('\n');
    const matches = history.filter(hash => hash.startsWith(report.commit));
    if (matches.length !== 1) throw new Error('Live commit does not uniquely identify a mainline release');
    const dir = mkdtempSync(join(tmpdir(), 'polkapool-daily-'));
    const release = join(dir, 'release');
    try {
      run('git', ['worktree', 'add', '--detach', release, matches[0]]);
      try {
        await check(release, matches[0]);
      } finally {
        run('git', ['worktree', 'remove', '--force', release]);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  async function unchanged() {
    if (await liveCommit() !== report.commit) throw new Error(`${name[0].toUpperCase()}${name.slice(1)} release changed during the check`);
  }

  /** Runs `check`, which returns 'SKIP' when there is nothing to check, and writes the report. */
  async function finish(check) {
    try {
      report.result = (await check()) ?? 'PASS';
    } catch (error) {
      // One bounded line. Remote responses must not turn into links, mentions,
      // additional GitHub outputs or commands in the issue-writing job.
      report.failure = error.message.split(/[\r\n]/, 1)[0].replace(/(?:https?|wss?):\/\/\S+/gi, '[endpoint]')
        .replace(/\bwww\./gi, ' ').replace(/[\x00-\x1f\x7f@#<>~\x60]/g, ' ').slice(0, 240);
      process.exitCode = 1;
    }
    const output = Object.entries(report).map(([key, value]) => key + '=' + value).join('\n') + '\n';
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
    process.stdout.write(output);
  }

  return { run, read, inLiveRelease, unchanged, finish };
}
