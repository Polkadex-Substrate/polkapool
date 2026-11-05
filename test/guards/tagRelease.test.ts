// scripts/release/tag-release.sh (PRD NFR-4): the signed annotated tag for a
// release, made on the release person's Mac after the deploy. Tested in a
// throwaway git repo with a stub gpg (git calls `gpg.program`); a git on PATH
// that records every call proves the script never pushes.
import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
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
interface Opts { network?: string; dirty?: boolean; commitInDist?: string | null; noDist?: boolean; signingKey?: boolean; gpgFails?: boolean; existingTag?: string; noSbom?: boolean; gpgSignDefault?: boolean }
function repo(o: Opts = {}) {
  const dir = join(TMP, `r${++n}`), bin = join(dir, 'bin'), log = join(dir, 'git.log');
  mkdirSync(join(dir, 'repo/scripts/release'), { recursive: true }); mkdirSync(bin, { recursive: true });
  const root = join(dir, 'repo');
  copyFileSync(join(REPO, 'scripts/release/tag-release.sh'), join(root, 'scripts/release/tag-release.sh'));
  mkdirSync(join(root, 'scripts/release/lib')); copyFileSync(join(REPO, 'scripts/release/lib/tmp.sh'), join(root, 'scripts/release/lib/tmp.sh'));
  const git = (...a: string[]) => { const r = spawnSync(GIT, a, { cwd: root, encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr); return r.stdout.trim(); };
  git('init', '-q'); git('config', 'user.name', 'Release Person'); git('config', 'user.email', 'release@example.invalid'); git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(root, 'README.md'), 'x\n');
  git('add', '-A'); git('commit', '-q', '-m', 'release commit');
  const full = git('rev-parse', 'HEAD');
  if (!o.noDist) {
    mkdirSync(join(root, 'dist'), { recursive: true });
    const network = o.network ?? 'polkadex-testnet';
    const commit = o.commitInDist === undefined ? full.slice(0, 12) : o.commitInDist;
    writeFileSync(join(root, 'dist/version.json'), JSON.stringify({ name: 'polkapool', version: '0.1.0', commit, network }, null, 2) + '\n');
    writeFileSync(join(root, 'dist/release-manifest.json'), JSON.stringify({ v: 1, name: 'polkapool', version: '0.1.0', commit, network, algorithm: 'sha256', filesDigest: DIGEST, ...(o.noSbom ? {} : { sbom: { path: 'sbom.cdx.json', sha256: SBOM, generator: 'npm 10.9' } }), files: [] }, null, 2) + '\n');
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
    const r = spawnSync('bash', [join(root, 'scripts/release/tag-release.sh'), ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GIT_CONFIG_NOSYSTEM: '1', HOME: dir } });
    return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
  };
  return { root, head, git, run, calls: () => (existsSync(log) ? readFileSync(log, 'utf8') : '') };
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
    expect(res.out).toContain('git push origin v0.1.0-testnet');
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
  test('usage: tag name and version id are required', () => {
    const r = repo();
    expect(r.run([]).out).toMatch(/usage: bash scripts\/release\/tag-release\.sh vX\.Y\.Z-testnet\|vX\.Y\.Z-mainnet <cloudflare-version-id>/);
    expect(r.run([]).code).toBe(1);
    expect(r.run(['v0.1.0-testnet']).out).toMatch(/usage:/);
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
    for (const bad of ['', 'abc', 'x y z; rm -rf', '0a1b2c3d-1111-2222-3333-4444555566$6']) {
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
    const r = spawnSync('bash', [join(dir, 'scripts/release/tag-release.sh'), 'v0.1.0-testnet', VERSION_ID], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_CEILING_DIRECTORIES: TMP } });
    expect(r.status).toBe(1);
    expect(`${r.stdout}${r.stderr}`).toMatch(/FAIL tag-release: not inside a git repository/);
  });
});

describe('release notes template and RELEASE.md', () => {
  const doc = () => readFileSync(join(REPO, 'docs/RELEASE.md'), 'utf8');
  const tpl = () => readFileSync(join(REPO, 'docs/RELEASE-NOTES-TEMPLATE.md'), 'utf8');
  test('RELEASE.md has a signed tag section: the command, the warning, never pushed by the script, and verification', () => {
    const d = doc(), s = d.slice(d.indexOf('## 6a. Tag the release'), d.indexOf('## 7. Weekly re-sign'));
    expect(s.length).toBeGreaterThan(200);
    for (const needle of ['scripts/release/tag-release.sh', 'v0.1.0-testnet', 'git tag -v', 'user.signingkey', 'never pushes', 'git push origin', 'RELEASE-NOTES-TEMPLATE.md', 'filesDigest', 'SBOM', 'version id']) expect(s, needle).toContain(needle);
  });
  test('the template has a place for every fact the tag carries, and the verification a reader can run', () => {
    for (const needle of ['{{TAG}}', '{{COMMIT}}', '{{NETWORK}}', '{{FILES_DIGEST}}', '{{SBOM_SHA256}}', '{{CLOUDFLARE_VERSION_ID}}', '{{IPFS_CID}}', 'git tag -v', 'shasum -a 256', 'release-manifest.json']) expect(tpl(), needle).toContain(needle);
  });
});
