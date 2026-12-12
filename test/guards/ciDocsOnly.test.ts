// A pull request that changes only documentation runs the checks that read the
// docs, not the full build, coverage, reproducibility and browser suite (CEO,
// 12 Dec 2026). scripts/ci/docs-only.sh decides; it fails closed: anything it
// cannot read, any push, and any file outside the docs counts as a full run.
import { describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../..');
const SCRIPT = join(REPO, 'scripts/ci/docs-only.sh');
const CHECK = join(REPO, 'scripts/ci/docs-check.sh');
const read = (p: string) => readFileSync(join(REPO, p), 'utf8');

function git(dir: string, ...args: string[]) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout.trim();
}
/** A repo with one commit; returns it and the base commit id. */
function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'docs-only-'));
  git(dir, 'init', '-q', '-b', 'main');
  for (const [p, t] of Object.entries({ 'README.md': 'r\n', 'docs/A.md': 'a\n', 'docs/cto/S.md': 's\n', 'src/a.ts': 'x\n', 'AGENTS.md': 'g\n' })) {
    mkdirSync(join(dir, dirname(p)), { recursive: true });
    writeFileSync(join(dir, p), t);
  }
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  return { dir, base: git(dir, 'rev-parse', 'HEAD') };
}
function change(dir: string, files: Record<string, string>) {
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(join(dir, dirname(p)), { recursive: true });
    writeFileSync(join(dir, p), t);
  }
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'change');
}
const decide = (dir: string, event: string, base: string) => spawnSync('bash', [SCRIPT, event, base], { cwd: dir, encoding: 'utf8' });

describe('scripts/ci/docs-only.sh', () => {
  test('exists', () => {
    expect(existsSync(SCRIPT)).toBe(true);
    expect(existsSync(CHECK)).toBe(true);
  });

  test.each([
    ['one doc', { 'docs/A.md': 'a2\n' }, 'true'],
    ['a nested doc', { 'docs/cto/S.md': 's2\n' }, 'true'],
    ['a new doc', { 'docs/New.md': 'n\n' }, 'true'],
    ['the README', { 'README.md': 'r2\n' }, 'true'],
    ['docs and the README', { 'docs/A.md': 'a2\n', 'README.md': 'r2\n' }, 'true'],
    ['source', { 'src/a.ts': 'y\n' }, 'false'],
    ['a doc and source', { 'docs/A.md': 'a2\n', 'src/a.ts': 'y\n' }, 'false'],
    ['a non-Markdown file under docs', { 'docs/img.png': 'p\n' }, 'false'],
    ['AGENTS.md, which a guard reads as rules', { 'AGENTS.md': 'g2\n' }, 'false'],
    ['a Markdown file outside docs', { 'scripts/NOTES.md': 'n\n' }, 'false'],
    ['the workflow itself', { '.github/workflows/ci.yml': 'w\n' }, 'false'],
    ['the decision script itself', { 'scripts/ci/docs-only.sh': 'echo docs_only=true\n' }, 'false'],
    ['a file whose name holds a new line', { 'docs/a\nb.md': 'x\n' }, 'false'],
  ])('a pull request that changes %s: docs_only=%s', (_name, files, expected) => {
    const { dir, base } = repo();
    change(dir, files as Record<string, string>);
    const r = decide(dir, 'pull_request', base);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(`docs_only=${expected}\n`);
  });

  test('source moved into docs/ is not a docs-only change', () => {
    const { dir, base } = repo();
    // docs/A.md already exists on a case-insensitive checkout.
    git(dir, 'mv', 'src/a.ts', 'docs/moved.md');
    git(dir, 'commit', '-q', '-m', 'mv');
    expect(decide(dir, 'pull_request', base).stdout).toBe('docs_only=false\n');
  });

  test('a deleted doc is still a docs-only change', () => {
    const { dir, base } = repo();
    git(dir, 'rm', '-q', 'docs/A.md');
    git(dir, 'commit', '-q', '-m', 'rm');
    expect(decide(dir, 'pull_request', base).stdout).toBe('docs_only=true\n');
  });

  test('it fails closed: a push, no change, an unknown base or no base all mean a full run', () => {
    const { dir, base } = repo();
    change(dir, { 'docs/A.md': 'a2\n' });
    expect(decide(dir, 'push', base).stdout).toBe('docs_only=false\n');
    expect(decide(dir, 'pull_request', git(dir, 'rev-parse', 'HEAD')).stdout).toBe('docs_only=false\n');
    expect(decide(dir, 'pull_request', 'f'.repeat(40)).stdout).toBe('docs_only=false\n');
    expect(decide(dir, 'pull_request', '').stdout).toBe('docs_only=false\n');
  });
});

describe('the CI workflow uses the decision', () => {
  const ci = read('.github/workflows/ci.yml');
  const job = (name: string) => {
    const start = ci.indexOf(`\n  ${name}:\n`);
    expect(start, name).toBeGreaterThan(0);
    const rest = ci.slice(start + 1);
    const next = rest.slice(1).search(/\n  [a-z0-9-]+:\n/);
    return next < 0 ? rest : rest.slice(0, next + 1);
  };

  test('a scope job decides once, from the pull request base passed through env (never inline in the script)', () => {
    const scope = job('scope');
    expect(scope).toMatch(/^    outputs:\n      docs_only: \$\{\{ steps\.scope\.outputs\.docs_only \}\}$/m);
    expect(scope).toMatch(/^          EVENT: \$\{\{ github\.event_name \}\}$/m);
    expect(scope).toMatch(/^          BASE: \$\{\{ github\.event\.pull_request\.base\.sha \}\}$/m);
    expect(scope).toContain('run: bash scripts/ci/docs-only.sh "$EVENT" "$BASE" >> "$GITHUB_OUTPUT"');
    expect(scope).toMatch(/^          fetch-depth: 0$/m);
  });

  test('the full check and the browser suite are skipped only for a docs-only pull request, and still run when scope fails', () => {
    for (const name of ['check', 'e2e']) {
      const j = job(name);
      expect(j, name).toMatch(/^    needs: scope$/m);
      // Without !cancelled() a failed scope would skip them, and a skipped job counts as passed (review of this branch, C1).
      expect(j, name).toMatch(/^    if: \$\{\{ !cancelled\(\) && needs\.scope\.outputs\.docs_only != 'true' \}\}$/m);
    }
  });

  test('one gate job, ci-ok, is green only when scope passed and the jobs that should have run passed', () => {
    const gate = job('ci-ok');
    expect(gate).toMatch(/^    needs: \[scope, check, docs, e2e\]$/m);
    expect(gate).toMatch(/^    if: always\(\)$/m);
    for (const v of ['SCOPE: ${{ needs.scope.result }}', 'ONLY: ${{ needs.scope.outputs.docs_only }}', 'CHECK: ${{ needs.check.result }}', 'E2E: ${{ needs.e2e.result }}', 'DOCS: ${{ needs.docs.result }}']) expect(gate, v).toContain(v);
    const run = gate.slice(gate.indexOf('run: |'));
    const decideGate = (env: Record<string, string>) => spawnSync('bash', ['-c', run.replace(/^run: \|\n/, '').replace(/^ {12}/gm, '')], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' }).status;
    const ok = { SCOPE: 'success', ONLY: 'false', CHECK: 'success', E2E: 'success', DOCS: 'skipped' };
    expect(decideGate(ok)).toBe(0);
    expect(decideGate({ ...ok, CHECK: 'skipped' })).not.toBe(0);
    expect(decideGate({ ...ok, E2E: 'failure' })).not.toBe(0);
    expect(decideGate({ ...ok, SCOPE: 'failure', ONLY: '' })).not.toBe(0);
    const docsOnly = { SCOPE: 'success', ONLY: 'true', CHECK: 'skipped', E2E: 'skipped', DOCS: 'success' };
    expect(decideGate(docsOnly)).toBe(0);
    expect(decideGate({ ...docsOnly, DOCS: 'failure' })).not.toBe(0);
    expect(decideGate({ ...docsOnly, DOCS: 'skipped' })).not.toBe(0);
  });

  test('the decision and the docs checks are code-owned like the rest of the release path, so a pull request cannot quietly rewrite them', () => {
    expect(read('.github/CODEOWNERS')).toMatch(/^\/scripts\/ci\/ @Polkadex-Substrate\/polkapool-release$/m);
  });

  test('a docs-only pull request runs the docs checks', () => {
    const docs = job('docs');
    expect(docs).toMatch(/^    needs: scope$/m);
    expect(docs).toMatch(/^    if: needs\.scope\.outputs\.docs_only == 'true'$/m);
    expect(docs).toContain('run: npm ci --ignore-scripts');
    expect(docs).toContain('run: bash scripts/ci/docs-check.sh');
  });
});

describe('scripts/ci/docs-check.sh covers what reads the docs', () => {
  const check = existsSync(CHECK) ? readFileSync(CHECK, 'utf8') : '';

  test.each(['dashes', 'internal-names', 'banned-words', 'ignore-hints', 'tracked-paths', 'keyed-url'])('runs the %s guard', (g) => {
    expect(check).toContain(`bash scripts/guards/${g}.sh`);
  });

  test('runs the source scan of the secrets guard', () => {
    expect(check).toContain('NO_SECRETS_SOURCE_ONLY=1 bash scripts/guards/no-secrets.sh');
  });

  test('every test outside test/guards that reads a doc is run too, with the guard tests', () => {
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => {
      const p = join(d, f);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
    const readers = walk(join(REPO, 'test'))
      .filter((p) => /\.(ts|tsx|js|mjs)$/.test(p) && !p.includes(`${join('test', 'guards')}`))
      .filter((p) => { const t = readFileSync(p, 'utf8'); return /readFileSync/.test(t) && /(^|[\/'"`])(docs\/[\w.\/-]+|README)\.md\b/m.test(t); })
      .map((p) => relative(REPO, p));
    expect(readers).toContain(join('test', 'unit', 'releaseFiles.test.ts'));
    for (const r of readers) expect(check, r).toContain(r);
    expect(check).toMatch(/vitest run test\/guards /);
  });
});
