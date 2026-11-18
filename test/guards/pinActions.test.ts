// scripts/release/pin-actions.sh and the actions-pinned guard (PRD NFR-10).
// The script's only network step is `git ls-remote`; here a stub git on PATH
// answers it from a table, so these tests never touch the network.
import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = mkdtempSync(join(tmpdir(), 'polkapool-pin-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

const SHA_CHECKOUT = 'a'.repeat(40);
const SHA_NODE_PEELED = 'b'.repeat(40);
const SHA_NODE_TAG_OBJECT = 'c'.repeat(40);
const SHA_SUB = 'd'.repeat(40);

/** A stub `git` that answers only `ls-remote <url> <refs...>` from a fixed table. */
function stubGit(): string {
  const dir = join(TMP, 'stub');
  mkdirSync(dir, { recursive: true });
  const body = `#!/bin/sh
echo "git $*" >> "$STUB_LOG"
[ "$1" = "ls-remote" ] || exit 9
url="$2"
case "$url" in
  https://github.com/actions/checkout.git) printf '${SHA_CHECKOUT}\\trefs/tags/v4\\n' ;;
  https://github.com/actions/setup-node.git) printf '${SHA_NODE_TAG_OBJECT}\\trefs/tags/v4\\n${SHA_NODE_PEELED}\\trefs/tags/v4^{}\\n' ;;
  https://github.com/owner/tool.git) printf '${SHA_SUB}\\trefs/tags/v1.2.3\\n' ;;
  *) exit 0 ;;
esac
`;
  writeFileSync(join(dir, 'git'), body);
  chmodSync(join(dir, 'git'), 0o755);
  return dir;
}

function setup(name: string, workflow: string): { wf: string; file: string; log: string } {
  const root = join(TMP, name);
  const wf = join(root, '.github/workflows');
  mkdirSync(wf, { recursive: true });
  writeFileSync(join(wf, 'ci.yml'), workflow);
  return { wf, file: join(wf, 'ci.yml'), log: join(root, 'git.log') };
}
function pin(s: { wf: string; log: string }, args: string[] = []) {
  const r = spawnSync('bash', [join(REPO, 'scripts/release/pin-actions.sh'), ...args], {
    encoding: 'utf8', cwd: REPO, env: { ...process.env, PATH: `${stubGit()}:${process.env.PATH}`, WORKFLOWS_DIR: s.wf, STUB_LOG: s.log },
  });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
}

const WORKFLOW = `name: ci
jobs:
  check:
    steps:
      - name: Checkout
        uses: actions/checkout@v4 # TODO: pin by commit SHA before public
        with:
          persist-credentials: false
      - uses: "actions/setup-node@v4"
        with:
          node-version: '22'
      - uses: owner/tool/sub/dir@v1.2.3
      - uses: ./local-action
      - uses: docker://alpine:3.20
      - run: echo "uses: actions/checkout@v4 is in a string, not a step"
`;

describe('pin-actions.sh', () => {
  test('rewrites each tag to its commit SHA with the tag as a trailing comment (peeled for annotated tags), keeps everything else', () => {
    const s = setup('rewrite', WORKFLOW);
    const r = pin(s);
    expect(r.code, r.out).toBe(0);
    const text = readFileSync(s.file, 'utf8');
    expect(text).toContain(`uses: actions/checkout@${SHA_CHECKOUT} # v4\n`);
    expect(text).not.toContain('TODO');
    expect(text).toContain(`- uses: actions/setup-node@${SHA_NODE_PEELED} # v4\n`);
    expect(text).toContain(`- uses: owner/tool/sub/dir@${SHA_SUB} # v1.2.3\n`);
    expect(text).toContain('- uses: ./local-action\n');
    expect(text).toContain('- uses: docker://alpine:3.20\n');
    expect(text).toContain('persist-credentials: false');
    expect(text).toContain('echo "uses: actions/checkout@v4 is in a string, not a step"');
    expect(r.out).toMatch(/OK   pin-actions: pinned 3 action reference\(s\) in 1 file\(s\)/);
    const calls = readFileSync(s.log, 'utf8');
    expect(calls).toMatch(/ls-remote https:\/\/github\.com\/actions\/checkout\.git refs\/tags\/v4 refs\/tags\/v4\^\{\}/);
    expect(calls).toMatch(/ls-remote https:\/\/github\.com\/owner\/tool\.git refs\/tags\/v1\.2\.3/);
    expect(calls.split('\n').filter((l) => /actions\/checkout/.test(l))).toHaveLength(1);
  });

  test('running it again changes nothing (already pinned lines are left alone)', () => {
    const s = setup('idempotent', WORKFLOW);
    pin(s);
    const once = readFileSync(s.file, 'utf8');
    const r = pin(s);
    expect(r.code).toBe(0);
    expect(readFileSync(s.file, 'utf8')).toBe(once);
    expect(r.out).toMatch(/nothing to pin/);
  });

  test('--dry-run shows the plan and writes nothing', () => {
    const s = setup('dry', WORKFLOW);
    const r = pin(s, ['--dry-run']);
    expect(r.code).toBe(0);
    expect(readFileSync(s.file, 'utf8')).toBe(WORKFLOW);
    expect(r.out).toContain(`would pin actions/checkout@v4 -> ${SHA_CHECKOUT}`);
    expect(r.out).toMatch(/dry run: no file was changed/);
  });

  test('FAILS and changes no file when a tag cannot be resolved or the arguments are wrong', () => {
    const s = setup('unknown', WORKFLOW.replace('owner/tool/sub/dir@v1.2.3', 'ghost/missing@v9'));
    const r = pin(s);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL pin-actions: ghost\/missing@v9: no tag v9 found at https:\/\/github\.com\/ghost\/missing\.git/);
    expect(readFileSync(s.file, 'utf8')).toContain('actions/checkout@v4 # TODO');
    const bad = pin(s, ['--nope']);
    expect(bad.code).toBe(1);
    expect(bad.out).toMatch(/usage: bash scripts\/release\/pin-actions\.sh \[--dry-run\]/);
    const noAt = setup('noat', 'steps:\n  - uses: actions/checkout\n');
    expect(pin(noAt).out).toMatch(/FAIL pin-actions: actions\/checkout has no @ref/);
    const none = setup('none', 'steps:\n  - run: echo hi\n');
    expect(pin(none).out).toMatch(/nothing to pin/);
  });

  test('FAILS when git itself fails (network down), naming the repository', () => {
    const s = setup('netdown', 'steps:\n  - uses: actions/checkout@v4\n');
    const dir = join(TMP, 'stub-down');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'git'), '#!/bin/sh\necho "fatal: unable to access" >&2\nexit 128\n');
    chmodSync(join(dir, 'git'), 0o755);
    const r = spawnSync('bash', [join(REPO, 'scripts/release/pin-actions.sh')], { encoding: 'utf8', cwd: REPO, env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, WORKFLOWS_DIR: s.wf } });
    expect(r.status).toBe(1);
    expect(`${r.stdout}${r.stderr}`).toMatch(/FAIL pin-actions: git ls-remote failed for https:\/\/github\.com\/actions\/checkout\.git/);
  });
});

describe('actions-pinned guard', () => {
  function guard(workflow: string | null, env: Record<string, string> = {}) {
    const root = mkdtempSync(join(TMP, 'g-'));
    if (workflow !== null) {
      mkdirSync(join(root, '.github/workflows'), { recursive: true });
      writeFileSync(join(root, '.github/workflows/ci.yml'), workflow);
    }
    const r = spawnSync('bash', [join(REPO, 'scripts/guards/actions-pinned.sh')], { encoding: 'utf8', env: { ...process.env, GUARD_ROOT: root, ...env } });
    return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
  }
  const PINNED = `steps:\n  - uses: actions/checkout@${SHA_CHECKOUT} # v4\n  - uses: ./local\n  - uses: docker://alpine@sha256:${'e'.repeat(64)}\n  # uses: actions/checkout@v4 in a comment\n`;

  test('explicit warn mode WARNs naming file and line, exits 0', () => {
    const r = guard(WORKFLOW, { ACTIONS_PINNED_MODE: 'warn' });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/WARN actions-pinned: \.github\/workflows\/ci\.yml:6: actions\/checkout@v4 is not pinned by commit SHA/);
    expect(r.out).toMatch(/WARN actions-pinned: \.github\/workflows\/ci\.yml:9: actions\/setup-node@v4 is not pinned/);
    expect(r.out).toMatch(/WARN actions-pinned: \.github\/workflows\/ci\.yml:12: owner\/tool\/sub\/dir@v1\.2\.3 is not pinned/);
    expect(r.out).toMatch(/WARN actions-pinned: \.github\/workflows\/ci\.yml:14: docker:\/\/alpine:3\.20 is not pinned by commit SHA/);
    expect(r.out).toMatch(/OK   actions-pinned: 4 unpinned reference\(s\), warning only; run scripts\/release\/pin-actions\.sh/);
  });

  test('fail mode: the same workflow FAILS the guard with the same messages', () => {
    const r = guard(WORKFLOW, { ACTIONS_PINNED_MODE: 'fail' });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL actions-pinned: \.github\/workflows\/ci\.yml:6: actions\/checkout@v4 is not pinned by commit SHA/);
    expect(r.out).toMatch(/FAIL actions-pinned: 4 problem\(s\)/);
  });

  test('passes in both modes when every uses: is a commit SHA, local, or a docker digest', () => {
    for (const mode of ['warn', 'fail']) {
      const r = guard(PINNED, { ACTIONS_PINNED_MODE: mode });
      expect(r.code, r.out).toBe(0);
      expect(r.out).toMatch(/OK   actions-pinned: every uses: is pinned by commit SHA \(1 pinned, 2 local or digest\)/);
    }
  });

  test('an unknown mode is refused, a missing workflows folder fails, and CI gets a warning annotation', () => {
    expect(guard(PINNED, { ACTIONS_PINNED_MODE: 'maybe' }).out).toMatch(/FAIL actions-pinned: ACTIONS_PINNED_MODE must be warn or fail, got maybe/);
    const none = guard(null);
    expect(none.code).toBe(1);
    expect(none.out).toMatch(/FAIL actions-pinned: no \.github\/workflows folder under /);
    const ci = guard(WORKFLOW, { GITHUB_ACTIONS: 'true', ACTIONS_PINNED_MODE: 'warn' });
    expect(ci.out).toMatch(/::warning file=\.github\/workflows\/ci\.yml,line=6::actions\/checkout@v4 is not pinned by commit SHA/);
  });

  // What the repository conf must say. It must not pin the weak mode: the
  // runbook tells the owner to switch to fail after pinning (M9 review M3).
  const confProblems = (conf: string): string[] => [
    ...(/^ACTIONS_PINNED_MODE="(?:warn|fail)"$/m.test(conf) ? [] : ['mode']),
    ...(/pin-actions\.sh/.test(conf) ? [] : ['switch not documented']),
  ];
  test('the repository setting is a valid mode, and the switch is documented in the conf', () => {
    const conf = readFileSync(join(REPO, 'scripts/guards/actions-pinned.conf'), 'utf8');
    expect(confProblems(conf)).toEqual([]);
    expect(spawnSync('bash', [join(REPO, 'scripts/guards/run-all.sh'), '--list'], { encoding: 'utf8' }).stdout.split('\n')).toContain('actions-pinned');
  });
  test('switching the conf to fail after pinning, as the runbook says, keeps this suite green', () => {
    const conf = readFileSync(join(REPO, 'scripts/guards/actions-pinned.conf'), 'utf8');
    const mode = /^ACTIONS_PINNED_MODE="(?:warn|fail)"$/m;
    expect(conf).toMatch(mode);
    expect(confProblems(conf.replace(mode, 'ACTIONS_PINNED_MODE="fail"'))).toEqual([]);
    expect(confProblems(conf.replace(mode, 'ACTIONS_PINNED_MODE="warn"'))).toEqual([]);
    expect(confProblems(conf.replace(mode, 'ACTIONS_PINNED_MODE="maybe"'))).toEqual(['mode']);
    expect(confProblems(conf.replace(/pin-actions\.sh/g, 'x'))).toEqual(['switch not documented']);
  });
});
