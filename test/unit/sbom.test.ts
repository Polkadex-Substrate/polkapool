// Software bill of materials per release (PRD NFR-10): CycloneDX from the
// lockfile via `npm sbom`, normalised so two builds of one commit are
// byte-identical, written next to release-manifest.json, hash in the manifest.
import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildManifest, sha256Hex } from '../../scripts/release/lib/manifest.ts';
import { generateSbom, normalizeSbom, SBOM_FILE } from '../../scripts/release/lib/sbom.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = mkdtempSync(join(tmpdir(), 'polkapool-sbom-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));
const enc = (s: string) => new TextEncoder().encode(s);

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
    const a = generateSbom(REPO, 'polkapool');
    const b = generateSbom(REPO, 'polkapool');
    expect(a).toBe(b);
    expect(a.endsWith('\n')).toBe(true);
    const bom = JSON.parse(a) as { components: Array<{ name: string; version: string }>; metadata: { component: { name: string } } };
    for (const n of ['react', 'react-dom', '@polkadot/api', '@noble/hashes']) expect(bom.components.some((c) => c.name === n), n).toBe(true);
    expect(bom.metadata.component.name).toBe('polkapool');
    expect(a).not.toMatch(/serialNumber|"timestamp"/);
  });
  test('reports a failure that has no npm message (the folder is not there) with the system error', () => {
    expect(() => generateSbom(join(TMP, 'no-such-folder'), 'x')).toThrow(/npm sbom failed: .*ENOENT/);
  });
  test('says why when npm cannot read a lockfile', () => {
    const empty = join(TMP, 'nolock');
    mkdirSync(empty);
    writeFileSync(join(empty, 'package.json'), '{"name":"x","version":"1.0.0"}');
    expect(() => generateSbom(empty, 'x')).toThrow(/npm sbom failed/);
  });
});

describe('manifest carries the SBOM hash', () => {
  const META = { name: 'n', version: '1.0.0', commit: 'abcdef123456', network: 'polkadex-testnet' };
  test('sbom path and sha256 appear in the manifest and match the listed file', () => {
    const text = '{"bomFormat":"CycloneDX"}\n';
    const m = buildManifest([{ path: 'index.html', bytes: enc('x') }, { path: SBOM_FILE, bytes: enc(text) }], META, SBOM_FILE);
    expect(m.sbom).toEqual({ path: SBOM_FILE, sha256: sha256Hex(text) });
    expect(m.files.find((f) => f.path === SBOM_FILE)?.sha256).toBe(m.sbom?.sha256);
  });
  test('absent when not asked for; refuses a named file that is not in the tree', () => {
    expect('sbom' in buildManifest([{ path: 'a', bytes: enc('x') }], META)).toBe(false);
    expect(() => buildManifest([{ path: 'a', bytes: enc('x') }], META, SBOM_FILE)).toThrow(/sbom.cdx.json is not in the release/);
  });
});

describe('postbuild writes the SBOM next to the manifest', () => {
  function post(dir: string) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), '<html></html>');
    const r = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', join(REPO, 'scripts/release/postbuild.mjs')], {
      encoding: 'utf8', cwd: REPO, env: { ...process.env, DIST_DIR: dir, NETWORK: 'polkadex-testnet', APP_COMMIT: 'abcdef123456' },
    });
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
  });
});
