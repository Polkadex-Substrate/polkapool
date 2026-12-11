// CI must run the same pinned browser as the lockfile without depending on
// Ubuntu package mirrors at job startup. These checks also catch dependency
// upgrades that forget to update the preinstalled browser image.
import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const workflow = read('.github/workflows/ci.yml');
const e2e = workflow.slice(workflow.indexOf('\n  e2e:\n'));
const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));

test('browser CI uses a digest-pinned Playwright image matching every installed Playwright package', () => {
  const version = pkg.devDependencies['@playwright/test'];
  expect(version).toMatch(/^\d+\.\d+\.\d+$/);
  for (const name of ['@playwright/test', 'playwright', 'playwright-core']) expect(lock.packages[`node_modules/${name}`].version).toBe(version);
  const image = e2e.match(/^\s+image: (\S+)$/m)?.[1];
  expect(image).toMatch(new RegExp(`^mcr\\.microsoft\\.com/playwright:v${version.replaceAll('.', '\\.')}\\-noble@sha256:[a-f0-9]{64}$`));
  const captureImage = read('.github/workflows/status-screens.yml').match(/^\s+image: (\S+)$/m)?.[1];
  expect(captureImage).toBe(image);
  expect(e2e).not.toMatch(/\b(?:apt-get|apt|playwright install)\b/);
});

test('every CI job (scope, check, docs, ci-ok, e2e) explicitly selects Ubuntu 24.04 rather than a migrating latest label', () => {
  expect([...workflow.matchAll(/^\s+runs-on: (.+)$/gm)].map((m) => m[1])).toEqual(['ubuntu-24.04', 'ubuntu-24.04', 'ubuntu-24.04', 'ubuntu-24.04', 'ubuntu-24.04']);
});

test('CI uses immutable action commits with documented Node 24-compatible release versions', () => {
  const lines = workflow.split('\n').filter((line) => /^\s+uses: actions\//.test(line));
  expect(lines).toHaveLength(8);
  for (const line of lines) expect(line).toMatch(/actions\/(?:checkout|setup-node|upload-artifact)@[a-f0-9]{40} # v[5-9]\.\d+\.\d+$/);
});

test('the action pinning guard fails future unpinned changes', () => {
  expect(read('scripts/guards/actions-pinned.conf')).toMatch(/^ACTIONS_PINNED_MODE="fail"$/m);
});

test('the report upload requires an existing report and does not run after cancellation', () => {
  const report = e2e.match(/      - name: Keep the browser report when available\n([\s\S]*?)(?=\n      - name:|$)/)![1]!;
  expect(report).toContain("if: ${{ !cancelled() && hashFiles('playwright-report/**') != '' }}");
  expect(report).toContain('path: playwright-report/');
});

test('report-hosting failures are bounded and cannot fail passing browser tests or hide their own failure', () => {
  const report = e2e.match(/      - name: Keep the browser report when available\n([\s\S]*?)(?=\n      - name:|$)/)![1]!;
  expect(report).toMatch(/^        id: browser-report$/m);
  expect(report).toMatch(/^        timeout-minutes: 3$/m);
  expect(report).toMatch(/^        continue-on-error: true$/m);
  const warning = e2e.match(/      - name: Report upload unavailable\n([\s\S]*?)(?=\n      - name:|$)/)?.[1];
  expect(warning).toContain("if: ${{ !cancelled() && steps.browser-report.outcome == 'failure' }}");
  expect(warning).toContain('::warning::Browser report upload failed.');
  expect(warning).toContain('End-to-end tests log');
});

test('the full browser suite remains mandatory after the exact lockfile install', () => {
  const tests = e2e.match(/      - name: End-to-end tests\n([\s\S]*?)(?=\n      - name:|$)/)?.[1];
  expect(tests?.trim()).toBe('run: npm run test:e2e');
  expect(e2e).toContain('run: npm ci --ignore-scripts');
  // Only the optional artifact step may tolerate failure. Installation, tests
  // and the job itself must still fail normally, regardless of the upload.
  const withoutReport = e2e.replace(/      - name: Keep the browser report when available\n[\s\S]*?(?=\n      - name:|$)/, '');
  expect(withoutReport).not.toContain('continue-on-error:');
});
