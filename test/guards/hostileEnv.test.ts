// A release run, or a shell with direnv, must not change what the release
// script tests see: the deploy and publish test files are run in a hostile
// outer environment and must pass (the CEO's Mac failed 42 tests with
// TOKEN_FROM_KEYCHAIN=1 and CLOUDFLARE_ACCOUNT_ID exported).
import { expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { childEnv, removeChildHome } from './childEnv.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('childEnv is built from nothing: no variable of the outer environment reaches a test child', () => {
  const saved = { ...process.env };
  try {
    delete process.env.NODE_PATH; delete process.env.ESBUILD_BINARY_PATH;
    Object.assign(process.env, { TOKEN_FROM_KEYCHAIN: '1', CLOUDFLARE_ACCOUNT_ID: 'x', WRANGLER_LOG: 'debug', CF_ACCOUNT_ID: 'y', SOME_OTHER: 'z' });
    const e = childEnv({ ONLY: 'this', GONE: undefined });
    expect(Object.keys(e).sort()).toEqual(['HOME', 'LC_ALL', 'ONLY', 'PATH', 'TMPDIR']);
    expect(e.HOME).not.toBe(saved.HOME);
    expect(childEnv().HOME).toBe(e.HOME);
    process.env.NODE_PATH = '/n'; process.env.ESBUILD_BINARY_PATH = '/e';
    expect(childEnv()).toMatchObject({ NODE_PATH: '/n', ESBUILD_BINARY_PATH: '/e' });
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
  const bare = process.env.PATH;
  delete process.env.PATH;
  try { expect(childEnv().PATH).toBe(''); } finally { process.env.PATH = bare; }
});

test('childEnv\'s temp HOME is removed by removeChildHome (registered as afterAll in every test file), and a later call makes a new one', () => {
  const first = childEnv().HOME!;
  expect(first).toContain('polkapool-childhome-');
  expect(existsSync(first)).toBe(true);
  removeChildHome();
  expect(existsSync(first)).toBe(false);
  const second = childEnv().HOME!;
  expect(second).not.toBe(first);
  removeChildHome();
  expect(existsSync(second)).toBe(false);
  removeChildHome();
});

test('the deploy and publish tests (whole files) pass with TOKEN_FROM_KEYCHAIN=1, CLOUDFLARE_ACCOUNT_ID, WRANGLER_LOG, a HOME holding .wrangler and the GitHub deploy variables', () => {
  const fake = mkdtempSync(join(tmpdir(), 'polkapool-hostile-'));
  try {
    mkdirSync(join(fake, '.wrangler', 'config'), { recursive: true });
    writeFileSync(join(fake, '.wrangler', 'config', 'default.toml'), 'oauth_token = "hostile"\n');
    const r = spawnSync(process.execPath, [
      join(REPO, 'node_modules/vitest/vitest.mjs'), 'run', '--coverage.enabled=false',
      // The two files whole, not a filtered subset: any env-sensitive test added to them is exercised in the hostile environment too.
      'test/guards/deployTokens.test.ts', 'test/guards/statusPublish.test.ts',
    ], {
      cwd: REPO, encoding: 'utf8', timeout: 240_000,
      // A deploy from GitHub Actions starts npm test with these set too (.github/workflows/deploy-testnet.yml).
      env: { ...process.env, HOME: fake, TOKEN_FROM_KEYCHAIN: '1', CLOUDFLARE_ACCOUNT_ID: 'x', CF_ACCOUNT_ID: 'x', WRANGLER_LOG: 'debug', WRANGLER_HOME: join(fake, '.wrangler'), NO_COLOR: '1',
        GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/main', RUNNER_TEMP: fake, DEPLOY_FROM_GITHUB: 'testnet', DEPLOY_TOKEN_FILE: join(fake, 'token'), GITHUB_STEP_SUMMARY: join(fake, 'summary.md') },
    });
    const out = `${r.stdout}${r.stderr}`.replace(/\x1b\[[0-9;]*m/g, '');
    expect(out).toMatch(/Tests\s+\d+ passed/);
    expect(out).not.toMatch(/\d+ failed/);
    expect(r.status).toBe(0);
  } finally {
    rmSync(fake, { recursive: true, force: true });
  }
}, 300_000);
