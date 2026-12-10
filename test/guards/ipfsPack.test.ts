// scripts/release/ipfs-pack.sh: a deterministic CAR of dist and its root CID,
// made offline with the pinned ipfs-car, recorded next to the CAR (the CID
// cannot be inside dist: the manifest is part of what the CID covers).
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { childEnv } from './childEnv.ts';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { builtIndex } from '../helpers/builtIndex.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = mkdtempSync(join(tmpdir(), 'polkapool-ipfs-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

function pack(dist: string, out: string, env: Record<string, string> = {}) {
  const r = spawnSync('bash', [join(REPO, 'scripts/release/ipfs-pack.sh')], {
    encoding: 'utf8', cwd: REPO, env: childEnv({ DIST_DIR: dist, OUT_DIR: out, ALLOW_DIRTY: '1', ...env }),
  });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
}
let index = '';
function postbuild(dir: string, files: Record<string, string> = {}) {
  mkdirSync(join(dir, 'assets'), { recursive: true });
  writeFileSync(join(dir, 'index.html'), index);
  for (const [p, c] of Object.entries(files)) writeFileSync(join(dir, p), c);
  const r = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', join(REPO, 'scripts/release/postbuild.mjs')], {
    encoding: 'utf8', cwd: REPO, env: childEnv({ DIST_DIR: dir, NETWORK: 'polkadex-testnet', APP_COMMIT: 'abcdef123456' }),
  });
  expect(r.status, r.stdout + r.stderr).toBe(0);
}

describe('ipfs-pack.sh', () => {
  const distA = join(TMP, 'a-dist');
  beforeAll(async () => { index = await builtIndex(); postbuild(distA, { 'assets/app-1.js': 'console.log(1)' }); });

  test('refuses without a release manifest, naming what to run', () => {
    const empty = join(TMP, 'empty');
    mkdirSync(empty);
    const r = pack(empty, join(TMP, 'o0'));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL ipfs-pack: .*release-manifest\.json not found.*build the release first/);
  });

  // Audit REL-17: the pack record names a commit the bytes were built from.
  test('refuses a dist whose commit is not HEAD, one stamped -dirty and one stamped unknown, unless ALLOW_DIRTY=1', () => {
    const head = spawnSync('git', ['rev-parse', '--short=12', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).stdout.trim();
    const other = join(TMP, 'other-commit');
    postbuild(other, { 'assets/app-1.js': 'console.log(3)' });
    const r = pack(other, join(TMP, 'o-head'), { ALLOW_DIRTY: '' });
    expect(r.code).toBe(1);
    expect(r.out).toContain(`FAIL ipfs-pack: dist was built from commit abcdef123456 but HEAD is ${head}; build again from this checkout, or set ALLOW_DIRTY=1 for a throwaway pack`);
    for (const stamp of ['abcdef123456-dirty', 'unknown']) {
      const d = join(TMP, `stamp-${stamp}`);
      postbuild(d, { 'assets/app-1.js': 'console.log(4)' });
      for (const f of ['version.json', 'release-manifest.json']) {
        const text = readFileSync(join(d, f), 'utf8').replace('abcdef123456', stamp);
        writeFileSync(join(d, f), text);
      }
      const x = pack(d, join(TMP, `o-${stamp}`), { ALLOW_DIRTY: '' });
      expect(x.code).toBe(1);
      expect(x.out).toContain(`FAIL ipfs-pack: dist is stamped ${stamp}, not a clean commit; build again from a clean checkout, or set ALLOW_DIRTY=1 for a throwaway pack`);
    }
  });

  test('prints the root CID, writes the CAR and a record with the digests, offline', () => {
    const out = join(TMP, 'o1');
    const r = pack(distA, out);
    expect(r.out).toMatch(/^OK   ipfs-pack: root CID (bafy[a-z2-7]+)$/m);
    expect(r.code).toBe(0);
    const cid = /root CID (bafy[a-z2-7]+)/.exec(r.out)![1]!;
    const car = join(out, 'polkapool-polkadex-testnet-abcdef123456.car');
    const rec = JSON.parse(readFileSync(join(out, 'polkapool-polkadex-testnet-abcdef123456.pack.json'), 'utf8')) as Record<string, unknown>;
    const manifest = JSON.parse(readFileSync(join(distA, 'release-manifest.json'), 'utf8')) as { filesDigest: string; sbom: { sha256: string; generator: string } };
    expect(rec).toMatchObject({
      v: 1, network: 'polkadex-testnet', commit: 'abcdef123456', cid, tool: 'ipfs-car@3.1.0',
      filesDigest: manifest.filesDigest, sbomSha256: manifest.sbom.sha256, sbomGenerator: 'npm 10.9',
      carSha256: createHash('sha256').update(readFileSync(car)).digest('hex'),
    });
    expect(rec.carBytes).toBe(readFileSync(car).length);
    expect(existsSync(join(distA, 'polkapool.car'))).toBe(false);
  });

  test('the same files give the same CID and the same CAR bytes, wherever dist lives and however often it is packed', () => {
    const first = pack(distA, join(TMP, 'o2'));
    const moved = join(TMP, 'moved-somewhere-else');
    cpSync(distA, moved, { recursive: true });
    const second = pack(moved, join(TMP, 'o3'));
    const cid = (t: string) => /root CID (\S+)/.exec(t)![1];
    expect(cid(second.out)).toBe(cid(first.out));
    const f = 'polkapool-polkadex-testnet-abcdef123456.car';
    expect(readFileSync(join(TMP, 'o2', f)).equals(readFileSync(join(TMP, 'o3', f)))).toBe(true);
  });

  test('a one-byte change in any file changes the CID', () => {
    const base = pack(distA, join(TMP, 'o4'));
    const other = join(TMP, 'b-dist');
    postbuild(other, { 'assets/app-1.js': 'console.log(2)' });
    const changed = pack(other, join(TMP, 'o5'));
    expect(/root CID (\S+)/.exec(changed.out)![1]).not.toBe(/root CID (\S+)/.exec(base.out)![1]);
  });

  test('dot-files and dot-folders such as .well-known are in the CAR (M9 review L3)', () => {
    const dotted = join(TMP, 'dot-dist');
    postbuild(dotted, { 'assets/app-1.js': 'console.log(1)' });
    mkdirSync(join(dotted, '.well-known'));
    writeFileSync(join(dotted, '.well-known', 'security.txt'), 'Contact: x\n');
    const r = pack(dotted, join(TMP, 'o-dot'));
    expect(r.code, r.out).toBe(0);
    const ls = spawnSync(join(REPO, 'node_modules/.bin/ipfs-car'), ['ls', join(TMP, 'o-dot', 'polkapool-polkadex-testnet-abcdef123456.car')], { encoding: 'utf8' });
    expect(ls.stdout.split('\n')).toContain('./.well-known/security.txt');
  });

  test('FAILS when the CAR does not hold exactly the files in dist (planted tool that drops one)', () => {
    const real = join(REPO, 'node_modules/.bin/ipfs-car');
    const p = join(TMP, 'dropper');
    writeFileSync(p, `#!/bin/sh\nif [ "$1" = ls ]; then "${real}" "$@" | grep -v index.html; else exec "${real}" "$@"; fi\n`);
    chmodSync(p, 0o755);
    const r = pack(distA, join(TMP, 'o-drop'), { IPFS_CAR_BIN: p });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL ipfs-pack: the CAR does not hold exactly the files in \S+; missing or extra: \.\/index\.html/);
  });

  test('FAILS when the tool is not the pinned version, and when two packs differ (planted defects)', () => {
    const fake = (name: string, body: string) => {
      const p = join(TMP, name);
      writeFileSync(p, `#!/bin/sh\n${body}\n`);
      chmodSync(p, 0o755);
      return p;
    };
    const wrongVersion = fake('wrong', 'case "$1" in --version) echo "ipfs-car, 9.9.9";; esac');
    const a = pack(distA, join(TMP, 'o6'), { IPFS_CAR_BIN: wrongVersion });
    expect(a.code).toBe(1);
    expect(a.out).toMatch(/FAIL ipfs-pack: ipfs-car is 9\.9\.9 but package\.json pins 3\.1\.0/);
    const flaky = fake('flaky', 'case "$1" in --version) echo "ipfs-car, 3.1.0";; pack) while [ "$1" != "--output" ]; do shift; done; head -c 16 /dev/urandom > "$2"; echo bafyflaky;; roots) echo bafyflaky;; esac');
    const b = pack(distA, join(TMP, 'o7'), { IPFS_CAR_BIN: flaky });
    expect(b.code).toBe(1);
    expect(b.out).toMatch(/FAIL ipfs-pack: two packs of the same dist gave different CARs/);
    const liar = fake('liar', 'case "$1" in --version) echo "ipfs-car, 3.1.0";; pack) while [ "$1" != "--output" ]; do shift; done; echo same > "$2"; echo bafyone;; roots) echo bafytwo;; esac');
    const c = pack(distA, join(TMP, 'o8'), { IPFS_CAR_BIN: liar });
    expect(c.code).toBe(1);
    expect(c.out).toMatch(/FAIL ipfs-pack: the CAR's root is bafytwo but pack printed bafyone/);
    const mute = fake('mute', 'case "$1" in --version) echo "ipfs-car, 3.1.0";; pack) exit 3;; esac');
    const d = pack(distA, join(TMP, 'o9'), { IPFS_CAR_BIN: mute });
    expect(d.out).toMatch(/FAIL ipfs-pack: ipfs-car pack failed/);
    const missing = pack(distA, join(TMP, 'o10'), { IPFS_CAR_BIN: join(TMP, 'does-not-exist') });
    expect(missing.out).toMatch(/FAIL ipfs-pack: .*does-not-exist.* not found; run npm ci --ignore-scripts/);
  });
});
