// scripts/release/tag-release.sh (PRD NFR-4): the signed annotated tag for a
// release, made on the release person's Mac after the deploy. Tested in a
// throwaway git repo with a stub gpg (git calls `gpg.program`); a git on PATH
// that records every call proves the script never pushes.
import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { childEnv } from './childEnv.ts';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = mkdtempSync(join(tmpdir(), 'polkapool-tag-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));
const sh = (cmd: string) => spawnSync('bash', ['-c', `command -v ${cmd}`], { encoding: 'utf8' }).stdout.trim();
const GIT = sh('git');
const DIGEST = 'a'.repeat(64), SBOM = 'b'.repeat(64), VERSION_ID = '0a1b2c3d-1111-2222-3333-444455556666';

let n = 0;
interface Opts { network?: string; version?: string; dirty?: boolean; commitInDist?: string | null; noDist?: boolean; signingKey?: boolean; gpgFails?: boolean; existingTag?: string; noSbom?: boolean; gpgSignDefault?: boolean; ssh?: boolean; noRemote?: boolean; signers?: 'key' | 'none' | 'empty' | 'other' }
function repo(o: Opts = {}) {
  const dir = join(TMP, `r${++n}`), bin = join(dir, 'bin'), log = join(dir, 'git.log');
  mkdirSync(join(dir, 'repo/scripts/release'), { recursive: true }); mkdirSync(bin, { recursive: true });
  const root = join(dir, 'repo');
  copyFileSync(join(REPO, 'scripts/release/tag-release.sh'), join(root, 'scripts/release/tag-release.sh'));
  copyFileSync(join(REPO, 'scripts/release/check-tag.sh'), join(root, 'scripts/release/check-tag.sh'));
  mkdirSync(join(root, 'scripts/release/lib')); copyFileSync(join(REPO, 'scripts/release/lib/tmp.sh'), join(root, 'scripts/release/lib/tmp.sh'));
  const git = (...a: string[]) => { const r = spawnSync(GIT, a, { cwd: root, encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr); return r.stdout.trim(); };
  git('init', '-q'); git('config', 'user.name', 'Release Person'); git('config', 'user.email', 'release@example.invalid'); git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(root, 'README.md'), 'x\n');
  git('add', '-A'); git('commit', '-q', '-m', 'release commit');
  const full = git('rev-parse', 'HEAD');
  if (!o.noDist) {
    mkdirSync(join(root, 'dist'), { recursive: true });
    const network = o.network ?? 'polkadex-testnet';
    // The number the app shows: the testnet fixtures are v0.1.0, the mainnet ones v1.0.0.
    const version = o.version ?? (network === 'polkadex' ? '1.0.0' : '0.1.0');
    const commit = o.commitInDist === undefined ? full.slice(0, 12) : o.commitInDist;
    writeFileSync(join(root, 'dist/version.json'), JSON.stringify({ name: 'polkapool', version, commit, network }, null, 2) + '\n');
    writeFileSync(join(root, 'dist/release-manifest.json'), JSON.stringify({ v: 1, name: 'polkapool', version, commit, network, algorithm: 'sha256', filesDigest: DIGEST, ...(o.noSbom ? {} : { sbom: { path: 'sbom.cdx.json', sha256: SBOM, generator: 'npm 10.9' } }), files: [] }, null, 2) + '\n');
  }
  const key = join(dir, 'key');
  if (o.ssh) {
    // Real SSH signing (ssh-keygen ships with macOS and Linux): the tag is signed and `git tag -v` verifies it.
    const kg = spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'release@example.invalid', '-f', key]);
    if (kg.status !== 0) throw new Error('ssh-keygen failed');
    // The release signers are pinned in the repository (review S3 M3), not in the local git config.
    const kind = o.signers ?? 'key';
    const header = '# Release signers (docs/RELEASE.md section 6a)\n';
    if (kind === 'key') writeFileSync(join(root, 'scripts/release/allowed-signers'), `${header}release@example.invalid ${readFileSync(`${key}.pub`, 'utf8')}`);
    if (kind === 'empty') writeFileSync(join(root, 'scripts/release/allowed-signers'), header);
    if (kind === 'other') {
      spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'other@example.invalid', '-f', join(dir, 'other')]);
      writeFileSync(join(root, 'scripts/release/allowed-signers'), `${header}other@example.invalid ${readFileSync(join(dir, 'other.pub'), 'utf8')}`);
    }
  }
  // dist/ is build output: ignored, as in the real repository.
  writeFileSync(join(root, '.gitignore'), 'dist/\n'); git('add', '-A'); git('commit', '-q', '-m', 'ignore dist');
  const head = git('rev-parse', 'HEAD');
  if (!o.noDist && o.commitInDist === undefined) {
    // version.json carries the commit the release was built from: the one now at HEAD.
    const v = JSON.parse(readFileSync(join(root, 'dist/version.json'), 'utf8')); v.commit = head.slice(0, 12);
    writeFileSync(join(root, 'dist/version.json'), JSON.stringify(v, null, 2) + '\n');
    const m = JSON.parse(readFileSync(join(root, 'dist/release-manifest.json'), 'utf8')); m.commit = head.slice(0, 12);
    writeFileSync(join(root, 'dist/release-manifest.json'), JSON.stringify(m, null, 2) + '\n');
  }
  if (o.dirty) writeFileSync(join(root, 'README.md'), 'changed\n');
  if (o.existingTag) git('tag', o.existingTag);
  if (!o.noRemote) git('update-ref', 'refs/remotes/main/main', head);
  if (o.ssh) {
    // The local git config trusts the signing key too; check-tag.sh must ignore that (review S3 M3).
    writeFileSync(join(dir, 'allowed_signers'), `release@example.invalid ${readFileSync(`${key}.pub`, 'utf8')}`);
    git('config', 'gpg.format', 'ssh'); git('config', 'user.signingkey', `${key}.pub`); git('config', 'gpg.ssh.allowedSignersFile', join(dir, 'allowed_signers'));
  }
  // A git that records its arguments and then runs the real one.
  writeFileSync(join(bin, 'git'), `#!/usr/bin/env bash\necho "$*" >> "${log}"\nexec "${GIT}" "$@"\n`); chmodSync(join(bin, 'git'), 0o755);
  if (o.signingKey || o.gpgSignDefault) {
    // tag.gpgSign with no user.signingkey: git signs with the default key for user.email (M10 review L2).
    if (o.signingKey) git('config', 'user.signingkey', 'TESTKEY'); else git('config', 'tag.gpgSign', 'true');
    const gpg = join(bin, 'gpg-stub');
    writeFileSync(gpg, o.gpgFails
      ? `#!/usr/bin/env bash\ncat >/dev/null\necho "gpg: no secret key" >&2\nexit 2\n`
      : `#!/usr/bin/env bash\ncat >/dev/null\necho >&2\necho "[GNUPG:] SIG_CREATED D 1 8 00 1700000000 ABCDEF" >&2\nprintf -- '-----BEGIN PGP SIGNATURE-----\\n\\nSTUBSIGNATURE\\n-----END PGP SIGNATURE-----\\n'\n`);
    chmodSync(gpg, 0o755);
    git('config', 'gpg.program', gpg);
  }
  const run = (args: string[]) => {
    const r = spawnSync('bash', [join(root, 'scripts/release/tag-release.sh'), ...args], { cwd: root, encoding: 'utf8', env: childEnv({ PATH: `${bin}:${process.env.PATH}`, GIT_CONFIG_NOSYSTEM: '1', HOME: dir }) });
    return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
  };
  const check = (network: string) => {
    const r = spawnSync('bash', [join(root, 'scripts/release/check-tag.sh'), network], { cwd: root, encoding: 'utf8', env: childEnv({ PATH: `${bin}:${process.env.PATH}`, GIT_CONFIG_NOSYSTEM: '1', HOME: dir }) });
    return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
  };
  return { root, head, git, run, check, calls: () => (existsSync(log) ? readFileSync(log, 'utf8') : '') };
}

describe('tag-release.sh creates the tag', () => {
  test('with a signing key: a signed annotated tag whose message carries the commit, network, filesDigest, SBOM hash and Cloudflare version id', () => {
    const r = repo({ signingKey: true });
    const res = r.run(['v0.1.0-testnet', VERSION_ID]);
    expect(res.code, res.out).toBe(0);
    expect(r.git('cat-file', '-t', 'v0.1.0-testnet')).toBe('tag');
    const body = r.git('cat-file', '-p', 'v0.1.0-testnet');
    expect(body).toContain(`object ${r.head}`);
    expect(body).toContain('-----BEGIN PGP SIGNATURE-----');
    for (const line of [`commit:        ${r.head}`, 'network:       polkadex-testnet', `filesDigest:   ${DIGEST}`, `sbom sha256:   ${SBOM}`, `cloudflare:    version id ${VERSION_ID}`]) expect(body).toContain(line);
    expect(res.out).toMatch(/signed tag v0\.1\.0-testnet created/);
    expect(res.out).not.toMatch(/WARNING/);
    expect(res.out).toContain('git push main v0.1.0-testnet'); // the remote check-tag.sh reads (refs/remotes/main/main, review S3 M3)
    expect(res.out).toMatch(/git tag -v v0\.1\.0-testnet/);
  });
  test('without a signing key: an annotated tag, a WARN line (never OK) that it is NOT signed and how to sign, and exit 2 (M10 review L2)', () => {
    const r = repo();
    const res = r.run(['v0.1.0-testnet', VERSION_ID]);
    expect(res.code, res.out).toBe(2);
    expect(r.git('cat-file', '-t', 'v0.1.0-testnet')).toBe('tag');
    expect(r.git('cat-file', '-p', 'v0.1.0-testnet')).not.toContain('PGP SIGNATURE');
    expect(res.out).toMatch(/WARN tag-release: v0\.1\.0-testnet is an UNSIGNED annotated tag/);
    expect(res.out).not.toMatch(/^OK /m);
    expect(res.out).toMatch(/docs\/RELEASE\.md/);
    expect(res.out).toContain('git tag -d v0.1.0-testnet');
  });
  test('tag.gpgSign with a default key and no user.signingkey: the tag git made is signed, and the script says so from the tag itself (M10 review L2)', () => {
    const r = repo({ gpgSignDefault: true });
    const res = r.run(['v0.1.0-testnet', VERSION_ID]);
    expect(res.code, res.out).toBe(0);
    expect(r.git('cat-file', '-p', 'v0.1.0-testnet')).toContain('-----BEGIN PGP SIGNATURE-----');
    expect(res.out).toMatch(/OK   tag-release: signed tag v0\.1\.0-testnet created/);
    expect(res.out).not.toMatch(/UNSIGNED|WARN/);
  });
  test('a mainnet tag on a mainnet build; a release without an SBOM line says so in the message', () => {
    const r = repo({ network: 'polkadex', noSbom: true, signingKey: true });
    const res = r.run(['v1.0.0-mainnet', VERSION_ID]);
    expect(res.code, res.out).toBe(0);
    const body = r.git('cat-file', '-p', 'v1.0.0-mainnet');
    expect(body).toContain('network:       polkadex\n');
    expect(body).toContain('sbom sha256:   none (this release has no SBOM)');
  });
  test('never pushes: the only git calls are reads and the tag itself, and a remote stays without the tag', () => {
    const r = repo({ signingKey: true });
    const remote = join(TMP, `remote${n}.git`);
    spawnSync(GIT, ['init', '-q', '--bare', remote]);
    r.git('remote', 'add', 'origin', remote);
    expect(r.run(['v0.1.0-testnet', VERSION_ID]).code).toBe(0);
    expect(r.calls()).not.toMatch(/\bpush\b|\bremote\b.*\bset-url\b|\bfetch\b/);
    expect(r.calls()).toMatch(/^tag -s /m);
    expect(spawnSync(GIT, ['tag', '-l'], { cwd: remote, encoding: 'utf8' }).stdout.trim()).toBe('');
    expect(readFileSync(join(REPO, 'scripts/release/tag-release.sh'), 'utf8')).not.toMatch(/^\s*git push/m);
  });
});

describe('tag-release.sh refuses, and creates no tag', () => {
  const none = (r: ReturnType<typeof repo>, tag = 'v0.1.0-testnet') => expect(spawnSync(GIT, ['tag', '-l', tag], { cwd: r.root, encoding: 'utf8' }).stdout.trim()).toBe('');
  test('usage: a tag name is required; the version id is optional (REL-8: the tag exists before the deploy)', () => {
    const r = repo();
    expect(r.run([]).out).toMatch(/usage: bash scripts\/release\/tag-release\.sh vX\.Y\.Z-testnet\|vX\.Y\.Z-mainnet \[<cloudflare-version-id>\]/);
    expect(r.run([]).out).toMatch(/tag-release\.sh --record vX\.Y\.Z-testnet\|vX\.Y\.Z-mainnet <cloudflare-version-id>/);
    expect(r.run([]).code).toBe(1);
    none(r);
  });
  test.each(['v1.0-testnet', '1.0.0-testnet', 'v1.0.0', 'v1.0.0-staging', 'v1.0.0-testnet-2', 'vX.Y.Z-testnet'])('a tag name that is not vX.Y.Z-testnet or -mainnet: %s', (tag) => {
    const r = repo();
    const res = r.run([tag, VERSION_ID]);
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/FAIL tag-release: the tag name must look like v1\.2\.3-testnet or v1\.2\.3-mainnet/);
    none(r, tag);
  });
  test('a version id that is not a Cloudflare version id (letters, digits and hyphens only) is refused', () => {
    const r = repo();
    for (const bad of ['abc', 'x y z; rm -rf', '0a1b2c3d-1111-2222-3333-4444555566$6']) {
      const res = r.run(['v0.1.0-testnet', bad]);
      expect(res.code, bad).toBe(1);
      expect(res.out, bad).toMatch(/FAIL tag-release: the Cloudflare version id/);
    }
    none(r);
  });
  test('the tag must say the network the build is for', () => {
    const r = repo({ network: 'polkadex-testnet' });
    const res = r.run(['v0.1.0-mainnet', VERSION_ID]);
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/FAIL tag-release: v0\.1\.0-mainnet says mainnet but dist\/ was built for polkadex-testnet/);
    none(r, 'v0.1.0-mainnet');
  });
  test('the tag and the version the app shows are the same number', () => {
    const r = repo({ signingKey: true });
    for (const bad of ['v0.2.0-testnet', 'v0.1.1-testnet', 'v1.0.0-testnet']) {
      const res = r.run([bad]);
      expect(res.code, bad).toBe(1);
      expect(res.out).toContain(`FAIL tag-release: ${bad} but the app would show version 0.1.0`);
      expect(res.out).toContain('package.json');
      none(r, bad);
    }
    expect(r.run(['v0.1.0-testnet']).code).toBe(0);
  });
  test('package.json, its lock file and the notes say the same version, and it is past the old fixed 0.1.0', () => {
    const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')), lock = JSON.parse(readFileSync(join(REPO, 'package-lock.json'), 'utf8'));
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.version).not.toBe('0.1.0');
    expect([lock.version, lock.packages[''].version]).toEqual([pkg.version, pkg.version]);
    expect(readFileSync(join(REPO, 'docs/RELEASE.md'), 'utf8')).toContain('npm version --no-git-tag-version');
  });
  test('dist/ missing, or built from another commit than HEAD, or the tree not clean', () => {
    const noDist = repo({ noDist: true }).run(['v0.1.0-testnet', VERSION_ID]);
    expect(noDist.out).toMatch(/FAIL tag-release: dist\/version\.json and dist\/release-manifest\.json not found/);
    const other = repo({ commitInDist: '0123456789ab' });
    expect(other.run(['v0.1.0-testnet', VERSION_ID]).out).toMatch(/FAIL tag-release: dist\/ was built from commit 0123456789ab but HEAD is [0-9a-f]{12}/);
    none(other);
    const dirty = repo({ dirty: true });
    const res = dirty.run(['v0.1.0-testnet', VERSION_ID]);
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/FAIL tag-release: the working tree is not clean/);
    none(dirty);
  });
  test('a tag that exists is never moved or replaced', () => {
    const r = repo({ existingTag: 'v0.1.0-testnet' });
    const before = r.git('rev-parse', 'v0.1.0-testnet');
    const res = r.run(['v0.1.0-testnet', VERSION_ID]);
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/FAIL tag-release: tag v0\.1\.0-testnet already exists/);
    expect(r.git('rev-parse', 'v0.1.0-testnet')).toBe(before);
    expect(r.git('cat-file', '-t', 'v0.1.0-testnet')).toBe('commit');
  });
  test('a configured key whose signing fails stops: no silent fall back to an unsigned tag', () => {
    const r = repo({ signingKey: true, gpgFails: true });
    const res = r.run(['v0.1.0-testnet', VERSION_ID]);
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/FAIL tag-release: git could not sign the tag/);
    expect(res.out).toMatch(/error: gpg failed to sign the data/);
    none(r);
  });
  test('outside a git repository', () => {
    const dir = join(TMP, 'nogit'); mkdirSync(join(dir, 'scripts/release'), { recursive: true });
    copyFileSync(join(REPO, 'scripts/release/tag-release.sh'), join(dir, 'scripts/release/tag-release.sh'));
    mkdirSync(join(dir, 'scripts/release/lib')); copyFileSync(join(REPO, 'scripts/release/lib/tmp.sh'), join(dir, 'scripts/release/lib/tmp.sh'));
    const r = spawnSync('bash', [join(dir, 'scripts/release/tag-release.sh'), 'v0.1.0-testnet', VERSION_ID], { cwd: dir, encoding: 'utf8', env: childEnv({ GIT_CEILING_DIRECTORIES: TMP }) });
    expect(r.status).toBe(1);
    expect(`${r.stdout}${r.stderr}`).toMatch(/FAIL tag-release: not inside a git repository/);
  });
});

describe('release notes template and RELEASE.md', () => {
  const doc = () => readFileSync(join(REPO, 'docs/RELEASE.md'), 'utf8');
  const tpl = () => readFileSync(join(REPO, 'docs/RELEASE-NOTES-TEMPLATE.md'), 'utf8');
  test('RELEASE.md has a signed tag section: the command, the warning, never pushed by the script, and verification', () => {
    const d = doc(), s = d.slice(d.indexOf('## 6a. Tag the release'), d.indexOf('## 7. '));
    expect(s.length).toBeGreaterThan(200);
    for (const needle of ['scripts/release/tag-release.sh', 'v0.1.0-testnet', 'git tag -v', 'user.signingkey', 'never pushes', 'git push main', 'RELEASE-NOTES-TEMPLATE.md', 'filesDigest', 'SBOM', 'version id']) expect(s, needle).toContain(needle);
  });
  test('the template has a place for every fact the tag carries, and the verification a reader can run', () => {
    for (const needle of ['{{TAG}}', '{{COMMIT}}', '{{NETWORK}}', '{{FILES_DIGEST}}', '{{SBOM_SHA256}}', '{{CLOUDFLARE_VERSION_ID}}', '{{IPFS_CID}}', 'git tag -v', 'shasum -a 256', 'release-manifest.json']) expect(tpl(), needle).toContain(needle);
  });
});

describe('REL-8: the tag exists before the deploy; the version id is recorded after it', () => {
  test('without a version id: a signed tag whose message says the id comes later and how to record it', () => {
    const r = repo({ ssh: true });
    const res = r.run(['v0.1.0-mainnet']);
    expect(res.code, res.out).toBe(1); // testnet build: the mainnet name is refused, as before
    const ok = r.run(['v0.1.0-testnet']);
    expect(ok.code, ok.out).toBe(0);
    const body = r.git('cat-file', '-p', 'v0.1.0-testnet');
    expect(body).toContain('-----BEGIN SSH SIGNATURE-----');
    expect(body).toContain('cloudflare:    version id not known yet; record it after the deploy with: bash scripts/release/tag-release.sh --record v0.1.0-testnet <cloudflare-version-id>');
    expect(body).toContain('polkapool v0.1.0-testnet');
    expect(ok.out).toMatch(/signed tag v0\.1\.0-testnet created/);
    expect(ok.out).toContain('bash scripts/release/tag-release.sh --record v0.1.0-testnet <cloudflare-version-id>');
  });
  test('a version id given at once still works as before', () => {
    const r = repo({ ssh: true });
    const res = r.run(['v0.1.0-testnet', VERSION_ID]);
    expect(res.code, res.out).toBe(0);
    expect(r.git('cat-file', '-p', 'v0.1.0-testnet')).toContain(`cloudflare:    version id ${VERSION_ID}`);
  });

  describe('--record', () => {
    const made = () => { const r = repo({ ssh: true }); expect(r.run(['v0.1.0-testnet']).code).toBe(0); return r; };
    const file = (r: ReturnType<typeof repo>) => join(r.root, '.deploy/history/release-v0.1.0-testnet.txt');
    test('writes the release record: tag, commit and version id; the tag itself is not touched', () => {
      const r = made();
      const before = r.git('rev-parse', 'v0.1.0-testnet');
      const res = r.run(['--record', 'v0.1.0-testnet', VERSION_ID]);
      expect(res.code, res.out).toBe(0);
      expect(res.out).toMatch(/OK   tag-release: recorded Cloudflare version id/);
      const text = readFileSync(file(r), 'utf8');
      expect(text).toContain('tag:        v0.1.0-testnet');
      expect(text).toContain(`commit:     ${r.head}`);
      expect(text).toContain(`cloudflare: version id ${VERSION_ID}`);
      expect(r.git('rev-parse', 'v0.1.0-testnet')).toBe(before);
      expect(r.calls().split('\n').filter((l) => /^tag -[sad] /.test(l))).toHaveLength(1); // only the creation, none for the record
    });
    test('recording the same id again is fine; a different id is refused (a record is never overwritten)', () => {
      const r = made();
      expect(r.run(['--record', 'v0.1.0-testnet', VERSION_ID]).code).toBe(0);
      expect(r.run(['--record', 'v0.1.0-testnet', VERSION_ID]).code).toBe(0);
      const other = r.run(['--record', 'v0.1.0-testnet', 'ffffffff-1111-2222-3333-444455556666']);
      expect(other.code).toBe(1);
      expect(other.out).toMatch(/FAIL tag-release: .*already records version id 0a1b2c3d/);
      expect(readFileSync(file(r), 'utf8')).toContain(VERSION_ID);
    });
    test('refuses a tag that does not exist, a lightweight tag, a bad id and missing arguments', () => {
      const none = repo({ ssh: true });
      expect(none.run(['--record', 'v0.1.0-testnet', VERSION_ID]).out).toMatch(/FAIL tag-release: tag v0\.1\.0-testnet does not exist/);
      const light = repo({ existingTag: 'v0.1.0-testnet' });
      expect(light.run(['--record', 'v0.1.0-testnet', VERSION_ID]).out).toMatch(/FAIL tag-release: v0\.1\.0-testnet is a lightweight tag/);
      const r = made();
      expect(r.run(['--record', 'v0.1.0-testnet', 'x y']).out).toMatch(/FAIL tag-release: the Cloudflare version id/);
      expect(r.run(['--record', 'v0.1.0-testnet']).out).toMatch(/usage:[\s\S]*--record/);
      expect(r.run(['--record', 'v1.0-testnet', VERSION_ID]).out).toMatch(/FAIL tag-release: the tag name must look like/);
      expect(existsSync(file(r))).toBe(false);
    });
  });
});

describe('REL-8: check-tag.sh, the mainnet tag gate the deploy runs', () => {
  const mainnet = (o: Opts = {}) => repo({ network: 'polkadex', ssh: true, ...o });
  test('testnet needs no tag', () => {
    const r = repo({ noRemote: true });
    const res = r.check('testnet');
    expect(res.code, res.out).toBe(0);
    expect(res.out).toMatch(/OK   check-tag: testnet deploy; no release tag required/);
  });
  test('an unknown network is refused', () => {
    expect(repo().check('staging').out).toMatch(/usage: bash scripts\/release\/check-tag\.sh testnet\|mainnet/);
    expect(repo().check('staging').code).toBe(1);
  });
  test('mainnet: a tag made by tag-release.sh on HEAD, signed by a key in the committed allowed-signers file, with HEAD on main/main, passes', () => {
    const r = mainnet();
    expect(r.run(['v1.0.0-mainnet']).code).toBe(0);
    const res = r.check('mainnet');
    expect(res.code, res.out).toBe(0);
    expect(res.out).toMatch(/OK   check-tag: v1\.0\.0-mainnet is made by tag-release\.sh on [0-9a-f]{12}, signed by a key in scripts\/release\/allowed-signers, and that commit is on main\/main/);
  });
  test('mainnet: no tag at all is refused, naming tag-release.sh', () => {
    const res = mainnet().check('mainnet');
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/FAIL check-tag: no vX\.Y\.Z-mainnet tag on HEAD .*bash scripts\/release\/tag-release\.sh vX\.Y\.Z-mainnet/);
  });
  test('mainnet: a lightweight tag (git tag v1.0.0, the old procedure) is refused', () => {
    const r = mainnet({ existingTag: 'v1.0.0-mainnet' });
    const res = r.check('mainnet');
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/FAIL check-tag: v1\.0\.0-mainnet is a lightweight tag/);
    const old = mainnet({ existingTag: 'v1.0.0' });
    expect(old.check('mainnet').out).toMatch(/FAIL check-tag: no vX\.Y\.Z-mainnet tag on HEAD/);
  });
  test('mainnet: an annotated tag that was not signed is refused', () => {
    const r = mainnet();
    r.git('config', '--unset', 'user.signingkey');
    expect(r.run(['v1.0.0-mainnet']).code).toBe(2);
    const res = r.check('mainnet');
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/FAIL check-tag: v1\.0\.0-mainnet is not signed or its signature does not verify \(git tag -v v1\.0\.0-mainnet\)/);
  });
  test('mainnet (review S3 M3): a key the local git config trusts but the committed allowed-signers file does not list is refused', () => {
    const r = mainnet({ signers: 'other' });
    expect(r.run(['v1.0.0-mainnet']).code).toBe(0);
    expect(spawnSync(GIT, ['tag', '-v', 'v1.0.0-mainnet'], { cwd: r.root, encoding: 'utf8' }).status).toBe(0); // the local setup would accept it
    const res = r.check('mainnet');
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/FAIL check-tag: v1\.0\.0-mainnet is not signed by a key listed in scripts\/release\/allowed-signers \(as committed in HEAD\)/);
  });
  test('mainnet (review S3 M3): no allowed-signers file in HEAD, or one listing nobody, is refused; a key added only in the working tree does not count', () => {
    const none = mainnet({ signers: 'none' });
    expect(none.run(['v1.0.0-mainnet']).code).toBe(0);
    writeFileSync(join(none.root, 'scripts/release/allowed-signers'), `release@example.invalid ${readFileSync(join(none.root, '..', 'key.pub'), 'utf8')}`);
    const a = none.check('mainnet');
    expect(a.code).toBe(1);
    expect(a.out).toMatch(/FAIL check-tag: scripts\/release\/allowed-signers is not in HEAD/);
    const empty = mainnet({ signers: 'empty' });
    expect(empty.run(['v1.0.0-mainnet']).code).toBe(0);
    const b = empty.check('mainnet');
    expect(b.code).toBe(1);
    expect(b.out).toMatch(/FAIL check-tag: scripts\/release\/allowed-signers lists no signer.*docs\/RELEASE\.md section 6a/);
  });
  test('mainnet (review S3 M3): a GPG-signed tag is refused: its trust comes from the local keyring, which the repository does not pin', () => {
    const r = repo({ network: 'polkadex', signingKey: true });
    expect(r.run(['v1.0.0-mainnet']).code).toBe(0);
    const res = r.check('mainnet');
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/FAIL check-tag: v1\.0\.0-mainnet is signed with GPG; only SSH signatures checked against scripts\/release\/allowed-signers are accepted/);
  });
  test('mainnet (review S3 M3): the local gpg.ssh.program cannot fake a good signature', () => {
    const r = mainnet({ signers: 'other' });
    expect(r.run(['v1.0.0-mainnet']).code).toBe(0);
    const fake = join(r.root, '..', 'fake-ssh-keygen');
    // Says what a real ssh-keygen says for a good signature by a listed key.
    writeFileSync(fake, `#!/usr/bin/env bash
case "$*" in
  *find-principals*) echo "release@example.invalid" ;;
  *) echo 'Good "git" signature for release@example.invalid with ED25519 key SHA256:fake' ;;
esac
exit 0
`); chmodSync(fake, 0o755);
    r.git('config', 'gpg.ssh.program', fake);
    const res = r.check('mainnet');
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/FAIL check-tag: v1\.0\.0-mainnet is not signed by a key listed in scripts\/release\/allowed-signers/);
  });
  test('mainnet: a signed annotated tag made by hand (not by tag-release.sh) is refused', () => {
    const r = mainnet();
    r.git('tag', '-s', '-m', 'ship it', 'v1.0.0-mainnet');
    const res = r.check('mainnet');
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/FAIL check-tag: v1\.0\.0-mainnet was not made by tag-release\.sh \(its message does not name this commit and network\)/);
  });
  test('mainnet: a testnet tag does not open a mainnet deploy', () => {
    const r = repo({ version: '1.0.0', network: 'polkadex-testnet', ssh: true });
    expect(r.run(['v1.0.0-testnet']).code).toBe(0);
    expect(r.check('mainnet').out).toMatch(/FAIL check-tag: no vX\.Y\.Z-mainnet tag on HEAD/);
  });
  test('mainnet: HEAD that is not on main/main (never pushed, or no fetch) is refused', () => {
    const r = mainnet({ noRemote: true });
    expect(r.run(['v1.0.0-mainnet']).code).toBe(0);
    const res = r.check('mainnet');
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/FAIL check-tag: [0-9a-f]{12} is not on main\/main \(refs\/remotes\/main\/main\); merge it into main, then run git fetch main/);
  });
  test('mainnet (review S3 M3): HEAD on another remote branch only (a fork, a work branch, origin/main) is refused', () => {
    for (const ref of ['refs/remotes/fork/wip', 'refs/remotes/main/feature', 'refs/remotes/origin/main']) {
      const r = mainnet({ noRemote: true });
      expect(r.run(['v1.0.0-mainnet']).code).toBe(0);
      r.git('update-ref', ref, 'HEAD');
      const res = r.check('mainnet');
      expect(res.code, ref).toBe(1);
      expect(res.out).toMatch(/is not on main\/main/);
    }
  });
  test('mainnet: the tag on an older commit than HEAD is refused', () => {
    const r = mainnet();
    expect(r.run(['v1.0.0-mainnet']).code).toBe(0);
    writeFileSync(join(r.root, 'extra.txt'), 'x\n'); r.git('add', '-A'); r.git('commit', '-q', '-m', 'later');
    r.git('update-ref', 'refs/remotes/main/main', 'HEAD');
    expect(r.check('mainnet').out).toMatch(/FAIL check-tag: no vX\.Y\.Z-mainnet tag on HEAD/);
  });
  test('check-tag.sh never writes or pushes', () => {
    const r = mainnet();
    expect(r.run(['v1.0.0-mainnet']).code).toBe(0);
    const before = r.git('for-each-ref');
    r.check('mainnet');
    expect(r.git('for-each-ref')).toBe(before);
    expect(readFileSync(join(REPO, 'scripts/release/check-tag.sh'), 'utf8')).not.toMatch(/^\s*git (push|fetch|update-ref|tag -[sad])/m);
  });
});

describe('REL-8: RELEASE.md describes one tag procedure (before the deploy, then record)', () => {
  const d = () => readFileSync(join(REPO, 'docs/RELEASE.md'), 'utf8');
  test('section 11 uses tag-release.sh and check-tag.sh, not a bare git tag', () => {
    const s = d().slice(d().indexOf('## 11. Mainnet'));
    expect(s).toContain('scripts/release/tag-release.sh v1.0.0-mainnet');
    expect(s).toContain('scripts/release/check-tag.sh mainnet');
    expect(s).not.toMatch(/^git tag v/m);
    expect(s).toContain('--record');
  });
  test('section 6a: tag before the deploy, record the version id after it', () => {
    const t = d().slice(d().indexOf('## 6a. Tag the release'), d().indexOf('## 7. '));
    expect(t).toMatch(/before the deploy/i);
    expect(t).toContain('tag-release.sh --record');
    expect(t).toContain('scripts/release/check-tag.sh');
    expect(t).not.toMatch(/After the deploy and the live check, make the release tag/);
  });
});
