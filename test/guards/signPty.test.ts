// status-keygen.mjs and status-sign.mjs on a real pseudo terminal, the way a key holder runs them
// (a plain pipe is not a terminal, so these prompts cannot be driven with spawnSync). First real
// signing: Node exited right after "Type SIGN to sign it: " with an unsettled top-level await and
// wrote nothing. Needs python3 for the pty module; skipped where it is missing.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { childEnv } from './childEnv.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = mkdtempSync(join(tmpdir(), 'polkapool-pty-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

const PY = `
import errno, json, os, pty, select, signal, sys, time
steps = json.loads(sys.argv[1]); timeout = float(sys.argv[2]); cmd = sys.argv[3:]
pid, fd = pty.fork()
if pid == 0:
    os.execvp(cmd[0], cmd)
buf = ''; seen = ''; deadline = time.monotonic() + timeout
while time.monotonic() < deadline:
    r, _, _ = select.select([fd], [], [], 0.2)
    if r:
        try:
            data = os.read(fd, 4096)
        except OSError as exc:
            if exc.errno != errno.EIO:
                raise
            break
        if not data:
            break
        buf += data.decode('utf8', 'replace'); seen += data.decode('utf8', 'replace')
    if steps and steps[0][0] in buf:
        buf = buf[buf.index(steps[0][0]) + len(steps[0][0]):]
        os.write(fd, steps[0][1].encode()); steps.pop(0)
# PTY EOF can precede process exit. Only a reaped child has a wait status.
while True:
    child, status = os.waitpid(pid, os.WNOHANG)
    if child == pid:
        code = os.WEXITSTATUS(status) if os.WIFEXITED(status) else -os.WTERMSIG(status)
        break
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        os.kill(pid, signal.SIGKILL)
        os.waitpid(pid, 0)
        code = 99
        break
    time.sleep(min(0.01, remaining))
os.close(fd)
print(json.dumps({'code': code, 'out': seen, 'left': len(steps)}))
`;
const hasPython = spawnSync('python3', ['-c', 'import pty']).status === 0;

type Steps = Array<[string, string]>;

function runOnPty(command: string[], steps: Steps = [], timeoutSeconds = 25) {
  const r = spawnSync('python3', ['-c', PY, JSON.stringify(steps), String(timeoutSeconds), ...command], { encoding: 'utf8', env: childEnv() });
  if (r.status !== 0) throw Error(r.stderr || 'PTY driver failed');
  return JSON.parse(r.stdout) as { code: number; out: string; left: number };
}

function onPty(script: string, args: string[], steps: Steps) {
  return runOnPty([process.execPath, '--no-warnings', '--experimental-strip-types', join(REPO, 'scripts/release', script), ...args], steps);
}

describe.skipIf(!hasPython)('PTY child exit status', () => {
  const closeTerminal = 'import os, time; os.closerange(0, 3); ';
  test('collects a nonzero exit even when the terminal closes before the child exits', () => {
    expect(runOnPty(['python3', '-c', closeTerminal + 'time.sleep(0.25); os._exit(1)']).code).toBe(1);
  });
  test('reports signal termination as a failure', () => {
    expect(runOnPty(['python3', '-c', 'import os, signal; os.kill(os.getpid(), signal.SIGTERM)']).code).toBe(-15);
  });
  test('still enforces the deadline after the terminal closes', () => {
    expect(runOnPty(['python3', '-c', closeTerminal + 'time.sleep(30)'], [], 0.5).code).toBe(99);
  });
});

describe.skipIf(!hasPython)('signing at a real terminal', () => {
  const PASS = 'correct horse battery staple';
  const key = join(TMP, 'k.pem');
  let pub = '';
  const intent = join(TMP, 'intent.json');
  const now = Math.floor(Date.now() / 1000);
  writeFileSync(intent, JSON.stringify({ network: 'polkadex-testnet', sequence: 1, issuedAt: now - 60, expiresAt: now + 6 * 86400, swapsOpen: true, poolOpen: true, moveOpen: false, message: null }));

  beforeAll(() => {
    const made = onPty('status-keygen.mjs', ['--network', 'polkadex-testnet', '--out', key], [['Passphrase: ', `${PASS}\r`], ['again: ', `${PASS}\r`]]);
    expect(made.code).toBe(0);
    pub = /0x[0-9a-f]{64}/.exec(made.out)![0];
  });

  test('keygen with a passphrase, then sign: the passphrase prompt is followed by the SIGN prompt and the file is written', () => {
    const out = join(TMP, 'sig.json');
    const keys = [pub, `0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`].join(',');
    const r = onPty('status-sign.mjs', ['--intent', intent, '--key', key, '--keys', keys, '--out', out], [['Key passphrase: ', `${PASS}\r`], ['Type SIGN to sign it: ', 'SIGN\r']]);
    expect(r.out).not.toMatch(/unsettled top-level await/);
    expect(r.code).toBe(0);
    expect(existsSync(out)).toBe(true);
    expect(JSON.parse(readFileSync(out, 'utf8'))).toBeTruthy();
    expect(r.out).toContain(`Signed with ${pub}`);
  });

  test('a wrong confirmation word at the same prompt refuses with "not signed" and writes nothing', () => {
    const out = join(TMP, 'sig2.json');
    const keys = [pub, `0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`].join(',');
    const r = onPty('status-sign.mjs', ['--intent', intent, '--key', key, '--keys', keys, '--out', out], [['Key passphrase: ', `${PASS}\r`], ['Type SIGN to sign it: ', 'nope\r']]);
    expect(r.out).toContain('not signed');
    expect(r.code).toBe(1);
    expect(existsSync(out)).toBe(false);
  });
});
