// The committed release signers (scripts/release/allowed-signers, review S3 M3).
// check-tag.sh accepts a mainnet tag only when it is signed by a key listed in
// this file as committed in HEAD, so the file must name the release role and
// hold well-formed lines in git's allowed signers format.
import { describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'release', 'allowed-signers');
const lines = () => readFileSync(FILE, 'utf8').split('\n').filter((l) => /^\s*[^#\s]/.test(l));

describe('scripts/release/allowed-signers', () => {
  test('lists one SSH ed25519 key under the release role address, and no other address', () => {
    const mine = lines().filter((l) => l.startsWith('release@polkadex.ee '));
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatch(/^release@polkadex\.ee ssh-ed25519 AAAAC3NzaC1lZDI1NTE5[A-Za-z0-9+/]{48}$/);
    // Who holds a key is not public: role addresses only, and no key comment.
    expect(lines().filter((l) => !l.startsWith('release@polkadex.ee '))).toEqual([]);
  });
  test('every listed line is an email followed by an SSH public key', () => {
    expect(lines().length).toBeGreaterThan(0);
    for (const l of lines()) expect(l).toMatch(/^[^@\s]+@[^@\s]+\.[a-z]+ (ssh-ed25519|ecdsa-sha2-nistp256|sk-ssh-ed25519@openssh\.com) [A-Za-z0-9+/=]+(?: \S+)?$/);
  });
  test('ssh-keygen accepts every listed key', () => {
    const dir = mkdtempSync(join(tmpdir(), 'polkapool-signers-'));
    try {
      lines().forEach((l, i) => {
        const pub = join(dir, `k${i}.pub`);
        writeFileSync(pub, `${l.split(' ').slice(1).join(' ')}\n`);
        const r = spawnSync('ssh-keygen', ['-l', '-f', pub], { encoding: 'utf8' });
        expect(r.status, `${l.split(' ')[0]}: ${r.stderr}`).toBe(0);
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
