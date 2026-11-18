// The tracked-paths guard refuses any tracked path named node_modules and any
// tracked symlink that points outside the repository. A worktree once
// committed `node_modules -> /tmp/m13/node_modules`, because the ignore line
// `node_modules/` matches directories only. Proved FAILING on broken indexes
// before the real tree is trusted.

import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const made: string[] = [];
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@localhost', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@localhost' };
function git(root: string, ...args: string[]): void {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', env: GIT_ENV });
  expect(r.status, `git ${args.join(' ')}: ${r.stdout}${r.stderr}`).toBe(0);
}

/** A temp git repo whose index holds `files` (path -> content) and `links` (path -> target), via `git add -f`. */
function repo(files: Record<string, string>, links: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'polkapool-tracked-'));
  made.push(root);
  git(root, 'init', '-q');
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  for (const [rel, target] of Object.entries(links)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    symlinkSync(target, join(root, rel));
  }
  git(root, 'add', '-f', '-A');
  return root;
}

function run(root?: string): { code: number; out: string } {
  const r = spawnSync('bash', [join(REPO, 'scripts/guards/tracked-paths.sh')], {
    encoding: 'utf8',
    env: { ...process.env, ...(root ? { GUARD_ROOT: root } : {}) },
  });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
}

describe('tracked-paths guard', () => {
  test('passes a clean index and a symlink that stays inside the repo', () => {
    const r = run(repo({ 'src/a.ts': 'x', 'docs/b.md': 'y' }, { 'docs/link': '../src/a.ts', 'src/same': 'a.ts' }));
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/OK   tracked-paths/);
  });

  test('fails a tracked node_modules symlink and names the path and its target', () => {
    const r = run(repo({ 'src/a.ts': 'x' }, { node_modules: '/tmp/m13/node_modules' }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL tracked-paths: node_modules is a tracked path named node_modules/);
    expect(r.out).toMatch(/FAIL tracked-paths: node_modules is a tracked symlink to \/tmp\/m13\/node_modules, outside the repository/);
  });

  test('fails tracked files under node_modules at the root and nested, and a tracked file called node_modules', () => {
    const r = run(repo({ 'node_modules/x/y.js': '1', 'packages/p/node_modules/z.js': '2', 'sub/node_modules': 'plain file' }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL tracked-paths: node_modules\/x\/y\.js is a tracked path named node_modules/);
    expect(r.out).toMatch(/FAIL tracked-paths: packages\/p\/node_modules\/z\.js is a tracked path named node_modules/);
    expect(r.out).toMatch(/FAIL tracked-paths: sub\/node_modules is a tracked path named node_modules/);
  });

  test('does not flag a path that merely contains the word', () => {
    const r = run(repo({ 'docs/node_modules_notes.md': 'x', 'src/my_node_modules/a.ts': 'y' }));
    expect(r.code).toBe(0);
  });

  test('fails a tracked symlink that climbs out by dot-dot or is absolute, and passes one that climbs and returns', () => {
    const bad = run(repo({ 'a/b.txt': 'x' }, { 'a/up': '../../etc/passwd', 'abs': '/etc/hosts', 'deep/l': '../../x' }));
    expect(bad.code).toBe(1);
    expect(bad.out).toMatch(/FAIL tracked-paths: a\/up is a tracked symlink to \.\.\/\.\.\/etc\/passwd, outside the repository/);
    expect(bad.out).toMatch(/FAIL tracked-paths: abs is a tracked symlink to \/etc\/hosts, outside the repository/);
    expect(bad.out).toMatch(/FAIL tracked-paths: deep\/l is a tracked symlink to \.\.\/\.\.\/x, outside the repository/);
    const ok = run(repo({ 'a/b.txt': 'x' }, { 'a/back': '../a/b.txt', 'a/dot': './b.txt' }));
    expect(ok.code).toBe(0);
  });

  test('fails, never passes, when the root is not a git tree (it would have looked at nothing)', () => {
    const root = mkdtempSync(join(tmpdir(), 'polkapool-nogit-'));
    made.push(root);
    const r = run(root);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL tracked-paths: .* is not a git work tree/);
  });

  test('.gitignore ignores node_modules as a directory and as a symlink', () => {
    const root = mkdtempSync(join(tmpdir(), 'polkapool-ign-'));
    made.push(root);
    git(root, 'init', '-q');
    writeFileSync(join(root, '.gitignore'), readFileSync(join(REPO, '.gitignore')));
    symlinkSync('/tmp/does-not-matter', join(root, 'node_modules'));
    mkdirSync(join(root, 'pkg/node_modules'), { recursive: true });
    writeFileSync(join(root, 'pkg/node_modules/f.js'), '1');
    git(root, 'add', '-A');
    const staged = spawnSync('git', ['-C', root, 'ls-files'], { encoding: 'utf8' }).stdout;
    expect(staged).not.toMatch(/node_modules/);
  });

  test('is part of npm run guards', () => {
    expect(spawnSync('bash', [join(REPO, 'scripts/guards/run-all.sh'), '--list'], { encoding: 'utf8' }).stdout.split('\n')).toContain('tracked-paths');
  });

  test('the real tree tracks no node_modules path and no symlink out of the repository', () => {
    const r = run();
    expect(r.out).toMatch(/OK   tracked-paths/);
    expect(r.code).toBe(0);
  });
});
