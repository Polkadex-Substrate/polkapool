// .github/workflows/deploy-testnet.yml (CEO decision 2026-12-06): testnet is
// deployed from GitHub Actions by a manual button on main; nothing is
// uploaded until the CEO approves the run in the GitHub Environment
// "testnet"; mainnet and the status file stay manual. The verify job (no
// secret) builds and checks the release and hands it over as an artifact
// with its filesDigest; the deploy job (the token) installs wrangler alone,
// builds nothing and runs no test (review 2026-12-06 H1, DECISIONS 271). The
// workflow is parsed (test/helpers/workflowYaml.ts) and its structure
// asserted; the steps that carry logic (the main-only guards, the hand-over
// of the release, writing and removing the token file) are run with bash as
// the runner runs them. The deploy step itself is run against the real
// deploy script in test/guards/deployTokens.test.ts.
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
const firstLine = (s: Step) => (s.run ?? '').trim().split('\n')[0]!;
const WORKFLOWS = join(REPO, '.github/workflows');

describe('the workflow reader is strict: what it cannot read fails instead of being misread', () => {
  test('it reads the existing CI workflow the way a YAML parser does (spot checks)', () => {
    const ci = readWorkflow(join(REPO, '.github/workflows/ci.yml'));
    expect(ci.on).toEqual({ push: { branches: ['main'] }, pull_request: null });
    expect(ci.concurrency).toEqual({ group: 'ci-${{ github.ref }}', 'cancel-in-progress': true });
    // fetch-depth 0: the status-min-seq guard compares with the release tags and the merge base (DECISIONS 264).
    expect(ci.jobs.check!.steps[0]).toEqual({ name: 'Checkout', uses: 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1', with: { 'persist-credentials': false, 'fetch-depth': 0 } });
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
    expect(w.jobs.verify!.outputs).toEqual({ files_digest: '${{ steps.release.outputs.files_digest }}' });
    expect(w.jobs.deploy!.outputs).toBeUndefined();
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
    expect(uses.length).toBeGreaterThanOrEqual(7);
    for (const s of uses) expect(s.uses, s.name).toMatch(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+@[0-9a-f]{40}$/);
    for (const s of uses.filter((u) => u.uses!.startsWith('actions/checkout@'))) expect(s.with?.['persist-credentials'], s.name).toBe(false);
  });
  test('Node is the version CI uses (the package.json engines range); verify installs the project from the lockfile without install scripts', () => {
    const ci = readWorkflow(join(REPO, '.github/workflows/ci.yml'));
    const ciNode = ci.jobs.check!.steps.find((s) => s.uses?.startsWith('actions/setup-node@'))!;
    for (const name of ['verify', 'deploy']) {
      const j = job(name);
      const node = j.steps.find((s) => s.uses?.startsWith('actions/setup-node@'));
      expect(node?.uses, name).toBe(ciNode.uses);
      expect(node?.with?.['node-version'], name).toBe(ciNode.with!['node-version']);
    }
    stepRunning(job('verify'), 'npm ci --ignore-scripts');
  });
  test('the deploy job (the token) installs no package of the project, builds nothing, runs no test or guard and restores no cache: its run steps are exactly these (review 2026-12-06 H1, L1)', () => {
    const j = job('deploy');
    expect(j.steps.filter((s) => s.run !== undefined).map(firstLine)).toEqual([
      'if [ "${GITHUB_REF:-}" != "refs/heads/main" ]; then',
      'bash scripts/release/install-deploy-tools.sh',
      'umask 077',
      'bash scripts/release/deploy-cloudflare.sh testnet --upload-only "$RUNNER_TEMP/polkapool-release"',
      'rm -f "$RUNNER_TEMP/polkapool-deploy-testnet-token"',
    ]);
    expect(j.steps.filter((s) => s.uses !== undefined).map((s) => s.uses!.replace(/@.*/, ''))).toEqual(['actions/checkout', 'actions/setup-node', 'actions/download-artifact', 'actions/upload-artifact']);
    expect(j.steps.find((s) => s.uses?.startsWith('actions/setup-node@'))!.with).toEqual({ 'node-version': '>=22.12.0 <23' });
    expect(JSON.stringify(j)).not.toMatch(/actions\/cache|cache:/);
  });
  test('nothing in the workflow touches mainnet, the status file, signing or tags', () => {
    for (const j of Object.values(wf().jobs)) for (const r of runs(j)) expect(r).not.toMatch(/mainnet|status-publish|status-sign|status-keygen|tag-release|git tag|git push|wrangler/);
  });
});

const WF_OK = { GITHUB_REPOSITORY: 'org/polkapool', GITHUB_WORKFLOW_REF: 'org/polkapool/.github/workflows/deploy-testnet.yml@refs/heads/main', GITHUB_WORKFLOW_SHA: 'c'.repeat(40), GITHUB_SHA: 'c'.repeat(40) };
describe('deploy-testnet.yml: main only', () => {
  test.each(['verify', 'deploy'])('the first step of %s fails the job unless the run was started from refs/heads/main', (name) => {
    const s = job(name).steps[0]!;
    expect(s.uses).toBeUndefined();
    const ok = runStep(s, { cwd: TMP, env: childEnv({ GITHUB_REF: 'refs/heads/main', ...WF_OK }) });
    expect(ok.code, ok.out).toBe(0);
    for (const ref of ['refs/heads/feature', 'refs/heads/main-old', 'refs/tags/v1.0.0-testnet', 'refs/pull/1/merge', '']) {
      const r = runStep(s, { cwd: TMP, env: childEnv({ GITHUB_REF: ref, ...WF_OK }) });
      expect(r.code, ref).toBe(1);
      expect(r.out).toContain('deploy-testnet runs only from main');
    }
  });
  test.each<[string, Record<string, string | undefined>]>([
    ['the workflow file of another branch', { GITHUB_WORKFLOW_REF: 'org/polkapool/.github/workflows/deploy-testnet.yml@refs/heads/feature' }],
    ['another workflow file of main', { GITHUB_WORKFLOW_REF: 'org/polkapool/.github/workflows/other.yml@refs/heads/main' }],
    ['the workflow of another repository', { GITHUB_WORKFLOW_REF: 'fork/polkapool/.github/workflows/deploy-testnet.yml@refs/heads/main' }],
    ['the workflow file at another commit', { GITHUB_WORKFLOW_SHA: 'd'.repeat(40) }],
    ['no workflow ref', { GITHUB_WORKFLOW_REF: undefined }],
    ['no repository', { GITHUB_REPOSITORY: undefined, GITHUB_WORKFLOW_REF: '/.github/workflows/deploy-testnet.yml@refs/heads/main' }],
  ])('the deploy job also stops when the run\'s workflow is not deploy-testnet.yml of main at the run\'s commit: %s (review 2026-12-06 M2)', (_what, change) => {
    const s = job('deploy').steps[0]!;
    const r = runStep(s, { cwd: TMP, env: childEnv({ GITHUB_REF: 'refs/heads/main', ...WF_OK, ...change }) });
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('Nothing has run.');
  });
});

describe('deploy-testnet.yml: verify job', () => {
  test('checks out, installs, runs npm run check, the testnet release build twice (repro-check), stages the checked release, and uploads it, in that order', () => {
    const j = job('verify');
    const stage = stepRunning(j, 'bash scripts/release/release-artifact.sh stage testnet "$RUNNER_TEMP/polkapool-release"');
    const up = j.steps.findIndex((s) => s.uses?.startsWith('actions/upload-artifact@'));
    const k = [j.steps.findIndex((s) => s.uses?.startsWith('actions/checkout@')), stepRunning(j, 'npm ci --ignore-scripts'), stepRunning(j, 'npm run check'), stepRunning(j, 'bash scripts/release/repro-check.sh'), stage, up];
    expect(k.every((x) => x >= 0)).toBe(true);
    expect([...k].sort((a, b) => a - b)).toEqual(k);
    expect(j.steps[k[3]!]!.env).toEqual({ NETWORK: 'polkadex-testnet' });
    expect(j.steps[stage]!.id).toBe('release');
    expect(j.steps[up]!.with).toEqual({ name: 'polkapool-testnet-release', path: '${{ runner.temp }}/polkapool-release/', 'if-no-files-found': 'error', 'include-hidden-files': true, 'retention-days': 3 });
  });
  test('the hand-over, run as the runner runs it: the stage step\'s files_digest becomes the job output, the deploy job downloads the same folder the stage step wrote, and the deploy step uploads that folder with that digest as EXPECT_DIGEST', () => {
    const rt = runnerTemp();
    const repo = join(rt, 'repo');
    const calls = join(rt, 'calls');
    mkdirSync(join(repo, 'scripts/release'), { recursive: true });
    // Stand-ins that record their arguments (and EXPECT_DIGEST); the stage one writes the job output as release-artifact.sh does.
    writeFileSync(join(repo, 'scripts/release/release-artifact.sh'), `echo "stage $*" >> "${calls}"; echo "files_digest=${'e'.repeat(64)}" >> "$GITHUB_OUTPUT"\n`);
    writeFileSync(join(repo, 'scripts/release/deploy-cloudflare.sh'), `echo "deploy $* EXPECT_DIGEST=$EXPECT_DIGEST" >> "${calls}"\n`);
    const v = job('verify'), d = job('deploy');
    const out = join(rt, 'github-output');
    writeFileSync(out, '');
    const st = runStep(v.steps.find((s) => s.id === 'release')!, { cwd: repo, env: childEnv({ RUNNER_TEMP: rt, GITHUB_OUTPUT: out }) });
    expect(st.code, st.out).toBe(0);
    const stepOutputs = Object.fromEntries(readFileSync(out, 'utf8').trim().split('\n').map((l) => [`steps.release.outputs.${l.slice(0, l.indexOf('='))}`, l.slice(l.indexOf('=') + 1)]));
    const digest = resolve(String(v.outputs!.files_digest), stepOutputs);
    expect(digest).toBe('e'.repeat(64));
    const uploaded = resolve(String(v.steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'))!.with!.path), { 'runner.temp': rt });
    const dl = d.steps.find((s) => s.uses?.startsWith('actions/download-artifact@'))!;
    expect(dl.with!.name).toBe(v.steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'))!.with!.name);
    const downloaded = resolve(String(dl.with!.path), { 'runner.temp': rt });
    const dep = d.steps.find((s) => firstLine(s).startsWith('bash scripts/release/deploy-cloudflare.sh'))!;
    const known = { 'needs.verify.outputs.files_digest': digest, 'runner.temp': rt, 'vars.CLOUDFLARE_ACCOUNT_ID': 'acc', 'github.sha': 'c'.repeat(40) };
    expect(runStep(dep, { cwd: repo, env: childEnv({ RUNNER_TEMP: rt }), known }).code).toBe(0);
    expect(readFileSync(calls, 'utf8').trim().split('\n')).toEqual([
      `stage stage testnet ${rt}/polkapool-release`,
      `deploy testnet --upload-only ${rt}/polkapool-release EXPECT_DIGEST=${'e'.repeat(64)}`,
    ]);
    expect(uploaded).toBe(`${rt}/polkapool-release/`);
    expect(downloaded).toBe(`${rt}/polkapool-release`);
  });
});

describe('deploy-testnet.yml: deploy job', () => {
  test('order: download the release, install wrangler alone, write the token file, deploy-cloudflare.sh testnet --upload-only right after it (it checks the live site), then cleanup and logs that run even on failure', () => {
    const j = job('deploy');
    const download = j.steps.findIndex((s) => s.uses?.startsWith('actions/download-artifact@'));
    const install = stepRunning(j, 'bash scripts/release/install-deploy-tools.sh');
    const tok = tokenStep(j);
    const dep = stepRunning(j, 'bash scripts/release/deploy-cloudflare.sh testnet --upload-only "$RUNNER_TEMP/polkapool-release"');
    expect(download).toBeGreaterThanOrEqual(0);
    expect(download).toBeLessThan(install);
    expect(install).toBeLessThan(tok);
    expect(dep).toBe(tok + 1);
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
    const dep = j.steps[stepRunning(j, 'bash scripts/release/deploy-cloudflare.sh testnet --upload-only "$RUNNER_TEMP/polkapool-release"')]!;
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
  test('the deploy step sets the GitHub marker, the token file, the account id from the environment variable, the commit and the verify job\'s filesDigest; no secret', () => {
    const dep = job('deploy').steps.find((s) => (s.run ?? '').trim() === 'bash scripts/release/deploy-cloudflare.sh testnet --upload-only "$RUNNER_TEMP/polkapool-release"')! as Step;
    expect(dep.env).toEqual({
      CLOUDFLARE_ACCOUNT_ID: '${{ vars.CLOUDFLARE_ACCOUNT_ID }}',
      DEPLOY_FROM_GITHUB: 'testnet',
      DEPLOY_TOKEN_FILE: '${{ runner.temp }}/polkapool-deploy-testnet-token',
      EXPECT_SHA: '${{ github.sha }}',
      EXPECT_DIGEST: '${{ needs.verify.outputs.files_digest }}',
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


describe('no other workflow can reach the testnet Environment or its secret (review 2026-12-06 L3)', () => {
  const files = readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f)).sort();
  test('every workflow file is read by the strict reader, and deploy-testnet.yml is one of them', () => {
    expect(files).toContain('deploy-testnet.yml');
    expect(files.length).toBeGreaterThanOrEqual(2);
    for (const f of files) expect(() => readWorkflow(join(WORKFLOWS, f)), f).not.toThrow();
  });
  test('only deploy-testnet.yml names an environment, a secret, an Environment variable or the testnet deploy token', () => {
    // deploy-preview.yml is the one exception (DECISIONS 308); the next test holds it to its own.
    for (const f of files.filter((x) => x !== 'deploy-testnet.yml' && x !== 'deploy-preview.yml')) {
      const w = readWorkflow(join(WORKFLOWS, f));
      for (const [name, j] of Object.entries(w.jobs)) expect(j.environment, `${f} job ${name}`).toBeUndefined();
      const text = readFileSync(join(WORKFLOWS, f), 'utf8');
      expect(text, f).not.toMatch(/secrets\.|vars\.|environment:|CLOUDFLARE_API_TOKEN|DEPLOY_TOKEN_FILE|DEPLOY_FROM_GITHUB/);
    }
  });
  test('deploy-preview.yml reaches only its own Environment and token (DECISIONS 308)', () => {
    expect(files).toContain('deploy-preview.yml');
    const w = readWorkflow(join(WORKFLOWS, 'deploy-preview.yml'));
    expect(Object.values(w.jobs).map((j) => j.environment).filter((e) => e !== undefined)).toEqual(['mainnet-preview']);
    const text = readFileSync(join(WORKFLOWS, 'deploy-preview.yml'), 'utf8');
    expect([...new Set(text.match(/secrets\.\w+/g))]).toEqual(['secrets.CLOUDFLARE_API_TOKEN_PREVIEW']);
    expect([...new Set(text.match(/vars\.\w+/g))]).toEqual(['vars.CLOUDFLARE_ACCOUNT_ID']);
  });
  test('no workflow starts from pull_request_target, workflow_run or workflow_call (each would run on main with main\'s permissions)', () => {
    for (const f of files) expect(Object.keys(readWorkflow(join(WORKFLOWS, f)).on), f).not.toEqual(expect.arrayContaining([expect.stringMatching(/^(pull_request_target|workflow_run|workflow_call)$/)]));
  });
});

describe('.github/CODEOWNERS: changes to the workflows and the release scripts need the release owner (review 2026-12-06 M2)', () => {
  const rules = () => {
    const f = join(REPO, '.github/CODEOWNERS');
    expect(existsSync(f), '.github/CODEOWNERS exists').toBe(true);
    return readFileSync(f, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('#')).map((l) => l.split(/\s+/));
  };
  // GitHub applies the LAST rule whose pattern matches; these are the only patterns used here.
  const ownerOf = (path: string) => {
    let owners: string[] | undefined;
    for (const [pattern, ...o] of rules()) {
      const p = pattern!;
      const hit = p.endsWith('/') ? `/${path}`.startsWith(p) : `/${path}` === p;
      if (hit) owners = o;
    }
    return owners;
  };
  test.each(['.github/workflows/deploy-testnet.yml', '.github/workflows/ci.yml', 'scripts/ci/docs-only.sh', 'scripts/ci/docs-check.sh', 'scripts/release/deploy-cloudflare.sh', 'scripts/release/lib/wrangler.sh', 'scripts/release/deploy-tools/package-lock.json', '.github/CODEOWNERS', 'wrangler.jsonc', 'scripts/guards/no-secrets.sh', 'worker/index.ts', 'package.json', 'package-lock.json'])('%s is owned by one team (not a personal handle)', (path) => {
    const o = ownerOf(path);
    expect(o, path).toHaveLength(1);
    expect(o![0]).toMatch(/^@[A-Za-z0-9-]+\/[A-Za-z0-9-]+$/);
    expect(o).toEqual(ownerOf('.github/workflows/deploy-testnet.yml'));
  });
  test('every rule is a path from the root with one owner, so no later rule can quietly drop one', () => {
    const all = rules();
    expect(all.length).toBeGreaterThanOrEqual(3);
    for (const r of all) { expect(r).toHaveLength(2); expect(r[0]).toMatch(/^\//); }
  });
  test('the release doc names a code-owner team with a second maintainer, and the pin command has no ^{}', () => {
    const t = readFileSync(join(REPO, 'docs/RELEASE.md'), 'utf8');
    expect(t).toMatch(/second maintainer/);
    expect(t).toMatch(/CEO decides who the second maintainer is/);
    expect(t).not.toContain('^{}');
    expect(t).toContain("refs/tags/v6.0.0'");
  });
});
