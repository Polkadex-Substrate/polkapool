// scripts/spikes/bridge-394-check.mjs (runtime 394 readiness, read-only, for
// the CEO's Mac). Its parsing is pure and runs here on the committed 393
// fixture; the whole check runs over a fake JSON-RPC `call` (no socket).
import { afterAll, describe, expect, test } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TESTNET } from '../../src/config/networks.ts';
import { computeCapabilities } from '../../src/chain/capabilities.ts';
// @ts-expect-error plain JS module without types
import { bridgeSurface, decodeEntry, decodeMetadata, mintMapping, run, storageKey, storagePrefix, summary } from '../../scripts/spikes/bridge394.mjs';

const fx = JSON.parse(readFileSync(new URL('../fixtures/metadata-393.json', import.meta.url), 'utf8'));
const CHAIN = TESTNET.bridge!.chainId, POOL = TESTNET.assets.USDT!.assetsPalletId!, NATIVE = TESTNET.bridge!.nativeAssetId;
const C1 = `0x${'12'.repeat(20)}`, C2 = `0x${'ab'.repeat(20)}`;
const tmp = mkdtempSync(join(tmpdir(), 'polkapool-394-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('the bridge surface of a runtime (393 fixture)', () => {
  const meta = decodeMetadata(fx.metadata);
  test('pallets, IsmpParams storages and the gate: 393 has Coprocessor only, so the gate stays closed', () => {
    const s = bridgeSurface(meta);
    expect(s.pallets).toEqual({ Ismp: 68, IsmpParams: 73, HyperFungibleToken: 72, TokenGateway: null, Hyperbridge: null });
    expect(s.ismpParams).toEqual({ BridgeFees: false, FeeCollector: false, Coprocessor: true });
    expect(s.storage.HyperFungibleToken).toEqual(['TokenContracts', 'ContractToAsset', 'NativeAssets', 'Precisions']);
    expect(s.ready).toBe(false); expect(s.missing).toEqual(['IsmpParams.BridgeFees', 'IsmpParams.FeeCollector']);
  });
  test('the send call signature: recipient is plain Bytes and timeout is u64', () => {
    const s = bridgeSurface(meta);
    expect(s.send).toMatchObject({ pallet: 'HyperFungibleToken', call: 'send', recipient: 'Bytes', timeout: 'u64' });
    expect(s.send.fields.map((f: { name: string }) => f.name)).toEqual(['asset_id', 'destination', 'recipient', 'amount', 'timeout', 'relayer_fee', 'call_data']);
    expect(s.teleport).toBeNull();
  });
  test('with the fee storages present (as 394 should have) the gate opens; without the send call it does not', () => {
    const m = decodeMetadata(fx.metadata);
    m.decorated.query.ismpParams.bridgeFees = () => {}; m.decorated.query.ismpParams.feeCollector = () => {};
    expect(bridgeSurface(m)).toMatchObject({ ready: true, missing: [] });
    delete m.decorated.tx.hyperFungibleToken;
    expect(bridgeSurface(m)).toMatchObject({ ready: false, missing: ['HyperFungibleToken.send'], send: null });
  });
  test('storage entries decode back to their key arguments and value', () => {
    const { registry, decorated } = meta, q = decorated.query;
    const c2a = q.hyperFungibleToken.contractToAsset, key = storageKey(c2a, { Evm: CHAIN }, C1);
    expect(key.startsWith(storagePrefix(c2a))).toBe(true);
    expect(decodeEntry(registry, c2a, key, registry.createType('u128', 6).toHex())).toEqual({ args: [{ evm: CHAIN }, C1], value: 6 });
    const tc = q.hyperFungibleToken.tokenContracts;
    expect(decodeEntry(registry, tc, storageKey(tc, { Evm: CHAIN }, POOL), registry.createType('Bytes', C1).toHex())).toEqual({ args: [{ evm: CHAIN }, Number(POOL)], value: C1 });
    const cop = q.ismpParams.coprocessor;
    expect(decodeEntry(registry, cop, storageKey(cop), null)).toEqual({ args: [], value: null });
  });
});

describe('which local asset an arrival mints', () => {
  const reg = (assetId: string, contract: string, chain = CHAIN) => ({
    tokenContracts: [{ args: [{ evm: chain }, Number(assetId)], value: contract }],
    contractToAsset: [{ args: [{ evm: chain }, contract.toUpperCase().replace('0X', '0x')], value: Number(assetId) }],
  });
  test('both directions on the pool asset: ok, contract compared without letter case', () => {
    expect(mintMapping(reg(POOL, C1), { chainId: CHAIN, poolAssetId: POOL })).toMatchObject({ verdict: 'ok', contract: C1, mintsTo: POOL });
  });
  test('the pool asset contract mints asset 6 on arrival (the 393 state): mintsOther', () => {
    const r = { tokenContracts: reg(POOL, C1).tokenContracts, contractToAsset: [{ args: [{ evm: CHAIN }, C1], value: 6 }] };
    expect(mintMapping(r, { chainId: CHAIN, poolAssetId: POOL })).toMatchObject({ verdict: 'mintsOther', mintsTo: '6', registered: [{ contract: C1, assetId: '6' }] });
  });
  test('no contract for the pool asset, another chain, or no way back', () => {
    expect(mintMapping(reg('6', C2), { chainId: CHAIN, poolAssetId: POOL })).toMatchObject({ verdict: 'notRegistered', contract: null, registered: [{ assetId: '6' }] });
    expect(mintMapping(reg(POOL, C1, 1), { chainId: CHAIN, poolAssetId: POOL })).toMatchObject({ verdict: 'notRegistered', registered: [] });
    expect(mintMapping({ tokenContracts: reg(POOL, C1).tokenContracts, contractToAsset: [] }, { chainId: CHAIN, poolAssetId: POOL })).toMatchObject({ verdict: 'oneWay', contract: C1, mintsTo: null });
  });
  test('the summary is ready only when the gate opens and both assets map both ways', () => {
    const meta = decodeMetadata(fx.metadata), surface = bridgeSurface(meta);
    const ok = mintMapping(reg(POOL, C1), { chainId: CHAIN, poolAssetId: POOL }), pdex = mintMapping(reg(NATIVE, C2), { chainId: CHAIN, poolAssetId: NATIVE });
    const closed = summary(surface, ok, pdex, { specVersion: 393, minSpecVersion: 393 });
    expect(closed.ok).toBe(false); expect(closed.lines.join('\n')).toMatch(/gate stays closed; missing: IsmpParams.BridgeFees, IsmpParams.FeeCollector/);
    expect(closed.lines.join('\n')).toMatch(/recipient Bytes, timeout u64/); expect(closed.lines.join('\n')).toMatch(/app checks 20 bytes/);
    const open = summary({ ...surface, ready: true, missing: [] }, ok, pdex, { specVersion: 394, minSpecVersion: 393 });
    expect(open.ok).toBe(true); expect(open.lines[0]).toMatch(/spec 394: at or above/); expect(open.lines.join('\n')).toMatch(/an arrival mints asset 777001/);
    const other = mintMapping({ tokenContracts: reg(POOL, C1).tokenContracts, contractToAsset: [{ args: [{ evm: CHAIN }, C1], value: 6 }] }, { chainId: CHAIN, poolAssetId: POOL });
    const six = summary({ ...surface, ready: true }, other, pdex, { specVersion: 394, minSpecVersion: 393 });
    expect(six.ok).toBe(false); expect(six.lines.join('\n')).toMatch(/mints asset 6 on arrival, NOT 777001/);
    expect(summary({ ...surface, send: null }, ok, pdex, { specVersion: 392, minSpecVersion: 393 }).lines.join('\n')).toMatch(/BELOW[\s\S]*send is ABSENT/);
  });
});

describe('the whole check over a fake node serving the 393 fixture', () => {
  function fakeCall(o: { genesis?: string; c2a?: number | null } = {}) {
    const meta = decodeMetadata(fx.metadata), { registry, decorated } = meta, hft = decorated.query.hyperFungibleToken;
    const store = new Map<string, string>();
    store.set(storageKey(hft.tokenContracts, { Evm: CHAIN }, POOL), registry.createType('Bytes', C1).toHex());
    if (o.c2a !== null) store.set(storageKey(hft.contractToAsset, { Evm: CHAIN }, C1), registry.createType('u128', o.c2a ?? 6).toHex());
    const calls: string[] = [];
    const call = async (method: string, params: any[]) => {
      calls.push(method);
      switch (method) {
        case 'chain_getBlockHash': return o.genesis ?? fx.genesisHash;
        case 'chain_getFinalizedHead': return fx.blockHash;
        case 'chain_getHeader': return { number: `0x${(3).toString(16)}` };
        case 'state_getRuntimeVersion': return { specName: 'node', specVersion: 393, transactionVersion: 2 };
        case 'state_getMetadata': return fx.metadata;
        case 'state_getKeysPaged': return [...store.keys()].filter((k) => k.startsWith(params[0]));
        case 'state_getStorage': return store.get(params[0]) ?? null;
        case 'chain_getBlock': return { block: { header: { parentHash: `0x${'01'.repeat(32)}` }, extrinsics: ['0x00', '0x01'] } };
        default: throw new Error(`unexpected ${method}`);
      }
    };
    return { call, calls };
  }
  test('reports the 393 state: gate closed, the pool asset contract mints asset 6; reads only', async () => {
    const f = fakeCall(), log: string[] = [];
    const r = await run(f.call, { endpoint: 'wss://example', net: TESTNET, log: (s: string) => log.push(s) });
    expect(r.ok).toBe(false); expect(r.usdt).toMatchObject({ verdict: 'mintsOther', mintsTo: '6' }); expect(r.pdex.verdict).toBe('notRegistered');
    expect(log.join('\n')).toMatch(/Genesis .* matches the app config/); expect(log.join('\n')).toMatch(/IsmpParams.Coprocessor: \{"present":true/);
    expect(log.join('\n')).toMatch(/IsmpParams.FeeCollector: \{"present":false\}/);
    expect(r.file).toBeNull();
    expect(new Set(f.calls)).toEqual(new Set(['chain_getBlockHash', 'chain_getFinalizedHead', 'chain_getHeader', 'state_getRuntimeVersion', 'state_getMetadata', 'state_getKeysPaged', 'state_getStorage']));
  });
  test('--write saves metadata-<spec>.json in the fetch-metadata-393 format, and says when the spec is not 394', async () => {
    const f = fakeCall({ c2a: Number(POOL) }), log: string[] = [];
    const r = await run(f.call, { endpoint: 'wss://example', net: TESTNET, write: true, out: tmp, maxBlocks: 2, samples: 3, log: (s: string) => log.push(s) });
    expect(r.usdt.verdict).toBe('ok'); expect(r.file).toBe(join(tmp, 'metadata-393.json')); expect(existsSync(r.file)).toBe(true);
    const saved = JSON.parse(readFileSync(r.file, 'utf8'));
    expect(saved).toMatchObject({ network: 'testnet', specVersion: 393, genesisHash: fx.genesisHash, blockHash: fx.blockHash, metadata: fx.metadata });
    expect(saved.extrinsics).toHaveLength(3); expect(decodeMetadata(saved.metadata).metadata.asLatest.pallets.length).toBeGreaterThan(0);
    expect(log.join('\n')).toMatch(/NOTE: the chain runs spec 393, not 394/);
  });
  test('refuses to write a fixture from another chain', async () => {
    const f = fakeCall({ genesis: `0x${'99'.repeat(32)}` }), log: string[] = [];
    await expect(run(f.call, { endpoint: 'wss://example', net: TESTNET, write: true, out: tmp, log: (s: string) => log.push(s) })).rejects.toThrow(/genesis is not the configured testnet/);
    expect(log.join('\n')).toMatch(/DIFFERS from the app config/);
  });
});

describe('the app accepts runtime 394', () => {
  test('minSpecVersion admits 394, and the swap and move capabilities open on a 394 surface', () => {
    expect(TESTNET.minSpecVersion).not.toBeNull(); expect(394).toBeGreaterThanOrEqual(TESTNET.minSpecVersion!);
    const caps = computeCapabilities({ specVersion: 394, txSections: new Set(['assetConversion', 'hyperFungibleToken', 'utility']),
      querySections: new Set(['assets', 'poolAssets', 'ismp', 'ismpParams', 'hyperFungibleToken']), runtimeApis: new Set(['assetConversionApi']) }, TESTNET, 'ok');
    expect(caps).toMatchObject({ specVersion: 394, swap: { ok: true }, pool: { ok: true }, hftSend: { ok: true }, batchAll: { ok: true } });
  });
});
