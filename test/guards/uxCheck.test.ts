// The UX check (scripts/ux-check.mjs) is shared with the other Polkadex apps,
// so its own tests run as they are. Here: they pass, and the settings fit this app.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
const REPO = fileURLToPath(new URL('../..', import.meta.url));
// Plain scripts without types, so they are loaded by their address.
const load = (path: string) => import(new URL(`../../scripts/${path}`, import.meta.url).href);
const { checkText } = await load('ux-check.mjs');
const settings = (await load('ux-check.config.mjs')).default;

test('the shared tests of the check pass', () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('NODE_TEST')));
  const r = spawnSync(process.execPath, ['--test', 'scripts/uxCheck.test.mjs'], { cwd: REPO, encoding: 'utf8', env });
  expect(r.status, r.stdout.slice(-3000)).toBe(0);
  expect(r.stdout).toMatch(/pass [1-9]\d/);
}, 120_000);

test('it reads the screens and the copy, allows colours in the token file only, and no gradient', () => {
  for (const path of ['src/ui/styles.css', 'src/copy/en.ts', 'src/App.tsx', 'index.html']) expect(settings.files.test(path) && !settings.skip.test(path), path).toBe(true);
  for (const path of ['docs/DESIGN.md', 'worker/index.ts', 'src/ui/a.test.tsx']) expect(settings.files.test(path) && !settings.skip.test(path), path).toBe(false);
  const rules = (path: string, text: string) => checkText(path, text, settings).map((h: { rule: string }) => h.rule);
  expect(rules('src/ui/styles.css', ':root { --accent: #e6007a; }')).toEqual([]);
  expect(rules('src/ui/styles.css', '.a { color: #e6007a; background: linear-gradient(var(--a), var(--b)); }')).toEqual(['colour', 'gradient']);
  expect(rules('src/copy/en.ts', readFileSync(`${REPO}/src/copy/en.ts`, 'utf8'))).toEqual([]);
});

test('the guard reports a check that cannot run', () => {
  const run = (env: Record<string, string>) => spawnSync('bash', ['scripts/guards/ux-check.sh'], { cwd: REPO, encoding: 'utf8', env: { ...process.env, ...env } });
  const r = run({ UX_BASE: 'no-such-branch' });
  expect(r.status).toBe(1);
  expect(r.stdout).toContain('FAIL ux-check:');
  expect(run({ UX_BASE: 'HEAD' }).status).toBe(0);
});
