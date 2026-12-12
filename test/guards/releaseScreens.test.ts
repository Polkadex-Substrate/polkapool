// #98. A green browser job alone does not establish which images were taken.
import { expect, test } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { readWorkflow } from '../helpers/workflowYaml.ts';

const workflow = '.github/workflows/inventory-98.yml';
const script = 'scripts/ci/release-screens.mjs';
const sha = '1234abcd'.repeat(5);
const live = ['4/7', '4/8', '4/10', '4/29', '5/11', '5/14', '5/15'];

test('the release screen workflow captures its own revision and retains only the reviewed output directory', () => {
  const w = readWorkflow(workflow);
  expect(w.on).toEqual({ workflow_dispatch: null, pull_request: { paths: [workflow, script, 'test/guards/releaseScreens.test.ts'] } });
  expect(w.permissions).toEqual({ contents: 'read' });
  const job = w.jobs.capture!;
  expect(job.permissions).toBeUndefined();
  expect(job.environment).toBeUndefined();
  const [checkout, , install, capture, verify, upload] = job.steps;
  expect(checkout!.with).toEqual({ 'persist-credentials': false });
  expect(install!.run).toContain('npm ci --ignore-scripts');
  expect(capture!.env).toMatchObject({ SPRINT4_SCREENS: '1', SPRINT5_SCREENS: '1', SCREENS_DIR: 'release-inventory', PLAYWRIGHT_JSON_OUTPUT_FILE: 'screen-results.json' });
  expect(capture!.run).toMatch(/sprint4-screens.*sprint5-screens.*--project=chromium.*--reporter=list,json/);
  expect(verify!.run).toBe('node ' + script);
  expect(upload!.with).toMatchObject({ name: 'release-screen-inventory-${{ github.sha }}', path: 'release-inventory/', 'if-no-files-found': 'error' });
  expect(upload!.if).toBeUndefined();
  expect(readFileSync(workflow, 'utf8')).not.toMatch(/\bref:|secrets\.|github\.token|continue-on-error/);
});

const fixture = (kind: string) => {
  const cwd = mkdtempSync(join(tmpdir(), 'inventory98-'));
  try {
    const dir = join(cwd, 'release-inventory');
    mkdirSync(dir);
    const png = Buffer.from('89504e470d0a1a0a', 'hex');
    for (let i = 0; i < 198; i++) {
      if (kind === 'missing' && !i) continue;
      writeFileSync(join(dir, i + '-page-' + (i % 2 ? '1280' : '320') + '.png'), !i && kind === 'empty' ? '' : png);
    }
    const pending = live.map((id, i) => {
      const [sprint, n] = id.split('/');
      return { file: 'sprint' + sprint + '-screens.spec.ts', title: (!i && kind === 'wrong skip' ? '99' : n) + ' across: staged',
        tests: [{ results: [{ status: 'skipped' }] }] };
    });
    const stats = { expected: kind === 'partial' ? 44 : 45, unexpected: kind === 'failed' ? 1 : 0, skipped: 7, flaky: 0 };
    writeFileSync(join(cwd, 'screen-results.json'), JSON.stringify({ stats, suites: [{ specs: [], suites: [{ specs: pending }] }] }));
    const r = spawnSync(process.execPath, [resolve(script)], { cwd, encoding: 'utf8', env: { GITHUB_SHA: kind === 'no commit' ? '' : sha } });
    const index = () => JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
    if (kind === 'complete') {
      expect(r.status, r.stderr).toBe(0);
      expect(index()).toMatchObject({ commit: sha, passed: 45 });
      expect(index().pending.map((x: { id: string }) => x.id).sort()).toEqual([...live].sort());
      expect(index().images).toHaveLength(198);
      expect(index().images[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    } else {
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('Screen inventory');
      expect(index).toThrow(/ENOENT/);
    }
  } finally { rmSync(cwd, { recursive: true, force: true }); }
};

test.each(['complete', 'partial', 'wrong skip', 'failed', 'missing', 'empty', 'no commit'])('capture evidence, %s', fixture);
