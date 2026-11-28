// status-keygen.mjs and status-sign.mjs on a real pseudo terminal, the way a key holder runs them
// (a plain pipe is not a terminal, so these prompts cannot be driven with spawnSync). First real
// signing: Node exited right after "Type SIGN to sign it: " with an unsettled top-level await and
// wrote nothing. Needs python3 for the pty module; skipped where it is missing.
import { afterAll, describe, expect, test } from 'vitest';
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
import json, os, pty, select, sys, time
steps = json.loads(sys.argv[1]); cmd = sys.argv[2:]
pid, fd = pty.fork()
if pid == 0:
    os.execvp(cmd[0], cmd)
buf = ''; seen = ''; deadline = time.time() + 25; status = 0
while time.time() < deadline:
    r, _, _ = select.select([fd], [], [], 0.2)
    if r:
        try:
            data = os.read(fd, 4096)
        except OSError:
            break
        if not data:
            break
        buf += data.decode('utf8', 'replace'); seen += data.decode('utf8', 'replace')
    if steps and steps[0][0] in buf:
        buf = buf[buf.index(steps[0][0]) + len(steps[0][0]):]
        os.write(fd, steps[0][1].encode()); steps.pop(0)
try:
    _, status = os.waitpid(pid, os.WNOHANG)
    if status == 0 and time.time() >= deadline:
        os.kill(pid, 9); _, status = os.waitpid(pid, 0); status = 256 * 99
except ChildProcessError:
    pass
print(json.dumps({'code': status >> 8, 'out': seen, 'left': len(steps)}))
`;
const hasPython = spawnSync('python3', ['-c', 'import pty']).status === 0;

function onPty(script: string, args: string[], steps: Array<[string, string]>) {
  const r = spawnSync('python3', ['-c', PY, JSON.stringify(steps), process.execPath, '--no-warnings', '--experimental-strip-types', join(REPO, 'scripts/release', script), ...args], { encoding: 'utf8', env: childEnv() });
  return JSON.parse(r.stdout) as { code: number; out: string; left: number };
}

describe.skipIf(!hasPython)('signing at a real terminal', () => {
  const PASS = 'correct horse battery staple';
  const key = join(TMP, 'k.pem');
  let pub = '';
  const intent = join(TMP, 'intent.json');
  const now = Math.floor(Date.now() / 1000);
  writeFileSync(intent, JSON.stringify({ network: 'polkadex-testnet', sequence: 1, issuedAt: now - 60, expiresAt: now + 6 * 86400, swapsOpen: true, poolOpen: true, moveOpen: false, message: null }));

  test('keygen with a passphrase, then sign: the passphrase prompt is followed by the SIGN prompt and the file is written', () => {
    const made = onPty('status-keygen.mjs', ['--network', 'polkadex-testnet', '--out', key], [['Passphrase: ', `${PASS}\r`], ['again: ', `${PASS}\r`]]);
    expect(made.code).toBe(0);
    pub = /0x[0-9a-f]{64}/.exec(made.out)![0];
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
