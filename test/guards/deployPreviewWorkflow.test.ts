// .github/workflows/deploy-preview.yml (CEO decision 2026-12-23, DECISIONS 308): the look-only mainnet preview is
// deployed without an approval, so it may run only what CI passed on main, and only its deploy job holds a token.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { childEnv } from './childEnv.ts';
import { spawnSync } from 'node:child_process';
import { readWorkflow, type Job } from '../helpers/workflowYaml.ts';

const REPO = join(__dirname, '..', '..');
const WF = join(REPO, '.github/workflows/deploy-preview.yml');
const TMP = mkdtempSync(join(tmpdir(), 'polkapool-ghpreview-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));
const wf = () => { expect(existsSync(WF), 'deploy-preview.yml exists').toBe(true); return readWorkflow(WF); };
const job = (name: string): Job => { const j = wf().jobs[name]; expect(j, `job ${name}`).toBeDefined(); return j!; };
const runs = (j: Job) => j.steps.map((s) => (s.run ?? '').trim());

describe('deploy-preview', () => {
  test('starts only on a push to main, one at a time, with read access only', () => {
    expect(wf().on).toEqual({ push: { branches: ['main'] } });
    expect((wf() as unknown as { permissions: unknown }).permissions).toEqual({ contents: 'read' });
    expect(wf().concurrency).toEqual({ group: 'deploy-preview', 'cancel-in-progress': false });
  });
  test('the build job passes the full checks before it builds, and both jobs use this commit', () => {
    const b = runs(job('build'));
    expect(b.indexOf('npm run check')).toBeGreaterThan(-1);
    expect(b.indexOf('npm run build:preview')).toBeGreaterThan(b.indexOf('npm run check'));
    // fetch-depth 0: the status-min-seq guard compares with the release tags (DECISIONS 264).
    expect(job('build').steps.find((s) => s.uses?.startsWith('actions/checkout@'))!.with).toEqual({ 'persist-credentials': false, 'fetch-depth': 0 });
    expect(job('deploy').steps.find((s) => s.uses?.startsWith('actions/checkout@'))!.with).toEqual({ 'persist-credentials': false });
    for (const name of ['build', 'deploy']) expect((job(name) as unknown as { 'continue-on-error'?: boolean })['continue-on-error']).toBeUndefined();
  });
  test('the build job has no secret and no environment; it installs without scripts and builds the preview', () => {
    expect(JSON.stringify(job('build'))).not.toContain('secrets.');
    expect((job('build') as unknown as { environment?: string }).environment).toBeUndefined();
    expect(runs(job('build'))).toEqual(expect.arrayContaining(['npm ci --ignore-scripts', 'npm run build:preview']));
  });
  test('the deploy job uses the mainnet-preview environment, builds nothing, and gives the token to one step', () => {
    const d = job('deploy');
    expect((d as unknown as { environment: string }).environment).toBe('mainnet-preview');
    expect((d as unknown as { needs: string }).needs).toBe('build');
    expect(runs(d).join('\n')).not.toMatch(/npm (ci|run|install)|npx/);
    expect(runs(d)).toContain('bash scripts/release/install-deploy-tools.sh');
    const holders = d.steps.filter((s) => JSON.stringify(s).includes('secrets.'));
    expect(holders).toHaveLength(1);
    expect(holders[0]!.env).toEqual({ CLOUDFLARE_API_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN_PREVIEW }}', CLOUDFLARE_ACCOUNT_ID: '${{ vars.CLOUDFLARE_ACCOUNT_ID }}' });
    expect(holders[0]!.run).toContain('wrangler.js deploy --config wrangler.preview.jsonc');
    expect(JSON.stringify(wf())).not.toMatch(/API_TOKEN_(TESTNET|MAINNET)|--env /);
  });
  const deployStep = () => job('deploy').steps.find((s) => JSON.stringify(s).includes('secrets.'))!.run!;
  const checkStep = () => job('deploy').steps.find((s) => (s.name ?? '').startsWith('The live preview'))!.run!;
  test('without the secret it stops before wrangler and says where to set it', () => {
    const r = spawnSync('bash', ['-eo', 'pipefail', '-c', deployStep()], { cwd: TMP, encoding: 'utf8', env: { ...childEnv(), CLOUDFLARE_API_TOKEN: '', CLOUDFLARE_ACCOUNT_ID: 'x' } });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('CLOUDFLARE_API_TOKEN_PREVIEW');
  });
  test('the live check passes on this commit and fails on another', () => {
    const bin = join(TMP, 'bin'); mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'curl'), '#!/bin/sh\necho "{ \\"commit\\": \\"$LIVE\\", \\"network\\": \\"polkadex\\" }"\n'); chmodSync(join(bin, 'curl'), 0o755);
    writeFileSync(join(bin, 'sleep'), '#!/bin/sh\n'); chmodSync(join(bin, 'sleep'), 0o755);
    const run = (LIVE: string) => spawnSync('bash', ['-eo', 'pipefail', '-c', checkStep()], { encoding: 'utf8', env: { ...childEnv(), PATH: `${bin}:${process.env.PATH}`, LIVE, EXPECT_SHA: 'abcdef0123456789abcdef0123456789abcdef01' } });
    expect(run('abcdef012345').status).toBe(0);
    expect(run('000000000000').status).toBe(1);
  });
  test('CI builds the preview and checks its Worker config on every pull request', () => {
    const steps = readWorkflow(join(REPO, '.github/workflows/ci.yml')).jobs.check!.steps.map((s) => s.run ?? '');
    const k = steps.findIndex((s) => s.includes('npm run build:preview'));
    expect(k).toBeGreaterThan(steps.findIndex((s) => s.includes('repro-check.sh')));
    expect(steps[k]).toContain('wrangler deploy --dry-run --config wrangler.preview.jsonc');
  });
  test('its Worker file needs the release owners\' review', () => {
    expect(readFileSync(join(REPO, '.github/CODEOWNERS'), 'utf8')).toMatch(/^\/wrangler\.preview\.jsonc @Polkadex-Substrate\/polkapool-release$/m);
  });
});
