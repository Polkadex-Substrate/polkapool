import { afterAll, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../scripts/check-runtime.sh', import.meta.url));
const dirs: string[] = [];
afterAll(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });
function run(node: string | null = 'v22.23.0', npm: string | null = '10.9.8', broken: boolean | 'npm' = false, warnings = false) {
  const dir = mkdtempSync(join(tmpdir(), 'polkapool runtime ')); dirs.push(dir);
  for (const [name, version] of [['node', node], ['npm', npm]]) if (version !== null) {
    const body = (broken === true && name === 'node') || (broken === 'npm' && name === 'npm')
      ? 'echo "dyld: Library not loaded: libsimdjson.34.dylib" >&2; exit 134'
      : `printf '%s\\n' '${version}'`;
    writeFileSync(join(dir, name!), `#!/bin/sh\n${warnings ? 'echo "Runtime warning" >&2\n' : ''}${body}\n`, { mode: 0o755 });
  }
  const result = spawnSync('/bin/bash', [script], { cwd: dir, env: { PATH: dir }, encoding: 'utf8' });
  return { code: result.status, output: result.stdout + result.stderr, dir };
}
test('supported runtimes pass, including executable paths containing spaces', () => {
  const r = run(); expect(r.code, r.output).toBe(0);
  expect(r.output).toContain(`${r.dir}/node`); expect(r.output).toContain('v22.23.0');
  expect(r.output).toContain('10.9.8'); expect(r.output).toContain('Runtime ready');
});
test('missing Node stops before npm', () => {
  const r = run(null); expect(r.code).toBe(1); expect(r.output).toContain('Node was not found');
  expect(r.output).not.toContain('Runtime ready');
});
test('broken Node reports the loader failure and repair guidance before npm', () => {
  const r = run('v22.23.0', null, true); expect(r.code).toBe(1);
  expect(r.output).toContain('libsimdjson.34.dylib'); expect(r.output).toContain('Node could not start');
  expect(r.output).toContain('working Node 22'); expect(r.output).not.toContain('npm was not found');
});
test.each(['v20.19.0', 'v22.9.0', 'v22.10.0', 'v22.11.0', 'v24.0.0', 'unexpected', 'v22.12.0-pre'])('rejects unsupported Node %s', (version) => {
  const r = run(version); expect(r.code).toBe(1); expect(r.output).toContain('Node 22.12 or newer within Node 22');
});
test('accepts the minimum supported Node version (DECISIONS 255)', () => { expect(run('v22.12.0').code).toBe(0); });
test('missing npm provides a separate diagnosis', () => {
  const r = run('v22.23.0', null); expect(r.code).toBe(1); expect(r.output).toContain('npm was not found');
});
test.each(['10.8.0', '10.10.0', '11.0.0', 'unexpected'])('rejects unsupported npm %s', (version) => {
  const r = run('v22.23.0', version); expect(r.code).toBe(1); expect(r.output).toContain('npm 10.9.x is required');
});

test('an npm startup failure preserves its error instead of claiming readiness', () => {
  const r = run('v22.23.0', '10.9.8', 'npm'); expect(r.code).toBe(1);
  expect(r.output).toContain('npm could not start'); expect(r.output).toContain('libsimdjson.34.dylib');
  expect(r.output).not.toContain('Runtime ready');
});

test('runtime warnings on stderr do not invalidate valid version output', () => {
  const r = run('v22.23.0', '10.9.8', false, true);
  expect(r.code, r.output).toBe(0); expect(r.output).toContain('Runtime warning');
  expect(r.output).toContain('Runtime ready');
});
