// Software bill of materials per release (PRD NFR-10): CycloneDX from the
// lockfile via `npm sbom`, normalised so two builds of one commit are
// byte-identical, written next to release-manifest.json, hash in the manifest.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildManifest, sha256Hex } from '../../scripts/release/lib/manifest.ts';
import { checkSbomNpm, generateSbom, normalizeSbom, SBOM_FILE, sbomNpmLine } from '../../scripts/release/lib/sbom.ts';
import { builtIndex } from '../helpers/builtIndex.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = mkdtempSync(join(tmpdir(), 'polkapool-sbom-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));
const enc = (s: string) => new TextEncoder().encode(s);
const PKG = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as { engines: { npm?: string } };
const LINE = sbomNpmLine(PKG.engines.npm);

const RAW = {
  $schema: 'http://cyclonedx.org/schema/bom-1.5.schema.json',
  bomFormat: 'CycloneDX',
  specVersion: '1.5',
  serialNumber: 'urn:uuid:11111111-2222-3333-4444-555555555555',
  version: 1,
  metadata: {
    timestamp: '2026-11-04T02:14:19.704Z',
    lifecycles: [{ phase: 'pre-build' }],
    tools: [{ vendor: 'npm', name: 'cli', version: '10.9.9' }],
    component: { 'bom-ref': 'polkapool@0.1.0', type: 'library', name: 'some-checkout-folder', version: '0.1.0' },
  },
  components: [
    { 'bom-ref': 'zeta@1.0.0', name: 'zeta', version: '1.0.0' },
    { 'bom-ref': 'alpha@2.0.0', name: 'alpha', version: '2.0.0' },
  ],
  dependencies: [
    { ref: 'zeta@1.0.0', dependsOn: ['b@1', 'a@1'] },
    { ref: 'alpha@2.0.0' },
  ],
};

describe('normalizeSbom', () => {
  test('drops everything that varies between runs and machines, names the root after package.json, sorts', () => {
    const out = normalizeSbom(RAW, 'polkapool') as typeof RAW;
    expect('serialNumber' in out).toBe(false);
    expect('timestamp' in out.metadata).toBe(false);
    expect('tools' in out.metadata).toBe(false);
    expect(out.metadata.component.name).toBe('polkapool');
    expect(out.components.map((c) => c.name)).toEqual(['alpha', 'zeta']);
    expect(out.dependencies.map((d) => d.ref)).toEqual(['alpha@2.0.0', 'zeta@1.0.0']);
    expect(out.dependencies[1]?.dependsOn).toEqual(['a@1', 'b@1']);
    expect(out.bomFormat).toBe('CycloneDX');
  });
  test('is stable: normalising twice, or from a different key order, gives identical text', () => {
    const a = JSON.stringify(normalizeSbom(RAW, 'polkapool'));
    expect(JSON.stringify(normalizeSbom(JSON.parse(a), 'polkapool'))).toBe(a);
  });
  test('a bill with no dependency graph normalises to an empty one', () => {
    const { dependencies: _drop, ...noGraph } = RAW;
    void _drop;
    expect((normalizeSbom(noGraph, 'polkapool') as { dependencies: unknown[] }).dependencies).toEqual([]);
  });
  test('refuses anything that is not a CycloneDX bill with components', () => {
    for (const bad of [null, 'x', [], {}, { bomFormat: 'SPDX' }, { bomFormat: 'CycloneDX' }, { bomFormat: 'CycloneDX', components: [], metadata: {} },
      { bomFormat: 'CycloneDX', components: 'x', metadata: { component: {} } },
      { bomFormat: 'CycloneDX', components: [{ name: 'no-ref' }], metadata: { component: {} } },
      { bomFormat: 'CycloneDX', components: [{ 'bom-ref': 'a' }], dependencies: [{ nope: 1 }], metadata: { component: {} } }]) {
      expect(() => normalizeSbom(bad, 'polkapool'), JSON.stringify(bad)).toThrow(/CycloneDX/);
    }
  });
});

describe('generateSbom (real npm, lockfile only, offline)', () => {
  test('lists the locked packages including the ones the app ships, and is byte-identical across runs', () => {
    const a = generateSbom(REPO, 'polkapool', LINE);
    const b = generateSbom(REPO, 'polkapool', LINE);
    expect(a).toBe(b);
    expect(a.endsWith('\n')).toBe(true);
    const bom = JSON.parse(a) as { components: Array<{ name: string; version: string }>; metadata: { component: { name: string } } };
    for (const n of ['react', 'react-dom', '@polkadot/api', '@noble/hashes']) expect(bom.components.some((c) => c.name === n), n).toBe(true);
    expect(bom.metadata.component.name).toBe('polkapool');
    expect(a).not.toMatch(/serialNumber|"timestamp"/);
  });
  test('reports a failure that has no npm message (the folder is not there) with the system error', () => {
    expect(() => generateSbom(join(TMP, 'no-such-folder'), 'x', LINE)).toThrow(/npm sbom failed: .*ENOENT/);
  });
  test('says why when npm cannot read a lockfile', () => {
    const empty = join(TMP, 'nolock');
    mkdirSync(empty);
    writeFileSync(join(empty, 'package.json'), '{"name":"x","version":"1.0.0"}');
    expect(() => generateSbom(empty, 'x', LINE)).toThrow(/npm sbom failed/);
  });
});

// npm sbom's field set and specVersion follow the npm release, not the lockfile,
// so the bill (hashed in the manifest and the CID) is only reproducible on one
// npm line. package.json engines.npm names it and postbuild refuses any other.
describe('the SBOM generator is pinned to one npm line (M9 review M2)', () => {
  test('package.json names exactly one npm minor line, the one Node 22 ships', () => {
    expect(PKG.engines.npm).toBe('>=10.9.0 <10.10.0');
    expect(LINE).toBe('10.9');
  });
  test('only a ">=A.B.0 <A.(B+1).0" range is accepted as the line', () => {
    expect(sbomNpmLine('>=11.2.0 <11.3.0')).toBe('11.2');
    for (const bad of [undefined, 42, '', '10.9', '^10.9.0', '>=10.9.0 <11.0.0', '>=10.9.1 <10.10.0', '>=10.9.0 <10.11.0', '>=10.9.0  <10.10.0']) {
      expect(() => sbomNpmLine(bad), String(bad)).toThrow(/engines\.npm must name one npm minor line/);
    }
  });
  test('an npm from another line is refused with what to do; the same line with any patch passes', () => {
    expect(() => checkSbomNpm('10.9.0', '10.9')).not.toThrow();
    expect(() => checkSbomNpm('10.9.9\n', '10.9')).not.toThrow();
    for (const other of ['11.0.0', '10.8.2', '10.10.0', '1.9.9', 'x']) {
      expect(() => checkSbomNpm(other, '10.9'), other).toThrow(/the SBOM is made with npm 10\.9 .*this npm is .*npm install -g npm@10\.9/);
    }
  });
  test('generateSbom refuses before running npm sbom when the installed npm is on another line', () => {
    expect(() => generateSbom(REPO, 'polkapool', '9.1')).toThrow(/the SBOM is made with npm 9\.1/);
  });
});

describe('manifest carries the SBOM hash', () => {
  const META = { name: 'n', version: '1.0.0', commit: 'abcdef123456', network: 'polkadex-testnet' };
  test('sbom path and sha256 appear in the manifest and match the listed file', () => {
    const text = '{"bomFormat":"CycloneDX"}\n';
    const m = buildManifest([{ path: 'index.html', bytes: enc('x') }, { path: SBOM_FILE, bytes: enc(text) }], META, SBOM_FILE);
    expect(m.sbom).toEqual({ path: SBOM_FILE, sha256: sha256Hex(text) });
    expect(buildManifest([{ path: SBOM_FILE, bytes: enc(text) }], META, SBOM_FILE, 'npm 10.9').sbom).toEqual({ path: SBOM_FILE, sha256: sha256Hex(text), generator: 'npm 10.9' });
    expect(m.files.find((f) => f.path === SBOM_FILE)?.sha256).toBe(m.sbom?.sha256);
  });
  test('absent when not asked for; refuses a named file that is not in the tree', () => {
    expect('sbom' in buildManifest([{ path: 'a', bytes: enc('x') }], META)).toBe(false);
    expect(() => buildManifest([{ path: 'a', bytes: enc('x') }], META, SBOM_FILE)).toThrow(/sbom.cdx.json is not in the release/);
  });
});

describe('postbuild writes the SBOM next to the manifest', () => {
  let index = '';
  beforeAll(async () => { index = await builtIndex(); });
  function run(dir: string, env: Record<string, string> = {}) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), index);
    return spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', join(REPO, 'scripts/release/postbuild.mjs')], {
      encoding: 'utf8', cwd: REPO, env: { ...process.env, DIST_DIR: dir, NETWORK: 'polkadex-testnet', APP_COMMIT: 'abcdef123456', ...env },
    });
  }
  function post(dir: string) {
    const r = run(dir);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    return r.stdout;
  }
  test('two runs give the same SBOM bytes and the manifest hash matches them', () => {
    const one = join(TMP, 'pb1'), two = join(TMP, 'pb2');
    const out = post(one); post(two);
    expect(readFileSync(join(one, SBOM_FILE), 'utf8')).toBe(readFileSync(join(two, SBOM_FILE), 'utf8'));
    const m = JSON.parse(readFileSync(join(one, 'release-manifest.json'), 'utf8')) as { sbom: { path: string; sha256: string }; filesDigest: string };
    expect(m.sbom.path).toBe(SBOM_FILE);
    expect(m.sbom.sha256).toBe(sha256Hex(readFileSync(join(one, SBOM_FILE))));
    expect(readFileSync(join(one, 'release-manifest.json'), 'utf8')).toBe(readFileSync(join(two, 'release-manifest.json'), 'utf8'));
    expect(out).toMatch(/sbom [0-9a-f]{12}/);
    expect((m as unknown as { sbom: { generator: string } }).sbom.generator).toBe('npm 10.9');
  });
  test('the manifest fingerprints the not-found Worker source (worker/index.ts, worker/notFound.ts, wrangler.jsonc) and filesDigest covers it', () => {
    const one = join(TMP, 'pbw1');
    const out = post(one);
    const m = JSON.parse(readFileSync(join(one, 'release-manifest.json'), 'utf8')) as { workerFiles: Array<{ path: string; sha256: string; size: number }>; workerDigest: string; filesDigest: string; files: Array<{ path: string }> };
    expect(m.workerFiles.map((f) => f.path)).toEqual(['worker/index.ts', 'worker/notFound.ts', 'wrangler.jsonc']);
    for (const f of m.workerFiles) expect(f.sha256).toBe(sha256Hex(readFileSync(join(REPO, f.path))));
    expect(m.files.some((f) => f.path.startsWith('worker/') || f.path === 'wrangler.jsonc')).toBe(false);
    expect(m.workerDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(out).toContain(`worker ${m.workerDigest.slice(0, 12)}`);
    expect(m.filesDigest).toMatch(/^[0-9a-f]{64}$/);
  });
  test('an npm from another line stops the build with the reason, and writes no manifest (planted npm 11)', () => {
    const bin = join(TMP, 'npm11'), dir = join(TMP, 'pb-npm11');
    mkdirSync(bin);
    writeFileSync(join(bin, 'npm'), '#!/bin/sh\nif [ "$1" = "--version" ]; then echo 11.0.0; exit 0; fi\necho should-not-run >&2; exit 3\n');
    chmodSync(join(bin, 'npm'), 0o755);
    const r = run(dir, { PATH: `${bin}:${process.env.PATH}` });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/^postbuild: the SBOM is made with npm 10\.9 .*this npm is 11\.0\.0/m);
    expect(r.stderr).not.toMatch(/should-not-run|at generateSbom/);
    expect(() => readFileSync(join(dir, 'release-manifest.json'))).toThrow(/ENOENT/);
  });
});
