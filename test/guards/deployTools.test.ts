// The deploy tools of the GitHub testnet deploy job (DECISIONS 271, review
// 2026-12-06 H1): that job installs wrangler and the packages it needs, and
// nothing else of the project, from scripts/release/deploy-tools. Its lock
// is derived from package-lock.json (scripts/release/lib/deployTools.ts), so
// every installed tarball has the version, URL and integrity the project
// locks. Here: the derivation on small locks and on the real one, the
// committed files against a fresh derivation (scripts/release/deploy-tools.mjs
// --check, as the deploy job runs it), and install-deploy-tools.sh with a
// stand-in npm.
import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { childEnv } from './childEnv.ts';
import { DEPLOY_TOOLS_DIR, deployToolsFiles, nameOf, parentPath, resolveLocked, type LockEntry } from '../../scripts/release/lib/deployTools.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = mkdtempSync(join(tmpdir(), 'polkapool-deploytools-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));
const MAIN_LOCK = readFileSync(join(REPO, 'package-lock.json'), 'utf8');
const MAIN_PKG = readFileSync(join(REPO, 'package.json'), 'utf8');
const lockText = (packages: Record<string, LockEntry>, v = 3) => JSON.stringify({ name: 'p', lockfileVersion: v, requires: true, packages });
const pkgText = (overrides?: Record<string, string>) => JSON.stringify({ name: 'p', ...(overrides ? { overrides } : {}) });
const e = (version: string, more: Partial<LockEntry> = {}): LockEntry => ({ version, resolved: `https://registry.npmjs.org/x/-/x-${version}.tgz`, integrity: `sha512-${version}`, ...more });
const packagesOf = (lock: string) => (JSON.parse(lock) as { packages: Record<string, LockEntry> }).packages;
let n = 0;

describe('lib/deployTools.ts: the lock of the deploy tools, derived from package-lock.json', () => {
  test('paths: parent folder, package name, and Node\'s lookup from a package outward', () => {
    expect(parentPath('node_modules/a')).toBe('');
    expect(parentPath('node_modules/a/node_modules/@s/b')).toBe('node_modules/a');
    expect(nameOf('node_modules/a/node_modules/@s/b')).toBe('@s/b');
    const p = { 'node_modules/a': e('1'), 'node_modules/b': e('1'), 'node_modules/a/node_modules/b': e('2') };
    expect(resolveLocked(p, 'node_modules/a', 'b')).toBe('node_modules/a/node_modules/b');
    expect(resolveLocked(p, 'node_modules/b', 'b')).toBe('node_modules/b');
    expect(resolveLocked(p, 'node_modules/a', 'c')).toBeUndefined();
  });
  test('takes wrangler and everything it reaches (dependencies, optional ones, peers), each entry as locked minus the project\'s dev/optional/peer flags, which it recomputes; leaves the rest out', () => {
    const p: Record<string, LockEntry> = {
      '': { name: 'p', devDependencies: { wrangler: '4.0.0' } },
      'node_modules/wrangler': e('4.0.0', { dev: true, license: 'MIT', dependencies: { esbuild: '0.1.0', ws: '8.0.0' }, optionalDependencies: { fsevents: '2.0.0', gone: '1.0.0' }, peerDependencies: { types: '^1', needed: '1' }, peerDependenciesMeta: { types: { optional: true } } }),
      'node_modules/wrangler/node_modules/esbuild': e('0.1.0', { dev: true, optionalDependencies: { '@esbuild/linux-x64': '0.1.0' } }),
      'node_modules/@esbuild/linux-x64': e('0.1.0', { dev: true, optional: true, os: ['linux'], cpu: ['x64'] }),
      'node_modules/esbuild': e('0.9.0', { dev: true }),
      'node_modules/ws': e('8.1.0', { devOptional: true, dependencies: { esbuild: '0.9.0' } }),
      'node_modules/fsevents': e('2.0.0', { dev: true, optional: true }),
      'node_modules/needed': e('1.0.0', { peer: true }),
      'node_modules/vite': e('6.0.0', { dev: true, dependencies: { esbuild: '0.9.0' } }),
    };
    const f = deployToolsFiles(lockText(p), pkgText({ ws: '8.1.0', vite: '6.0.0' }));
    const out = packagesOf(f.lock);
    expect(Object.keys(out)).toEqual(['', 'node_modules/wrangler', 'node_modules/wrangler/node_modules/esbuild', 'node_modules/@esbuild/linux-x64', 'node_modules/esbuild', 'node_modules/ws', 'node_modules/fsevents', 'node_modules/needed']);
    expect(out['']).toEqual({ name: 'polkapool-deploy-tools', dependencies: { wrangler: '4.0.0' } });
    expect(out['node_modules/wrangler']).toEqual({ version: '4.0.0', resolved: p['node_modules/wrangler']!.resolved, integrity: 'sha512-4.0.0', license: 'MIT', dependencies: { esbuild: '0.1.0', ws: '8.0.0' }, optionalDependencies: { fsevents: '2.0.0', gone: '1.0.0' }, peerDependencies: { types: '^1', needed: '1' }, peerDependenciesMeta: { types: { optional: true } } });
    expect(out['node_modules/@esbuild/linux-x64']).toEqual({ version: '0.1.0', resolved: p['node_modules/@esbuild/linux-x64']!.resolved, integrity: 'sha512-0.1.0', os: ['linux'], cpu: ['x64'], optional: true });
    expect(out['node_modules/ws']!.optional).toBeUndefined();
    expect(out['node_modules/needed']!.peer).toBeUndefined();
    expect(out['node_modules/fsevents']!.optional).toBe(true);
    expect(JSON.parse(f.packageJson)).toMatchObject({ name: 'polkapool-deploy-tools', private: true, dependencies: { wrangler: '4.0.0' }, overrides: { ws: '8.1.0' } });
    expect(f).toMatchObject({ version: '4.0.0', packages: 7 });
    expect(f.lock.endsWith('}\n')).toBe(true);
  });
  test('no override of the project names a package of the tools: package.json has no overrides key', () => {
    const p = { 'node_modules/wrangler': e('4.0.0') };
    expect(JSON.parse(deployToolsFiles(lockText(p), pkgText()).packageJson).overrides).toBeUndefined();
    expect(JSON.parse(deployToolsFiles(lockText(p), pkgText({ vite: '6.0.0' })).packageJson).overrides).toBeUndefined();
  });
  test.each<[string, string, RegExp]>([
    ['lockfile version 2', lockText({ 'node_modules/wrangler': e('4.0.0') }, 2), /lockfileVersion 2, not 3/],
    ['no packages at all', JSON.stringify({ lockfileVersion: 3 }), /locks no wrangler/],
    ['no wrangler', lockText({ 'node_modules/vite': e('6.0.0') }), /locks no wrangler at node_modules\/wrangler/],
    ['a wrangler without a version', lockText({ 'node_modules/wrangler': { resolved: 'x' } }), /locks no wrangler/],
    ['a linked package', lockText({ 'node_modules/wrangler': e('4.0.0', { dependencies: { l: '1' } }), 'node_modules/l': { link: true, resolved: '../l' } }), /node_modules\/l is a link/],
    ['a dependency locked nowhere', lockText({ 'node_modules/wrangler': e('4.0.0', { dependencies: { lost: '1' } }) }), /node_modules\/wrangler needs lost/],
    ['a required peer locked nowhere', lockText({ 'node_modules/wrangler': e('4.0.0', { peerDependencies: { lost: '1' } }) }), /node_modules\/wrangler needs lost/],
  ])('%s: throws naming the problem', (_what, lock, re) => {
    expect(() => deployToolsFiles(lock, pkgText())).toThrow(re);
  });
  test('the real package-lock.json: wrangler, its bundler and runtime, every entry identical to the project\'s apart from the install flags, and none of the project\'s other packages', () => {
    const f = deployToolsFiles(MAIN_LOCK, MAIN_PKG);
    const main = packagesOf(MAIN_LOCK), out = packagesOf(f.lock);
    expect(f.version).toBe(main['node_modules/wrangler']!.version);
    expect(JSON.parse(MAIN_PKG).devDependencies.wrangler).toBe(f.version);
    for (const want of ['node_modules/wrangler', 'node_modules/miniflare', 'node_modules/workerd', 'node_modules/wrangler/node_modules/esbuild']) expect(Object.keys(out), want).toContain(want);
    for (const not of ['node_modules/vite', 'node_modules/vitest', 'node_modules/react', 'node_modules/@polkadot/api', 'node_modules/happy-dom', 'node_modules/@playwright/test', 'node_modules/typescript']) expect(Object.keys(out), not).not.toContain(not);
    for (const [path, entry] of Object.entries(out)) {
      if (path === '') continue;
      const m = main[path]!;
      for (const k of ['version', 'resolved', 'integrity']) expect(entry[k], `${path} ${k}`).toBe(m[k]);
      expect(typeof entry.integrity === 'string' && entry.integrity.startsWith('sha512-'), path).toBe(true);
    }
    expect(f.packages).toBe(Object.keys(out).length - 1);
  });
});

const cli = (root: string, ...args: string[]) => {
  const r = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', join(REPO, 'scripts/release/deploy-tools.mjs'), ...args], { encoding: 'utf8', env: childEnv({ DEPLOY_TOOLS_ROOT: root }) });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
};
const project = () => {
  const root = join(TMP, `p${++n}`);
  mkdirSync(root);
  for (const f of ['package.json', 'package-lock.json', '.npmrc']) copyFileSync(join(REPO, f), join(root, f));
  cpSync(join(REPO, DEPLOY_TOOLS_DIR), join(root, DEPLOY_TOOLS_DIR), { recursive: true, filter: (src) => !src.includes('node_modules') });
  return root;
};

describe('scripts/release/deploy-tools.mjs: the committed deploy tools are what package-lock.json gives', () => {
  test('--check passes on the repository (CI fails here when wrangler is bumped without --write)', () => {
    const r = cli(REPO, '--check');
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/^OK {3}deploy-tools: scripts\/release\/deploy-tools is wrangler \S+ and what it needs \(\d+ locked packages\)/);
  });
  test('--check names each file that differs, --write fixes them', () => {
    const root = project();
    const lock = join(root, DEPLOY_TOOLS_DIR, 'package-lock.json');
    writeFileSync(lock, readFileSync(lock, 'utf8').replace(/"integrity": "sha512-[^"]+"/, '"integrity": "sha512-forged"'));
    writeFileSync(join(root, DEPLOY_TOOLS_DIR, '.npmrc'), 'registry=https://evil.invalid/\n');
    rmSync(join(root, DEPLOY_TOOLS_DIR, 'package.json'));
    const bad = cli(root, '--check');
    expect(bad.code).toBe(1);
    for (const f of ['package.json', 'package-lock.json', '.npmrc']) expect(bad.out).toContain(`FAIL deploy-tools: ${DEPLOY_TOOLS_DIR}/${f} is not what package-lock.json gives`);
    expect(cli(root, '--write').out).toMatch(/^OK {3}deploy-tools: wrote/);
    expect(cli(root, '--check').code).toBe(0);
    expect(readFileSync(join(root, DEPLOY_TOOLS_DIR, '.npmrc'), 'utf8')).toBe(readFileSync(join(REPO, '.npmrc'), 'utf8'));
  });
  test('a wrangler bump in package-lock.json makes --check fail until --write', () => {
    const root = project();
    const main = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
    main.packages['node_modules/wrangler'].integrity = 'sha512-bumped';
    writeFileSync(join(root, 'package-lock.json'), JSON.stringify(main, null, 2));
    expect(cli(root, '--check').out).toContain(`FAIL deploy-tools: ${DEPLOY_TOOLS_DIR}/package-lock.json is not what package-lock.json gives`);
  });
  test('an unreadable package-lock.json and wrong arguments fail', () => {
    const root = project();
    writeFileSync(join(root, 'package-lock.json'), '{"lockfileVersion": 1}');
    expect(cli(root, '--check').out).toContain('FAIL deploy-tools: package-lock.json is lockfileVersion 1, not 3');
    for (const args of [[], ['--fix'], ['--check', '--write']]) {
      const r = cli(root, ...args);
      expect(r.code).toBe(1);
      expect(r.out).toContain('usage:');
    }
  });
});

// install-deploy-tools.sh in a copy of the project with a stand-in npm. The stand-in `npm ci`
// installs what the lock in the current folder says (as npm would after checking every
// integrity), or, with a mode, something else; node is the real one.
function install(mode: 'ok' | 'fail' | 'wrong-version' | 'extra' = 'ok', spoil?: (root: string) => void) {
  const root = project();
  for (const f of ['scripts/release/install-deploy-tools.sh', 'scripts/release/deploy-tools.mjs', 'scripts/release/lib/deployTools.ts', 'scripts/release/lib/node-modules-check.mjs']) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    copyFileSync(join(REPO, f), join(root, f));
  }
  const bin = join(root, '.bin'), log = join(root, '.npm-calls');
  mkdirSync(bin);
  const materialize = `const fs=require('fs'),p=require('path');const l=JSON.parse(fs.readFileSync('package-lock.json','utf8'));const pk={...l.packages};delete pk[''];
for(const [k,v] of Object.entries(pk)){if(v.os&&!v.os.includes(process.platform))continue;if(v.cpu&&!v.cpu.includes(process.arch))continue;fs.mkdirSync(k,{recursive:true});
const ver=('${mode}'==='wrong-version'&&k==='node_modules/wrangler')?'0.0.1':v.version;fs.writeFileSync(p.join(k,'package.json'),JSON.stringify({name:k,version:ver},null,2)+'\\n');}
for(const k of Object.keys(pk)){if(!fs.existsSync(k))delete pk[k];}
if('${mode}'==='extra'){pk['node_modules/left-pad']={version:'1.0.0'};fs.mkdirSync('node_modules/left-pad',{recursive:true});}
fs.mkdirSync('node_modules/wrangler/bin',{recursive:true});fs.writeFileSync('node_modules/wrangler/bin/wrangler.js','');
fs.writeFileSync('node_modules/.package-lock.json',JSON.stringify({lockfileVersion:3,packages:pk}));`;
  writeFileSync(join(bin, 'npm'), `#!/usr/bin/env bash\necho "npm $* in $(pwd -P)" >> "${log}"\n${mode === 'fail' ? 'echo "npm error EINTEGRITY"; exit 1' : `node -e "${materialize.replace(/"/g, '\\"')}"`}\n`);
  chmodSync(join(bin, 'npm'), 0o755);
  spoil?.(root);
  const r = spawnSync('bash', [join(root, 'scripts/release/install-deploy-tools.sh')], { cwd: root, encoding: 'utf8', env: childEnv({ PATH: `${bin}:${process.env.PATH}` }) });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}`, root, npm: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [] };
}

describe('install-deploy-tools.sh: wrangler alone, checked before and after npm ci', () => {
  test('checks the lock, runs npm ci --ignore-scripts in scripts/release/deploy-tools only, checks the installed tree and the wrangler version', () => {
    const r = install();
    expect(r.code, r.out).toBe(0);
    // the stand-in npm records `pwd -P`, the physical path; TMPDIR may be a symlink (macOS: /var -> /private/var)
    expect(r.npm).toEqual([`npm ci --ignore-scripts --no-audit --no-fund in ${join(realpathSync(r.root), DEPLOY_TOOLS_DIR)}`]);
    expect(r.out).toContain('OK   deploy-tools: scripts/release/deploy-tools is wrangler');
    expect(r.out).toContain('OK   node-modules: the installed tree matches package-lock.json');
    expect(r.out).toMatch(/OK {3}deploy-tools: wrangler \S+ and only what it needs, installed in scripts\/release\/deploy-tools\/node_modules/);
    expect(existsSync(join(r.root, 'node_modules'))).toBe(false);
  });
  test('a lock that is not what package-lock.json gives: npm never runs', () => {
    const r = install('ok', (root) => {
      const f = join(root, DEPLOY_TOOLS_DIR, 'package-lock.json');
      writeFileSync(f, readFileSync(f, 'utf8').replace('"resolved": "https://registry.npmjs.org/', '"resolved": "https://evil.invalid/'));
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain('FAIL deploy-tools: the deploy tools lock is not what package-lock.json gives (above); nothing was installed');
    expect(r.npm).toEqual([]);
  });
  test.each<['fail' | 'wrong-version' | 'extra', RegExp]>([
    ['fail', /FAIL deploy-tools: npm ci --ignore-scripts failed/],
    ['wrong-version', /FAIL deploy-tools: the installed deploy tools are not their lock/],
    ['extra', /node_modules\/left-pad is installed but not in package-lock\.json[\s\S]*FAIL deploy-tools: the installed deploy tools are not their lock/],
  ])('npm ci that %s is refused', (mode, re) => {
    const r = install(mode);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(re);
  });
  test('an existing node_modules there, or a missing tools folder, is refused before npm runs', () => {
    const r = install('ok', (root) => mkdirSync(join(root, DEPLOY_TOOLS_DIR, 'node_modules')));
    expect(r.out).toContain('node_modules already exists; the install starts from nothing');
    expect(r.npm).toEqual([]);
    const g = install('ok', (root) => rmSync(join(root, DEPLOY_TOOLS_DIR), { recursive: true }));
    expect(g.out).toContain('FAIL deploy-tools: scripts/release/deploy-tools is missing or a symlink');
  });
});
