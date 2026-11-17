// scripts/release/audit-check.mjs: the blocking dependency audit with dated,
// reasoned exceptions. A fake npm answers from files, so no test touches the
// network. Each failure mode has its own case.
import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = join(REPO, 'scripts', 'release', 'audit-check.mjs');
const TMP = mkdtempSync(join(tmpdir(), 'polkapool-audit-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

const TODAY = '2026-11-17';
const PICO = 'GHSA-fc5q-39xc-vjpf';
const OTHER = 'GHSA-aaaa-bbbb-cccc';

function advisory(pkg: string, ghsa: string, severity: string) {
  return { source: 1, name: pkg, dependency: pkg, title: `${pkg} problem`, url: `https://github.com/advisories/${ghsa}`, severity, range: '<=1.0.0' };
}
/** An `npm audit --json` body (report version 2) with one root advisory per entry plus a pure-chain entry. */
function report(entries: Array<[string, string, string]>) {
  const vulnerabilities: Record<string, unknown> = {};
  for (const [pkg, ghsa, sev] of entries) {
    vulnerabilities[pkg] = { name: pkg, severity: sev, via: [advisory(pkg, ghsa, sev)], effects: ['vite'] };
    vulnerabilities['vite'] = { name: 'vite', severity: sev, via: [pkg], effects: [] };
  }
  return { auditReportVersion: 2, vulnerabilities, metadata: {} };
}

let n = 0;
function run(opts: { full: unknown; prod?: unknown; exceptions?: unknown; today?: string; fullStdout?: string }) {
  const dir = join(TMP, `case-${n++}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'full.json'), opts.fullStdout ?? JSON.stringify(opts.full));
  writeFileSync(join(dir, 'prod.json'), JSON.stringify(opts.prod ?? report([])));
  const exc = join(dir, 'audit-exceptions.json');
  if (opts.exceptions !== undefined) writeFileSync(exc, typeof opts.exceptions === 'string' ? opts.exceptions : JSON.stringify(opts.exceptions));
  const npm = join(dir, 'npm');
  writeFileSync(npm, `#!/bin/sh
case "$*" in *--omit=dev*) cat "${dir}/prod.json" ;; *) cat "${dir}/full.json" ;; esac
exit 1
`);
  chmodSync(npm, 0o755);
  const r = spawnSync('node', [SCRIPT], {
    encoding: 'utf8',
    env: { ...process.env, AUDIT_NPM: npm, AUDIT_EXCEPTIONS: exc, AUDIT_TODAY: opts.today ?? TODAY },
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

const exception = (over: Record<string, unknown> = {}) => ({
  id: PICO, package: 'picomatch', scope: 'dev only', expires: '2026-12-15',
  reason: 'no patched version; dev tooling only', ...over,
});
const withPico = report([['picomatch', PICO, 'high']]);

describe('audit-check', () => {
  test('passes when there is nothing high or critical', () => {
    const r = run({ full: report([['left-pad', OTHER, 'moderate']]), exceptions: [] });
    expect(r.code).toBe(0);
  });

  test('passes with a valid exception and prints the excepted finding', () => {
    const r = run({ full: withPico, exceptions: [exception()] });
    expect(r.code).toBe(0);
    expect(r.out).toContain(`EXCEPTED ${PICO}`);
    expect(r.out).toContain('picomatch');
    expect(r.out).toContain('2026-12-15');
  });

  test('fails on a high advisory with no exception', () => {
    const r = run({ full: report([['picomatch', PICO, 'high'], ['evil', OTHER, 'critical']]), exceptions: [exception()] });
    expect(r.code).toBe(1);
    expect(r.out).toContain(OTHER);
    expect(r.out).toContain('no exception');
  });

  test('fails when the exceptions file is missing and there is a high advisory', () => {
    const r = run({ full: withPico });
    expect(r.code).toBe(1);
    expect(r.out).toContain(PICO);
  });

  test('fails on an expired exception', () => {
    const r = run({ full: withPico, exceptions: [exception({ expires: '2026-11-16' })] });
    expect(r.code).toBe(1);
    expect(r.out).toContain('expired');
    expect(r.out).toContain('2026-11-16');
  });

  test('fails on a stale exception that matches no finding', () => {
    const r = run({ full: report([]), exceptions: [exception()] });
    expect(r.code).toBe(1);
    expect(r.out).toContain('remove the stale exception');
  });

  test('fails when the exception names the wrong package', () => {
    const r = run({ full: withPico, exceptions: [exception({ package: 'other' })] });
    expect(r.code).toBe(1);
    expect(r.out).toContain('remove the stale exception');
  });

  test('refuses an exception whose advisory is in production dependencies', () => {
    const r = run({ full: withPico, prod: withPico, exceptions: [exception()] });
    expect(r.code).toBe(1);
    expect(r.out).toContain('production');
  });

  test('a production high fails even when it is not excepted at all', () => {
    const r = run({ full: report([['evil', OTHER, 'high']]), prod: report([['evil', OTHER, 'high']]), exceptions: [] });
    expect(r.code).toBe(1);
    expect(r.out).toContain('production');
    expect(r.out).toContain(OTHER);
  });

  test('refuses an expiry more than 30 days ahead', () => {
    const r = run({ full: withPico, exceptions: [exception({ expires: '2026-12-18' })] });
    expect(r.code).toBe(1);
    expect(r.out).toContain('30 days');
  });

  test('accepts an expiry exactly 30 days ahead', () => {
    const r = run({ full: withPico, exceptions: [exception({ expires: '2026-12-17' })] });
    expect(r.code).toBe(0);
  });

  test.each([
    ['no reason', { reason: '' }],
    ['scope other than dev only', { scope: 'all' }],
    ['a malformed advisory id', { id: 'CVE-2026-1' }],
    ['a malformed date', { expires: 'soon' }],
    ['an impossible date', { expires: '2026-02-31' }],
    ['no package', { package: undefined }],
  ])('rejects an exception with %s', (_name, over) => {
    const r = run({ full: withPico, exceptions: [exception(over)] });
    expect(r.code).toBe(1);
    expect(r.out).toContain('audit-exceptions.json');
  });

  test('rejects an exceptions file that is not a JSON array', () => {
    expect(run({ full: withPico, exceptions: '{"a":1}' }).code).toBe(1);
    expect(run({ full: withPico, exceptions: 'not json' }).code).toBe(1);
  });

  test('rejects a duplicate exception', () => {
    const r = run({ full: withPico, exceptions: [exception(), exception()] });
    expect(r.code).toBe(1);
    expect(r.out).toContain('twice');
  });

  test('fails closed when npm audit gives no usable report', () => {
    expect(run({ full: null, fullStdout: 'boom', exceptions: [] }).code).toBe(1);
    expect(run({ full: { error: { code: 'ENOAUDIT', summary: 'registry down' } }, exceptions: [] }).code).toBe(1);
  });
});
