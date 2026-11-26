import { expect, test } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Metadata, TypeRegistry } from '@polkadot/types';
import { hexToU8a } from '@polkadot/util';
import { createRpcHandler, loadFixture, type ChainFixture } from '../../e2e/support/fakeChain.ts';
import { defaultSeed, FakeNode } from '../../e2e/support/fakeNode.ts';
import { e2eWallet } from '../../e2e/support/wallet.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const raw = JSON.parse(readFileSync(`${root}/test/fixtures/metadata-394.json`, 'utf8')) as ChainFixture;
const legacy = { ...raw, metadataAtVersion: { '14': raw.metadata } };
const request = (fixture: ChainFixture, method: string, params: unknown[] = []) =>
  createRpcHandler(fixture)(JSON.stringify({ id: 1, method, params })).map((line) => JSON.parse(line));

test('394 is selectable while the default remains the existing 393 fixture', () => {
  expect(loadFixture(root).specVersion).toBe(393);
  const fx = loadFixture(root, 394);
  expect(fx.specVersion).toBe(394);
  expect(fx.genesisHash).toBe(raw.genesisHash);
  expect(fx.metadataAtVersion).toEqual({ '14': raw.metadata });
});
test('runtime reads and subscriptions report the supplied fixture version', () => {
  expect(request(legacy, 'state_getRuntimeVersion')[0].result.specVersion).toBe(394);
  expect(request(legacy, 'state_subscribeRuntimeVersion')[1].params.result.specVersion).toBe(394);
});
test('metadata negotiation advertises only available versions and returns the requested bytes', () => {
  expect(request(legacy, 'state_call', ['Metadata_metadata_versions', '0x'])[0].result).toBe('0x040e000000');
  const result = request(legacy, 'state_call', ['Metadata_metadata_at_version', '0x0e000000'])[0].result;
  const option = new TypeRegistry().createType('Option<Bytes>', hexToU8a(result));
  expect(option.unwrap().toHex()).toBe(raw.metadata);
});
test('unsupported metadata is None, not bytes from another version', () => {
  expect(request(legacy, 'state_call', ['Metadata_metadata_at_version', '0x10000000'])[0].result).toBe('0x00');
});
test.each(['0x', '0x1000', 'bad', null])('malformed metadata version %s is an RPC error', (arg) => {
  expect(request(legacy, 'state_call', ['Metadata_metadata_at_version', arg])[0].error.code).toBe(-32602);
});
test('the fake ledger and test wallet accept the committed v14-only 394 metadata', async () => {
  const wallet = await e2eWallet(legacy);
  const node = new FakeNode(legacy, { seed: defaultSeed(wallet.publicKey) });
  try {
    expect(node.account(wallet.publicKey).free).toBeGreaterThan(0n);
    expect(node.placeForeign(wallet.address).hash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(new Metadata(new TypeRegistry(), legacy.metadata as `0x${string}`).version).toBe(14);
  } finally { node.stop(); }
});

const reference = (spec: 393 | 394) => JSON.parse(readFileSync(join(root, 'test/fixtures', `metadata-${spec}.json`), 'utf8'));
function withCapture(raw: unknown, check: (path: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'polkapool-matrix-'));
  const path = join(dir, 'external capture.json');
  try {
    writeFileSync(path, JSON.stringify(raw));
    check(path);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('the external capture supplies the versions used by the transaction matrix', () => {
  const fx = reference(393);
  delete fx.metadataAtVersion['16'];
  fx.metadataVersions = [14, 15];
  withCapture(fx, (path) => {
    const selected = loadFixture(root, 393, path);
    expect(Object.keys(selected.metadataAtVersion)).toEqual(['14', '15']);
    expect(selected.metadataAtVersion['15']).toBe(fx.metadataAtVersion['15']);
  });
});
test.each(['genesisHash', 'blockHash', 'blockNumber', 'specVersion', 'transactionVersion', 'metadata'])(
  'a candidate from a different reference is rejected on %s', (field) => {
    withCapture({ ...reference(393), [field]: null }, (path) => {
      expect(() => loadFixture(root, 393, path)).toThrow(field);
    });
  },
);
test('the historical v14-only 394 capture cannot qualify the runtime API matrix', () => {
  withCapture(reference(394), (path) => expect(() => loadFixture(root, 394, path)).toThrow(/v15 or v16/));
});
test('a candidate must supply every advertised supported runtime API version', () => {
  const fx = reference(393);
  delete fx.metadataAtVersion['16'];
  withCapture(fx, (path) => expect(() => loadFixture(root, 393, path)).toThrow(/v16/));
});
test('metadata labeled for another version is refused', () => {
  const fx = reference(393);
  fx.metadataAtVersion['15'] = fx.metadataAtVersion['16'];
  withCapture(fx, (path) => expect(() => loadFixture(root, 393, path)).toThrow(/v15/));
});
test('runtime API metadata has to identify the same runtime as the historical checkpoint', () => {
  const fx = reference(394);
  fx.metadataAtVersion = reference(393).metadataAtVersion;
  fx.metadataVersions = [14, 15, 16];
  withCapture(fx, (path) => expect(() => loadFixture(root, 394, path)).toThrow(/393.*394/));
});

test('runtime qualification requires the AssetConversion runtime API in each candidate encoding', () => {
  const fx = reference(393);
  const registry = new TypeRegistry();
  const original = new Metadata(registry, fx.metadataAtVersion['16']);
  const data = original.toJSON() as { metadata: { v16: { apis: Array<{ name: string }> } } };
  data.metadata.v16.apis = data.metadata.v16.apis.filter((api) => api.name !== 'AssetConversionApi');
  fx.metadataAtVersion['16'] = new Metadata(registry, data).toHex();
  withCapture(fx, (path) => expect(() => loadFixture(root, 393, path)).toThrow(/AssetConversionApi/));
});
test('the matrix command refuses a missing capture argument', () => {
  const r = spawnSync(process.execPath, ['scripts/spikes/test-runtime-fixture.mjs', '394'], { cwd: root, encoding: 'utf8' });
  expect(r.status).toBe(1);
  expect(r.stderr).toContain('Usage: npm run test:runtime-fixture');
});

test('the public command fails on the incomplete 394 capture before a 393 fallback can pass', () => {
  const path = join(root, 'test/fixtures/metadata-394.json');
  const r = spawnSync(process.execPath, ['scripts/spikes/test-runtime-fixture.mjs', '394', path], {
    cwd: root, encoding: 'utf8', timeout: 25_000,
  });
  expect(r.status).toBe(1);
  expect(r.stdout + r.stderr).toContain('requires v15 or v16 runtime API metadata');
});
