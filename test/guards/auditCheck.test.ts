// scripts/release/audit-check.mjs: the blocking dependency audit with dated,
// reasoned exceptions. A fake npm answers from files, so no test touches the
// network. Each failure mode has its own case.
import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = join(REPO, 'scripts', 'release', 'audit-check.mjs');
const TMP = mkdtempSync(join(tmpdir(), 'polkapool-audit-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

const TODAY = '2026-11-17';
const realFull = JSON.parse(readFileSync(join(REPO, 'test', 'fixtures', 'npm-audit-full.json'), 'utf8'));
const realProd = JSON.parse(readFileSync(join(REPO, 'test', 'fixtures', 'npm-audit-prod.json'), 'utf8'));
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
  const count = (sev: string) => new Set(entries.filter((e) => e[2] === sev)).size ? Object.values(vulnerabilities).filter((v) => (v as { severity: string }).severity === sev).length : 0;
  return {
    auditReportVersion: 2,
    vulnerabilities,
    metadata: {
      vulnerabilities: { info: 0, low: 0, moderate: count('moderate'), high: count('high'), critical: count('critical'), total: Object.keys(vulnerabilities).length },
      dependencies: { prod: 59, dev: 319, optional: 124, peer: 0, peerOptional: 0, total: 390 },
    },
  };
}
/** What npm prints when the environment blinds it (omit=dev or offline): a clean, dev-less report. */
const BLIND = { auditReportVersion: 2, vulnerabilities: {}, metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 }, dependencies: { prod: 59, dev: 0, optional: 0, peer: 0, peerOptional: 0, total: 59 } } };

let n = 0;
function run(opts: { full: unknown; prod?: unknown; exceptions?: unknown; today?: string; fullStdout?: string; env?: Record<string, string> }) {
  const dir = join(TMP, `case-${n++}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'full.json'), opts.fullStdout ?? JSON.stringify(opts.full));
  writeFileSync(join(dir, 'prod.json'), JSON.stringify(opts.prod ?? report([])));
  writeFileSync(join(dir, 'blind.json'), JSON.stringify(BLIND));
  const exc = join(dir, 'audit-exceptions.json');
  if (opts.exceptions !== undefined) writeFileSync(exc, typeof opts.exceptions === 'string' ? opts.exceptions : JSON.stringify(opts.exceptions));
  const npm = join(dir, 'npm');
  writeFileSync(npm, `#!/bin/sh
case "$*" in
  *--offline=false*) ;;
  *) cat "${dir}/blind.json"; exit 0 ;;
esac
case "$*" in
  *--omit=dev*) cat "${dir}/prod.json" ;;
  *--include=dev*) cat "${dir}/full.json" ;;
  *) cat "${dir}/blind.json" ;;
esac
exit 0
`);
  chmodSync(npm, 0o755);
  const r = spawnSync('node', [SCRIPT], {
    encoding: 'utf8',
    env: { ...process.env, AUDIT_NPM: npm, AUDIT_EXCEPTIONS: exc, AUDIT_TODAY: opts.today ?? TODAY, ...opts.env },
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
    expect(r.out).toContain('PRODUCTION');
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

  // Audit gate review F1: the date must be a real date or the run fails closed.
  test.each([['empty', ''], ['zero', '0'], ['junk', 'soon'], ['impossible', '2026-02-31'], ['padded', ' 2026-11-17']])(
    'fails closed when AUDIT_TODAY is %s, even with an expired exception (F1)', (_n, today) => {
      const r = run({ full: withPico, exceptions: [exception({ expires: '2020-01-01' })], today });
      expect(r.code).toBe(1);
      expect(r.out).toContain('AUDIT_TODAY');
      expect(r.out).not.toContain('EXCEPTED');
    });

  test('names every test seam that is set, loudly (F1)', () => {
    const r = run({ full: report([]), exceptions: [] });
    expect(r.out).toContain('WARNING: test seam AUDIT_NPM is set');
    expect(r.out).toContain('WARNING: test seam AUDIT_EXCEPTIONS is set');
    expect(r.out).toContain('WARNING: test seam AUDIT_TODAY is set');
  });

  // F2: exclusion, not allowlist, and a cross-check against the report's own totals.
  test.each(['HIGH', 'severe', 'Critical', '', 'urgent'])('an unknown severity %j is treated as serious (F2)', (sev) => {
    const r = run({ full: report([['evil', OTHER, sev]]), exceptions: [] });
    expect(r.code).toBe(1);
    expect(r.out).toContain(OTHER);
  });

  test('an advisory with no severity at all is treated as serious (F2)', () => {
    const full = report([['evil', OTHER, 'low']]);
    delete (full.vulnerabilities.evil as { via: Array<Record<string, unknown>> }).via[0]!.severity;
    expect(run({ full, exceptions: [] }).code).toBe(1);
  });

  test('moderate, low and info advisories pass (F2)', () => {
    for (const sev of ['moderate', 'low', 'info']) {
      expect(run({ full: report([['left-pad', OTHER, sev]]), exceptions: [] }).code).toBe(0);
    }
  });

  test('refuses a report that is not auditReportVersion 2 (F2)', () => {
    const r = run({ full: { ...report([]), auditReportVersion: 3 }, exceptions: [] });
    expect(r.code).toBe(1);
    expect(r.out).toContain('auditReportVersion');
  });

  test('fails when the metadata counts highs but no advisory was extracted (F2)', () => {
    const full = report([]);
    full.metadata.vulnerabilities.high = 8;
    const r = run({ full, exceptions: [] });
    expect(r.code).toBe(1);
    expect(r.out).toContain('metadata');
  });

  test('fails when a package is rated high but its via holds only strings that lead nowhere (F2)', () => {
    const full = report([]);
    (full.vulnerabilities as Record<string, unknown>).picomatch = { name: 'picomatch', severity: 'high', via: ['gone'], effects: [] };
    const r = run({ full, exceptions: [] });
    expect(r.code).toBe(1);
    expect(r.out).toContain('picomatch');
    expect(r.out).toContain('no advisory');
  });

  test('a package rated high through a chain that does reach a root advisory is fine (F2)', () => {
    const r = run({ full: withPico, exceptions: [exception()] });
    expect(r.code).toBe(0);
  });

  test('two advisories on one package are both counted (F5)', () => {
    const full = report([['picomatch', PICO, 'high']]);
    (full.vulnerabilities.picomatch as { via: unknown[] }).via.push(advisory('picomatch', OTHER, 'high'));
    const r = run({ full, exceptions: [exception()] });
    expect(r.code).toBe(1);
    expect(r.out).toContain(OTHER);
  });

  // F3: the environment must not blind the full run.
  test('the full run is blind-proof: it passes explicit flags so NODE_ENV and npm_config cannot hide advisories (F3)', () => {
    for (const env of [{ NODE_ENV: 'production' }, { npm_config_omit: 'dev' }, { npm_config_offline: 'true' }]) {
      const r = run({ full: withPico, exceptions: [], env });
      expect(r.code).toBe(1);
      expect(r.out).toContain(PICO);
      expect(r.out).toContain('no exception');
    }
  });

  test('fails when the full run reports zero dev dependencies (F3)', () => {
    const full = report([['picomatch', PICO, 'high']]);
    full.metadata.dependencies.dev = 0;
    const r = run({ full, exceptions: [exception()] });
    expect(r.code).toBe(1);
    expect(r.out).toContain('dev dependencies');
  });

  test('the empty-exceptions blind-run case from the review now fails on the real capture (F3, F5)', () => {
    const r = run({ full: realFull, prod: realProd, exceptions: [], env: { NODE_ENV: 'production', npm_config_offline: 'true' } });
    expect(r.code).toBe(1);
    expect(r.out).toContain(PICO);
  });

  // F4: the registry-outage message must say why.
  test('a real registry outage prints its reason, not an empty one (F4)', () => {
    const outage = { message: 'request to https://registry.npmjs.org/-/npm/v1/security/advisories/bulk failed, reason: connect ECONNREFUSED', error: { summary: '', detail: '' } };
    const r = run({ full: outage, exceptions: [] });
    expect(r.code).toBe(1);
    expect(r.out).toContain('ECONNREFUSED');
    expect(r.out).not.toContain('()');
  });

  // F5: the real captured reports (npm 10.9, 2026-11-17).
  test('the real full capture, with a matching exception, passes and names the one excepted finding (F5)', () => {
    const r = run({ full: realFull, prod: realProd, exceptions: [exception({ reason: 'ReDoS in picomatch; dev tooling only (vite, vitest, tinyglobby, fdir)' })] });
    expect(r.code).toBe(0);
    expect(r.out).toContain(`EXCEPTED ${PICO}`);
  });

  test('the real full capture without an exception fails naming picomatch (F5)', () => {
    const r = run({ full: realFull, prod: realProd, exceptions: [] });
    expect(r.code).toBe(1);
    expect(r.out).toContain('picomatch');
  });

  // F6: the docs and the exception text match the real report.
  test('the committed audit-exceptions.json is a valid array with no stale picomatch entry (removed 2026-11-18, advisory no longer reported)', () => {
    const list = JSON.parse(readFileSync(join(REPO, 'audit-exceptions.json'), 'utf8'));
    expect(Array.isArray(list)).toBe(true);
    expect(list.some((e: { package?: string }) => e.package === 'picomatch')).toBe(false);
  });

  test('the script header and QUALITY.md say only the expiry forces a review (F6)', () => {
    const head = readFileSync(SCRIPT, 'utf8');
    const quality = readFileSync(join(REPO, 'docs', 'QUALITY.md'), 'utf8');
    for (const text of [head, quality]) {
      expect(text).not.toContain('a patched release\n//   forces cleanup');
      expect(text).not.toMatch(/when a patched release lands, delete\s+the entry/);
      expect(text.replace(/\s*\n\s*(\/\/)?\s*/g, ' ')).toMatch(/only the expiry forces/i);
    }
  });
});
