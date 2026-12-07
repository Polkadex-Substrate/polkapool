// .github/workflows/deploy-testnet.yml (CEO decision 2026-12-06): testnet is
// deployed from GitHub Actions by a manual button on main; nothing is
// uploaded until the CEO approves the run in the GitHub Environment
// "testnet"; mainnet and the status file stay manual. The workflow is parsed
// (test/helpers/workflowYaml.ts) and its structure asserted; the steps that
// carry logic (the main-only guard, writing and removing the token file) are
// run with bash as the runner runs them. The deploy step itself is run
// against the real deploy script in test/guards/deployTokens.test.ts.
import { afterAll, describe, expect, test } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { childEnv } from './childEnv.ts';
import { parseYaml, readWorkflow, resolve, runStep, type Job, type Step, type Yaml } from '../helpers/workflowYaml.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = mkdtempSync(join(tmpdir(), 'polkapool-ghdeploy-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));
const WF = join(REPO, '.github/workflows/deploy-testnet.yml');
const SECRET = 'tok-testnet-from-github-SECRET';
const wf = () => readWorkflow(WF);
const job = (name: string): Job => { const j = wf().jobs[name]; expect(j, `job ${name}`).toBeDefined(); return j!; };
const runs = (j: Job) => j.steps.map((s) => (s.run ?? '').trim());
const stepRunning = (j: Job, cmd: string): number => { const k = runs(j).findIndex((r) => r === cmd); expect(k, `a step that runs exactly: ${cmd}`).toBeGreaterThanOrEqual(0); return k; };
const tokenStep = (j: Job): number => { const k = j.steps.findIndex((s) => Object.values(s.env ?? {}).some((v) => String(v).includes('secrets.'))); expect(k).toBeGreaterThanOrEqual(0); return k; };
let n = 0;
const runnerTemp = () => { const d = join(TMP, `rt${++n}`); mkdirSync(d); return d; };

describe('the workflow reader is strict: what it cannot read fails instead of being misread', () => {
  test('it reads the existing CI workflow the way a YAML parser does (spot checks)', () => {
    const ci = readWorkflow(join(REPO, '.github/workflows/ci.yml'));
    expect(ci.on).toEqual({ push: { branches: ['main'] }, pull_request: null });
    expect(ci.concurrency).toEqual({ group: 'ci-${{ github.ref }}', 'cancel-in-progress': true });
    expect(ci.jobs.check!.steps[0]).toEqual({ name: 'Checkout', uses: 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1', with: { 'persist-credentials': false } });
    expect(ci.jobs.check!.steps.at(-1)!.run).toMatch(/^mkdir -p \.deploy\/site\necho '<!doctype html>' > \.deploy\/site\/index\.html\n[\s\S]*\nrm -rf \.deploy\n$/);
  });
  test('scalars, quotes, flow sequences, block scalars and comments', () => {
    expect(parseYaml("a: 'it''s'  # c\nb: \"x\\\"y\\n\"\nc: [1, 'two, 2', three]\nd: |-\n  l1\n\n  l2\ne: ~\nf: -3\ng: []\n")).toEqual({ a: "it's", b: 'x"y\n', c: [1, 'two, 2', 'three'], d: 'l1\n\nl2', e: null, f: -3, g: [] });
    expect(parseYaml('- a\n-\n  - b\n- k: v\n  l: w\n')).toEqual(['a', ['b'], { k: 'v', l: 'w' }]);
    expect(parseYaml('# only a comment\n')).toBeNull();
  });
  test.each([
    ['a tab', 'a:\n\tb: 1\n', /tab/],
    ['an anchor', 'a: &x 1\n', /unsupported YAML/],
    ['an alias', 'a: *x\n', /unsupported YAML/],
    ['a flow mapping', 'a: {b: 1}\n', /unsupported YAML/],
    ['a folded scalar', 'a: >\n  x\n', /unsupported block scalar/],
    ['a keep-chomping block', 'a: |+\n  x\n', /unsupported block scalar/],
    ['a duplicate key', 'a: 1\na: 2\n', /duplicate key a/],
    ['a plain scalar with ": "', 'run: echo a: b\n', /may not contain/],
    ['a second document', 'a: 1\n---\nb: 2\n', /not a "key: value" line/],
    ['a sequence at the key\'s indent', 'a:\n- 1\n', /sequence item where a mapping key/],
    ['a bad indent', 'a:\n    b: 1\n  c: 2\n', /unexpected indentation/],
    ['text after a quoted scalar', 'a: "x" y\n', /text after a quoted scalar/],
    ['an unterminated quote', "a: 'x\n", /unterminated/],
    ['an unknown escape', 'a: "\\u0041"\n', /unsupported escape/],
    ['a nested flow item', 'a: [[1]]\n', /unsupported flow item/],
    ['an open flow sequence', 'a: [1, 2\n', /must end on its line/],
    ['a missing comma', "a: ['x' 'y']\n", /expected ,/],
    ['an inline nested sequence', '- - a\n', /inside a sequence item/],
    ['an indented start', '  a: 1\n', /start at column 1/],
    ['a dedented block line', 'a: |\n    x\n   y\n', /less indented/],
    ['trailing text', 'a: 1\n b\n', /unexpected indentation|not a "key: value"/],
  ])('%s throws', (_what, src, re) => {
    expect(() => parseYaml(src)).toThrow(re);
  });
  test('expressions resolve only from the given table, and runStep runs a step with bash -eo pipefail', () => {
    expect(resolve('${{ runner.temp }}/f', { 'runner.temp': '/rt' })).toBe('/rt/f');
    expect(() => resolve('${{ secrets.OTHER }}', {})).toThrow(/unknown workflow expression secrets\.OTHER/);
    expect(() => runStep({ name: 'x' }, { cwd: TMP, env: childEnv() })).toThrow(/has no run/);
    expect(runStep({ run: 'false | true\necho "$A"' }, { cwd: TMP, env: childEnv(), known: { v: 'ok' } }).code).toBe(1);
    expect(runStep({ run: 'echo "$A"', env: { A: '${{ v }}' } }, { cwd: TMP, env: childEnv(), known: { v: 'ok' } })).toEqual({ code: 0, out: 'ok\n' });
  });
});

describe('deploy-testnet.yml: when it runs and what it may touch', () => {
  test('it starts only from the manual button: workflow_dispatch and nothing else, with no input that could pick a network', () => {
    const on = wf().on;
    expect(Object.keys(on)).toEqual(['workflow_dispatch']);
    const d = on.workflow_dispatch as Record<string, Yaml> | null;
    expect(d === null || d.inputs === undefined, 'no workflow_dispatch inputs').toBe(true);
  });
  test('the token GitHub gives the workflow can only read the repository, and no job widens it', () => {
    expect(wf().permissions).toEqual({ contents: 'read' });
    for (const [name, j] of Object.entries(wf().jobs)) expect(j.permissions, name).toBeUndefined();
  });
  test('one deploy at a time, and a running deploy is never cancelled by a second one', () => {
    const c = wf().concurrency!;
    expect(typeof c.group === 'string' && c.group.length > 0).toBe(true);
    expect(c.group).not.toContain('${{');
    expect(c['cancel-in-progress']).toBe(false);
  });
  test('two jobs: verify (no environment, no secrets) and deploy (needs verify, environment testnet, where the CEO approves)', () => {
    const w = wf();
    expect(Object.keys(w.jobs)).toEqual(['verify', 'deploy']);
    expect(w.jobs.verify!.environment).toBeUndefined();
    expect([w.jobs.deploy!.needs].flat()).toEqual(['verify']);
    expect(w.jobs.deploy!.environment).toBe('testnet');
    expect(JSON.stringify(w.jobs.verify)).not.toMatch(/secrets\.|vars\.|github\.token|GITHUB_TOKEN/);
    expect(w.env).toBeUndefined();
    for (const j of Object.values(w.jobs)) { expect(j.env).toBeUndefined(); expect(j.if).toBeUndefined(); }
  });
  test('the only secret is the testnet deploy token, given to one step of the deploy job, and no run line expands an expression', () => {
    const w = wf();
    const refs: string[] = [];
    for (const [jn, j] of Object.entries(w.jobs)) for (const s of j.steps) {
      expect(s.run ?? '', `${jn}: ${s.name}`).not.toContain('${{');
      for (const [k, v] of Object.entries(s.env ?? {})) if (String(v).includes('secrets.')) refs.push(`${jn}/${s.name}/${k}=${String(v)}`);
      expect(JSON.stringify(s.with ?? {}), `${jn}: ${s.name}`).not.toContain('secrets.');
    }
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatch(/^deploy\/[^/]+\/[A-Z_]+=\$\{\{ secrets\.CLOUDFLARE_API_TOKEN_TESTNET \}\}$/);
    expect(JSON.stringify(w)).not.toMatch(/secrets\.(?!CLOUDFLARE_API_TOKEN_TESTNET\b)/);
    expect(JSON.stringify(w)).not.toMatch(/github\.token|GITHUB_TOKEN/);
  });
  test('every action is pinned to a full 40-character commit SHA, and checkout keeps no credentials', () => {
    const uses = Object.values(wf().jobs).flatMap((j) => j.steps.filter((s) => s.uses !== undefined));
    expect(uses.length).toBeGreaterThanOrEqual(5);
    for (const s of uses) expect(s.uses, s.name).toMatch(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+@[0-9a-f]{40}$/);
    for (const s of uses.filter((u) => u.uses!.startsWith('actions/checkout@'))) expect(s.with?.['persist-credentials'], s.name).toBe(false);
  });
  test('Node is the version CI uses (the package.json engines range); npm installs from the lockfile without install scripts', () => {
    const ci = readWorkflow(join(REPO, '.github/workflows/ci.yml'));
    const ciNode = ci.jobs.check!.steps.find((s) => s.uses?.startsWith('actions/setup-node@'))!;
    for (const name of ['verify', 'deploy']) {
      const j = job(name);
      const node = j.steps.find((s) => s.uses?.startsWith('actions/setup-node@'));
      expect(node?.uses, name).toBe(ciNode.uses);
      expect(node?.with?.['node-version'], name).toBe(ciNode.with!['node-version']);
      stepRunning(j, 'npm ci --ignore-scripts');
    }
  });
  test('nothing in the workflow touches mainnet, the status file, signing or tags', () => {
    for (const j of Object.values(wf().jobs)) for (const r of runs(j)) expect(r).not.toMatch(/mainnet|status-publish|status-sign|status-keygen|tag-release|git tag|git push|wrangler/);
  });
});

describe('deploy-testnet.yml: main only', () => {
  test.each(['verify', 'deploy'])('the first step of %s fails the job unless the run was started from refs/heads/main', (name) => {
    const s = job(name).steps[0]!;
    expect(s.uses).toBeUndefined();
    const ok = runStep(s, { cwd: TMP, env: childEnv({ GITHUB_REF: 'refs/heads/main' }) });
    expect(ok.code, ok.out).toBe(0);
    for (const ref of ['refs/heads/feature', 'refs/heads/main-old', 'refs/tags/v1.0.0-testnet', 'refs/pull/1/merge', '']) {
      const r = runStep(s, { cwd: TMP, env: childEnv({ GITHUB_REF: ref }) });
      expect(r.code, ref).toBe(1);
      expect(r.out).toContain('deploy-testnet runs only from main');
    }
  });
});

describe('deploy-testnet.yml: verify job', () => {
  test('checks out, installs, runs npm run check and the reproducibility check, in that order', () => {
    const j = job('verify');
    const k = [stepRunning(j, 'npm ci --ignore-scripts'), stepRunning(j, 'npm run check'), stepRunning(j, 'bash scripts/release/repro-check.sh')];
    expect([...k].sort((a, b) => a - b)).toEqual(k);
    expect(j.steps.findIndex((s) => s.uses?.startsWith('actions/checkout@'))).toBeLessThan(k[0]!);
  });
});

describe('deploy-testnet.yml: deploy job', () => {
  test('order: install, write the token file, deploy-cloudflare.sh testnet right after it, verify-live.sh testnet, then cleanup and logs that run even on failure', () => {
    const j = job('deploy');
    const install = stepRunning(j, 'npm ci --ignore-scripts');
    const tok = tokenStep(j);
    const dep = stepRunning(j, 'bash scripts/release/deploy-cloudflare.sh testnet');
    const live = stepRunning(j, 'bash scripts/release/verify-live.sh testnet');
    expect(install).toBeLessThan(tok);
    expect(dep).toBe(tok + 1);
    expect(live).toBeGreaterThan(dep);
    const cleanup = j.steps.findIndex((s, k) => k > dep && /rm -f "\$RUNNER_TEMP\//.test(s.run ?? ''));
    expect(cleanup).toBeGreaterThan(dep);
    expect(j.steps[cleanup]!.if).toBe('always()');
    const logs = j.steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'));
    expect(logs?.if).toBe('always()');
    expect(logs?.with?.path).toBe('.deploy/logs/');
  });
  test('the token step writes the secret, exactly, to a 0600 file in RUNNER_TEMP that the deploy step names, and prints nothing of it', () => {
    const j = job('deploy');
    const rt = runnerTemp();
    const r = runStep(j.steps[tokenStep(j)]!, { cwd: TMP, env: childEnv({ RUNNER_TEMP: rt }), known: { 'secrets.CLOUDFLARE_API_TOKEN_TESTNET': SECRET } });
    expect(r.code, r.out).toBe(0);
    expect(r.out).not.toContain(SECRET);
    const dep = j.steps[stepRunning(j, 'bash scripts/release/deploy-cloudflare.sh testnet')]!;
    const file = resolve(String(dep.env!.DEPLOY_TOKEN_FILE), { 'runner.temp': rt });
    expect(dirname(file)).toBe(rt);
    expect(readFileSync(file, 'utf8')).toBe(SECRET);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });
  test('an empty or missing secret stops the job at the token step and leaves no file', () => {
    const j = job('deploy');
    const rt = runnerTemp();
    const r = runStep(j.steps[tokenStep(j)]!, { cwd: TMP, env: childEnv({ RUNNER_TEMP: rt }), known: { 'secrets.CLOUDFLARE_API_TOKEN_TESTNET': '' } });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('CLOUDFLARE_API_TOKEN_TESTNET');
    expect(readdirSync(rt)).toEqual([]);
  });
  test('the deploy step sets the GitHub marker, the token file, the account id from the environment variable and the commit; no secret', () => {
    const dep = job('deploy').steps.find((s) => (s.run ?? '').trim() === 'bash scripts/release/deploy-cloudflare.sh testnet')! as Step;
    expect(dep.env).toEqual({
      CLOUDFLARE_ACCOUNT_ID: '${{ vars.CLOUDFLARE_ACCOUNT_ID }}',
      DEPLOY_FROM_GITHUB: 'testnet',
      DEPLOY_TOKEN_FILE: '${{ runner.temp }}/polkapool-deploy-testnet-token',
      EXPECT_SHA: '${{ github.sha }}',
    });
  });
  test('the cleanup step removes a token file the deploy did not read', () => {
    const j = job('deploy');
    const rt = runnerTemp();
    const f = join(rt, 'polkapool-deploy-testnet-token');
    writeFileSync(f, SECRET, { mode: 0o600 });
    const s = j.steps.find((x) => /rm -f "\$RUNNER_TEMP\//.test(x.run ?? ''))!;
    expect(runStep(s, { cwd: TMP, env: childEnv({ RUNNER_TEMP: rt }) }).code).toBe(0);
    expect(existsSync(f)).toBe(false);
  });
});

