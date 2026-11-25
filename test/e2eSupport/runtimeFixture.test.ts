import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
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
