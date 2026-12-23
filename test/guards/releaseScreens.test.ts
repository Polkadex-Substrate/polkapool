// #98. A green browser job alone does not establish which images were taken.
import { expect, test } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { readWorkflow } from '../helpers/workflowYaml.ts';

const workflow = '.github/workflows/inventory-98.yml';
const script = 'scripts/ci/release-screens.mjs';
const list = 'scripts/ci/release-screens.json';
const sha = '1234abcd'.repeat(5);
const live = ['4/29'];

test('the release screen workflow captures its own revision and retains only the reviewed output directory', () => {
  const w = readWorkflow(workflow);
  expect(w.on).toEqual({ workflow_dispatch: null, pull_request: { paths: [workflow, script, list, 'test/guards/releaseScreens.test.ts'] } });
  const image = (path: string) => readFileSync(path, 'utf8').match(/^\s+image: (\S+)$/m)?.[1];
  expect(image(workflow)).toBe(image('.github/workflows/status-screens.yml'));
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

test('Sprint 4 captures the changed review and failed route read separately', () => {
  const { sprint4 } = JSON.parse(readFileSync(list, 'utf8')) as { sprint4: string[] };
  expect(sprint4.filter(name => /^[78]-/.test(name)).sort()).toEqual([
    '7-across-fee-changed', '8-across-route-unchecked',
  ]);
});

test('screen 10 requires Latest move before and after the simulated receipt', () => {
  const { sprint4 } = JSON.parse(readFileSync(list, 'utf8')) as { sprint4: string[] };
  expect(sprint4.filter(name => name.startsWith('10-')).sort()).toEqual([
    '10-across-received', '10-across-sent',
  ]);
});

test('screen 11 requires the Move review opened by Enter and focus after Back', () => {
  const { sprint5 } = JSON.parse(readFileSync(list, 'utf8')) as { sprint5: string[] };
  expect(sprint5.filter(name => name.startsWith('11-')).sort()).toEqual([
    '11-across-review-back', '11-across-review-by-enter',
  ]);
});

test('screen 14 requires all four staged reference states at both widths, viewport and full page', () => {
  const { sprint5 } = JSON.parse(readFileSync(list, 'utf8')) as { sprint5: string[] };
  expect(sprint5.filter(name => name.startsWith('14-')).sort()).toEqual([
    '14-staged-checking', '14-staged-invalid', '14-staged-not-found', '14-staged-other-account',
  ]);
});

test('screen 15 requires the Buy and Swap heading outline', () => {
  const { sprint5 } = JSON.parse(readFileSync(list, 'utf8')) as { sprint5: string[] };
  expect(sprint5.filter(name => name.startsWith('15-'))).toEqual(['15-staged-buy-headings']);
});

const fixture = (kind: string) => {
  const cwd = mkdtempSync(join(tmpdir(), 'inventory98-'));
  try {
    const dir = join(cwd, 'release-inventory');
    mkdirSync(dir);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
    const { sprint4, sprint5, details } = JSON.parse(readFileSync(list, 'utf8'));
    const names: string[] = [...details];
    for (const stem of sprint4) names.push(stem + '.png', stem + '-phone.png');
    for (const stem of sprint5) for (const width of [320, 1280]) names.push(stem + '-' + width + '.png', stem + '-' + width + '-full.png');
    expect(new Set(names).size).toBe(234);
    if (kind === 'wrong pair' || kind === 'wrong quartet') {
      const from = kind === 'wrong pair' ? '17-pool-arrived-from-nav-1' : '21-withdrawal-keyboard-tracker';
      names.forEach((file, i) => { names[i] = file.replace(from, '999-other'); });
    }
    if (kind === 'missing review error') names[names.indexOf('7-across-fee-changed-phone.png')] = 'extra.png';
    if (kind === 'missing route error') names[names.indexOf('8-across-route-unchecked.png')] = 'extra.png';
    if (kind === 'missing Buy heading') names[names.indexOf('15-staged-buy-headings-320.png')] = 'extra.png';
    if (kind === 'missing sent') names[names.indexOf('10-across-sent-phone.png')] = 'extra.png';
    if (kind === 'missing received') names[names.indexOf('10-across-received.png')] = 'extra.png';
    if (kind === 'missing reference') names[names.indexOf('14-staged-checking-320-full.png')] = 'extra.png';
    if (kind === 'missing') names.pop();
    if (kind === 'missing phone') names[3] = 'extra.png';
    if (kind === 'missing full') names[names.length - 1] = 'extra.png';
    if (kind === 'missing warning') names[1] = 'extra.png';
    for (const [i, file] of names.entries()) {
      const bytes = !i && kind === 'truncated' ? png.subarray(0, 8)
        : !i && kind === 'hollow' ? Buffer.concat([png.subarray(0, 8), png.subarray(-12)]) : png;
      writeFileSync(join(dir, file), !i && kind === 'empty' ? '' : bytes);
    }
    const pending = live.map((id, i) => {
      const [sprint, n] = id.split('/');
      return { file: 'sprint' + sprint + '-screens.spec.ts', title: (!i && kind === 'wrong skip' ? '99' : n) + ' across: staged',
        tests: [{ results: [{ status: 'skipped' }] }] };
    });
    const passed = Array.from({ length: 51 }, (_, i) => ({
      tests: [{ results: [{ status: !i && kind === 'contradiction' ? 'failed' : 'passed' }] }],
    }));
    const stats = { expected: kind === 'partial' ? 50 : 51, unexpected: kind === 'failed' ? 1 : 0, skipped: 1, flaky: 0 };
    writeFileSync(join(cwd, 'screen-results.json'), JSON.stringify({ stats, suites: [{ specs: passed, suites: [{ specs: pending }] }] }));
    const r = spawnSync(process.execPath, [resolve(script)], { cwd, encoding: 'utf8', env: { GITHUB_SHA: kind === 'no commit' ? '' : sha } });
    const index = () => JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
    if (kind === 'complete') {
      expect(r.status, r.stderr).toBe(0);
      expect(index()).toMatchObject({ commit: sha, passed: 51 });
      expect(index().pending.map((x: { id: string }) => x.id).sort()).toEqual([...live].sort());
      expect(index().manual).toEqual([{ id: '4/10', check: 'Verify the spoken status change with a screen reader.' }]);
      expect(index().images).toHaveLength(234);
      expect(index().images[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    } else {
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('Screen inventory');
      expect(index).toThrow(/ENOENT/);
    }
  } finally { rmSync(cwd, { recursive: true, force: true }); }
};

test.each(['complete', 'partial', 'wrong skip', 'failed', 'missing', 'empty', 'no commit', 'missing phone', 'missing full', 'missing warning', 'truncated',
  'wrong pair', 'wrong quartet', 'missing reference', 'missing Buy heading', 'missing sent', 'missing received',
  'missing review error', 'missing route error', 'hollow', 'contradiction'])('capture evidence, %s', fixture);
