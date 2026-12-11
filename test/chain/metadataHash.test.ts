// Roadmap S9-2: CheckMetadataHash mode 1 (RFC-0078 merkleized metadata) for a
// wallet that signs only with the hash enabled. Default and every current path
// stay mode 0. The hash is computed for the connected runtime from the
// metadata the api loaded (v15 or later), and anything that cannot give it is
// refused before a wallet is asked.
//
// Known vector. RUNTIME_393_HASH below was computed by the Rust reference
// implementation (the `merkleized-metadata` crate, run through its npm WASM
// wrapper merkleized-metadata@0.1.0, outside this repository) from the spec 393
// v15 metadata in test/fixtures/metadata-393.json with
// ExtraInfo { spec_version: 393, spec_name: "node", base58_prefix: 88,
// decimals: 12, token_symbol: "PDEX" }. The app computes it with
// @polkadot-api/merkleize-metadata, a separate implementation, from the v16
// metadata it loads; both agree, and the v15 bytes give the same hash.
//
// Spec 394: RFC-0078 hashes the v15 type order, which differs from v14's, so
// the v14 metadata alone gives no hash and the app refuses it (tested below).
// The testnet 394 fixture holds the v15 and v16 metadata since issue #101, but
// no 394 vector from the reference implementation is pinned yet (mode 1, PB-008).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test, vi } from 'vitest';
import { GenericExtrinsic, Metadata, TypeRegistry } from '@polkadot/types';
import { installPolkadotFixes } from '../../src/chain/txExtensions.ts';
import { metadataHashOf, wantsMetadataHash, type MetadataApi } from '../../src/chain/metadataHash.ts';
import { MAINNET_FLAGS, TESTNET_FLAGS } from '../../src/config/flags.ts';
import { RUNTIME_393_HASH } from '../helpers/metadataHashVector.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const F393 = JSON.parse(readFileSync(join(REPO, 'test/fixtures/metadata-393.json'), 'utf8')) as { metadata: string; metadataAtVersion: Record<string, string>; specVersion: number };
const F394 = JSON.parse(readFileSync(join(REPO, 'test/fixtures/metadata-394.json'), 'utf8')) as { metadata: string; specVersion: number };

/** An api-shaped object over one fixture metadata, as @polkadot/api holds it after start-up. */
function apiOf(hex: string, o: { specVersion?: number; specName?: string; props?: Record<string, unknown> | null } = {}): MetadataApi {
  installPolkadotFixes({ TypeRegistry, GenericExtrinsic });
  const registry = new TypeRegistry();
  const runtimeMetadata = new Metadata(registry, hex as `0x${string}`);
  registry.setMetadata(runtimeMetadata);
  const props = o.props === undefined ? { ss58Format: 88, tokenDecimals: 12, tokenSymbol: 'PDEX' } : o.props;
  if (props) registry.setChainProperties(registry.createType('ChainProperties', props) as never);
  const runtimeVersion = registry.createType('RuntimeVersion', { specName: o.specName ?? 'node', specVersion: o.specVersion ?? 393 });
  return { registry, runtimeMetadata, runtimeVersion } as unknown as MetadataApi;
}

describe('the metadata hash of the connected runtime (RFC-0078)', () => {
  test('spec 393, from the v16 metadata the app loads: the Rust reference implementation\'s hash', async () => {
    expect(await metadataHashOf(apiOf(F393.metadataAtVersion['16']!))).toBe(RUNTIME_393_HASH);
  });

  test('spec 393 from the v15 metadata: the same hash (it does not depend on the metadata version served)', async () => {
    expect(await metadataHashOf(apiOf(F393.metadataAtVersion['15']!))).toBe(RUNTIME_393_HASH);
  });

  test('another token symbol gives another hash (it is hashed)', async () => {
    const other = await metadataHashOf(apiOf(F393.metadataAtVersion['16']!, { props: { ss58Format: 88, tokenDecimals: 12, tokenSymbol: 'DOT' } }));
    expect(other).toMatch(/^0x[0-9a-f]{64}$/);
    expect(other).not.toBe(RUNTIME_393_HASH);
  });

  test('computed once per loaded metadata; the library chunk is loaded only when asked', async () => {
    const api = apiOf(F393.metadataAtVersion['16']!);
    const merkleize = vi.fn(() => ({ digest: () => new Uint8Array(32).fill(5) }));
    const load = vi.fn(async () => merkleize);
    const a = await metadataHashOf(api, load);
    const b = await metadataHashOf(api, load);
    expect(a).toBe(`0x${'05'.repeat(32)}`);
    expect(b).toBe(a);
    expect(merkleize).toHaveBeenCalledTimes(1);
    expect(merkleize).toHaveBeenCalledWith(expect.any(Uint8Array), { decimals: 12, tokenSymbol: 'PDEX', specVersion: 393, specName: 'node', base58Prefix: 88 });
  });
});

describe('no hash, no signature: every case that cannot give the hash is refused', () => {
  test('spec 394 as served by state_getMetadata (v14 only): refused, the library is not even loaded', async () => {
    const load = vi.fn();
    await expect(metadataHashOf(apiOf(F394.metadata, { specVersion: 394 }), load)).rejects.toThrow(/v14/);
    expect(load).not.toHaveBeenCalled();
  });

  test('no token decimals or symbol from the node: refused', async () => {
    for (const props of [null, { ss58Format: 88, tokenSymbol: 'PDEX' }, { ss58Format: 88, tokenDecimals: 12 }]) {
      await expect(metadataHashOf(apiOf(F393.metadataAtVersion['16']!, { props }))).rejects.toThrow(/token/);
    }
  });

  test('a runtime version that disagrees with the metadata (an upgrade half seen): refused', async () => {
    await expect(metadataHashOf(apiOf(F393.metadataAtVersion['16']!, { specVersion: 394 }))).rejects.toThrow(/Spec version/);
    await expect(metadataHashOf(apiOf(F393.metadataAtVersion['16']!, { specName: 'polkadex' }))).rejects.toThrow(/Spec name/);
  });

  test('an address format that disagrees with the metadata: refused; none from the node: the metadata\'s own is used', async () => {
    await expect(metadataHashOf(apiOf(F393.metadataAtVersion['16']!, { props: { ss58Format: 42, tokenDecimals: 12, tokenSymbol: 'PDEX' } }))).rejects.toThrow(/SS58/);
    expect(await metadataHashOf(apiOf(F393.metadataAtVersion['16']!, { props: { tokenDecimals: 12, tokenSymbol: 'PDEX' } }))).toBe(RUNTIME_393_HASH);
  });

  test('the library chunk fails to load, or answers something that is not a 32-byte hash: refused, and tried again next time', async () => {
    const api = apiOf(F393.metadataAtVersion['16']!);
    await expect(metadataHashOf(api, async () => { throw new Error('chunk load failed'); })).rejects.toThrow(/chunk load failed/);
    await expect(metadataHashOf(api, async () => () => ({ digest: () => new Uint8Array(31) }))).rejects.toThrow(/32 bytes/);
    expect(await metadataHashOf(api)).toBe(RUNTIME_393_HASH);
  });

  test('an api without loaded metadata: refused', async () => {
    await expect(metadataHashOf({} as MetadataApi)).rejects.toThrow();
  });
});

describe('the per-wallet capability', () => {
  test('an empty list never asks for mode 1; a listed wallet does; an account without a source does not', () => {
    expect(wantsMetadataHash([], { source: 'nova' })).toBe(false);
    expect(wantsMetadataHash(['nova'], { source: 'nova' })).toBe(true);
    expect(wantsMetadataHash(['nova'], { source: 'polkadot-js' })).toBe(false);
    expect(wantsMetadataHash(['nova'], {})).toBe(false);
  });

  test('no wallet is on the list on any network until the review (DECISIONS 258: needs a review before enabling)', () => {
    expect(TESTNET_FLAGS.metadataHashWallets).toEqual([]);
    expect(MAINNET_FLAGS.metadataHashWallets).toEqual([]);
  });
});
