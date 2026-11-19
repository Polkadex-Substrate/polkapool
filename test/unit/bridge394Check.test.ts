// scripts/spikes/bridge-394-check.mjs (runtime 394 readiness, read-only, for
// the CEO's Mac). Its parsing is pure and runs here on the committed 393
// fixture; the whole check runs over a fake JSON-RPC `call` (no socket).
import { afterAll, describe, expect, test } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TESTNET } from '../../src/config/networks.ts';
import { computeCapabilities } from '../../src/chain/capabilities.ts';
import { bridgeFee, bridgeSurface, decodeEntry, decodeMetadata, mintMapping, run, storageKey, storagePrefix, summary, verdict } from '../../scripts/spikes/bridge394.mjs';
import { blake2AsHex, xxhashAsHex } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import type { StorageEntry } from '@polkadot/types/primitive/types';

type Storage = ReturnType<typeof decodeMetadata>['decorated']['query'];
/** One storage entry of the decoded metadata, or a clear failure when the pallet or item is missing. */
const entry = (q: Storage, section: string, item: string): StorageEntry => {
  const e = q[section]?.[item];
  if (!e) throw new Error(`no storage entry ${section}.${item}`);
  return e;
};
const fx = JSON.parse(readFileSync(new URL('../fixtures/metadata-393.json', import.meta.url), 'utf8'));
const fx394 = JSON.parse(readFileSync(new URL('../fixtures/metadata-394.json', import.meta.url), 'utf8'));
const live = JSON.parse(readFileSync(new URL('../fixtures/storage-394.json', import.meta.url), 'utf8')) as { entries: { item: string; args: unknown[]; value: string }[] };
/** A storage value as the node returns it: SCALE, so Bytes carry their compact length (Codec.toHex() does not). */
const scale = (c: { toU8a(): Uint8Array }) => u8aToHex(c.toU8a());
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
    expect(s.send!.fields.map((f: { name: string }) => f.name)).toEqual(['asset_id', 'destination', 'recipient', 'amount', 'timeout', 'relayer_fee', 'call_data']);
    expect(s.teleport).toBeNull();
  });
  test('with the fee storages present (as 394 should have) the gate opens; without the send call it does not', () => {
    const m = decodeMetadata(fx.metadata);
    const ismpParams = m.decorated.query.ismpParams!;
    ismpParams.bridgeFees = (() => {}) as unknown as StorageEntry; ismpParams.feeCollector = (() => {}) as unknown as StorageEntry;
    expect(bridgeSurface(m)).toMatchObject({ ready: true, missing: [] });
    delete m.decorated.tx.hyperFungibleToken;
    expect(bridgeSurface(m)).toMatchObject({ ready: false, missing: ['HyperFungibleToken.send'], send: null });
  });
  test('storage entries decode back to their key arguments and value', () => {
    const { registry, decorated } = meta, q = decorated.query;
    const c2a = entry(q, 'hyperFungibleToken', 'contractToAsset'), key = storageKey(c2a, { Evm: CHAIN }, C1);
    expect(key.startsWith(storagePrefix(c2a))).toBe(true);
    expect(decodeEntry(registry, c2a, key, scale(registry.createType('u128', 6)))).toEqual({ args: [{ evm: CHAIN }, C1], value: 6 });
    const tc = entry(q, 'hyperFungibleToken', 'tokenContracts');
    expect(decodeEntry(registry, tc, storageKey(tc, { Evm: CHAIN }, POOL), scale(registry.createType('Bytes', C1)))).toEqual({ args: [{ evm: CHAIN }, Number(POOL)], value: C1 });
    const cop = entry(q, 'ismpParams', 'coprocessor');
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
    expect(open.ok).toBe(false); expect(open.lines.join('\n')).toMatch(/Bridge fee for USDT \(pool asset\) 777001: NOT SET/);
    const fees = { usdt: 1_000_000n, pdex: 6_000_000_000_000n };
    expect(summary({ ...surface, ready: true, missing: [] }, ok, pdex, { specVersion: 394, minSpecVersion: 393, fees, net: TESTNET }).ok).toBe(true); expect(open.lines[0]).toMatch(/spec 394: at or above/); expect(open.lines.join('\n')).toMatch(/an arrival mints asset 777001/);
    const other = mintMapping({ tokenContracts: reg(POOL, C1).tokenContracts, contractToAsset: [{ args: [{ evm: CHAIN }, C1], value: 6 }] }, { chainId: CHAIN, poolAssetId: POOL });
    const six = summary({ ...surface, ready: true }, other, pdex, { specVersion: 394, minSpecVersion: 393 });
    expect(six.ok).toBe(false); expect(six.lines.join('\n')).toMatch(/mints asset 6 on arrival, NOT 777001/);
    expect(summary({ ...surface, send: null }, ok, pdex, { specVersion: 392, minSpecVersion: 393 }).lines.join('\n')).toMatch(/BELOW[\s\S]*send is ABSENT/);
  });
});

describe('the whole check over a fake node serving the 393 fixture', () => {
  function fakeCall(o: { genesis?: string; c2a?: number | null } = {}) {
    const meta = decodeMetadata(fx.metadata), { registry, decorated } = meta, q = decorated.query;
    const store = new Map<string, string>();
    store.set(storageKey(entry(q, 'hyperFungibleToken', 'tokenContracts'), { Evm: CHAIN }, POOL), scale(registry.createType('Bytes', C1)));
    if (o.c2a !== null) store.set(storageKey(entry(q, 'hyperFungibleToken', 'contractToAsset'), { Evm: CHAIN }, C1), scale(registry.createType('u128', o.c2a ?? 6)));
    const calls: string[] = [];
    const call = async (method: string, params: any[] = []) => {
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
    expect(r.usdt.verdict).toBe('ok'); expect(r.file).toBe(join(tmp, 'metadata-393.json')); expect(existsSync(r.file!)).toBe(true);
    const saved = JSON.parse(readFileSync(r.file!, 'utf8'));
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

describe('the live 394 state from the CEO\'s run (2026-11-09), decoded with the 394 metadata', () => {
  const meta = decodeMetadata(fx394.metadata), { registry, decorated } = meta, q = decorated.query;
  const entryOf = (item: string) => { const [p, s] = item.split('.') as [string, string]; return entry(q, p[0]!.toLowerCase() + p.slice(1), s[0]!.toLowerCase() + s.slice(1)); };
  const decoded = live.entries.map((e) => ({ item: e.item, ...decodeEntry(registry, entryOf(e.item), storageKey(entryOf(e.item), ...e.args), e.value) }));
  const value = (item: string, i = 0) => decoded.filter((d) => d.item === item)[i]!.value;
  const CONTRACT_USDT = '0x48224cdca08dbeb1b388ad1d408584c23e33db3b', CONTRACT_PDEX = '0x9c02d7ee15a9f5fcf0a50c2c19e6bb81e1c00ec9';

  test('the 394 fixture is the testnet at spec 394: the gate opens and the send call is unchanged', () => {
    expect(fx394).toMatchObject({ specVersion: 394, transactionVersion: 3, genesisHash: TESTNET.genesisHash });
    const s = bridgeSurface(meta);
    expect(s).toMatchObject({ ready: true, missing: [], ismpParams: { BridgeFees: true, FeeCollector: true, Coprocessor: true } });
    expect(s.pallets).toMatchObject({ HyperFungibleToken: 72, IsmpParams: 73, TokenGateway: null, Hyperbridge: null });
    expect(s.send!.fields.map((f: { name: string; type: string }) => `${f.name}:${f.type}`).filter((f: string) => !f.startsWith('destination')))
      .toEqual(['asset_id:u128', 'recipient:Bytes', 'amount:u128', 'timeout:u64', 'relayer_fee:u128', 'call_data:Option<Bytes>']);
  });
  test('a storage key the script computes matches one built by hand from the hashers', () => {
    const tc = entry(q, 'hyperFungibleToken', 'tokenContracts');
    // Evm is variant 0, then the chain id as u32 little endian; the asset id is u128 little endian.
    const evmLe = `00${(11155111).toString(16).padStart(8, '0').match(/../g)!.reverse().join('')}`;
    expect(evmLe).toBe('00a736aa00');
    const id = `0x${(777001n).toString(16).padStart(32, '0').match(/../g)!.reverse().join('')}`;
    const cat = (h: string) => blake2AsHex(h, 128).slice(2) + h.slice(2);
    const byHand = xxhashAsHex('HyperFungibleToken', 128) + xxhashAsHex('TokenContracts', 128).slice(2) + cat(`0x${evmLe}`) + cat(id);
    expect(storageKey(tc, { Evm: CHAIN }, '777001')).toBe(byHand);
  });
  test('values decode as SCALE: the contract is 20 bytes behind its length prefix, ids and fees are little endian', () => {
    expect(value('HyperFungibleToken.TokenContracts', 0)).toBe(CONTRACT_PDEX);
    expect(value('HyperFungibleToken.TokenContracts', 1)).toBe(CONTRACT_USDT);
    expect(value('HyperFungibleToken.ContractToAsset', 0)).toBe(777001);
    expect(value('HyperFungibleToken.ContractToAsset', 1)).toBe(0);
    expect(value('IsmpParams.BridgeFees', 0)).toBe(6_000_000_000_000);
    expect(value('IsmpParams.BridgeFees', 1)).toBe(1_000_000);
    expect([value('HyperFungibleToken.Precisions', 0), value('HyperFungibleToken.Precisions', 1)]).toEqual([18, 6]);
    expect(value('IsmpParams.Coprocessor')).toEqual({ kusama: 4009 });
    expect(value('IsmpParams.FeeCollector')).toBe('esnDPLH736mkWfgPXdvz5tpb5Vqs2prstqMBbPY6FnCNFDAgR');
    expect(decoded.find((d) => d.item === 'HyperFungibleToken.ContractToAsset')!.args).toEqual([{ evm: CHAIN }, CONTRACT_USDT]);
  });
  test('the registrations map both ways for the pool asset and PDEX; the fees are 1 tUSDT and 6 PDEX', () => {
    const regs = { tokenContracts: decoded.filter((d) => d.item.endsWith('TokenContracts')), contractToAsset: decoded.filter((d) => d.item.endsWith('ContractToAsset')) };
    expect(mintMapping(regs, { chainId: CHAIN, poolAssetId: POOL })).toMatchObject({ verdict: 'ok', contract: CONTRACT_USDT, mintsTo: '777001' });
    expect(mintMapping(regs, { chainId: CHAIN, poolAssetId: NATIVE })).toMatchObject({ verdict: 'ok', contract: CONTRACT_PDEX, mintsTo: '0' });
    const fees = decoded.filter((d) => d.item === 'IsmpParams.BridgeFees');
    expect(bridgeFee(fees, { chainId: CHAIN, assetId: POOL })).toBe(1_000_000n);
    expect(bridgeFee(fees, { chainId: CHAIN, assetId: NATIVE })).toBe(6_000_000_000_000n);
    expect(bridgeFee(fees, { chainId: 1, assetId: POOL })).toBeNull();
    expect(bridgeFee(fees, { chainId: CHAIN, assetId: '6' })).toBeNull();
  });

  function liveCall(o: { drop?: string; replace?: [string, number, string] } = {}) {
    const store = new Map<string, string>();
    live.entries.forEach((e) => {
      const same = live.entries.filter((x) => x.item === e.item), i = same.indexOf(e);
      if (o.drop === `${e.item}#${i}`) return;
      const v = o.replace && o.replace[0] === e.item && o.replace[1] === i ? o.replace[2] : e.value;
      store.set(storageKey(entryOf(e.item), ...e.args), v);
    });
    return async (method: string, params: any[] = []) => {
      switch (method) {
        case 'chain_getBlockHash': return fx394.genesisHash;
        case 'chain_getFinalizedHead': return fx394.blockHash;
        case 'chain_getHeader': return { number: `0x${fx394.blockNumber.toString(16)}` };
        case 'state_getRuntimeVersion': return { specName: 'node', specVersion: 394, transactionVersion: 3 };
        case 'state_getMetadata': return fx394.metadata;
        case 'state_getKeysPaged': return [...store.keys()].filter((k) => k.startsWith(params[0]));
        case 'state_getStorage': return store.get(params[0]) ?? null;
        default: throw new Error(`unexpected ${method}`);
      }
    };
  }
  test('the whole check on the live values says READY, with both contracts and both fees', async () => {
    const log: string[] = [];
    const r = await run(liveCall(), { endpoint: 'wss://example', net: TESTNET, log: (s: string) => log.push(s) });
    expect(r.ok).toBe(true);
    expect(r.usdt).toMatchObject({ verdict: 'ok', contract: CONTRACT_USDT, mintsTo: '777001' });
    expect(r.pdex).toMatchObject({ verdict: 'ok', contract: CONTRACT_PDEX, mintsTo: '0' });
    const text = r.lines.join('\n');
    expect(text).toMatch(/USDT \(pool asset\) 777001: registered both ways \(contract 0x48224cdca08dbeb1b388ad1d408584c23e33db3b\); an arrival mints asset 777001/);
    expect(text).toMatch(/PDEX \(native\) 0: registered both ways \(contract 0x9c02d7ee15a9f5fcf0a50c2c19e6bb81e1c00ec9\)/);
    expect(text).toMatch(/Bridge fee for USDT \(pool asset\) 777001: 1 tUSDT \(1000000 base units\)/);
    expect(text).toMatch(/Bridge fee for PDEX \(native\) 0: 6 PDEX \(6000000000000 base units\)/);
    expect(text).not.toMatch(/does not map back|NOT READY/);
    expect(verdict(r.ok)).toMatch(/^\nREADY: /);
    expect(log.join('\n')).toMatch(/"value":"0x48224cdca08dbeb1b388ad1d408584c23e33db3b"/);
  });
  test('it still says NOT READY when the round trip fails: another asset, a missing entry, a missing fee', async () => {
    const mintsSix = await run(liveCall({ replace: ['HyperFungibleToken.ContractToAsset', 0, '0x06000000000000000000000000000000'] }), { endpoint: 'wss://example', net: TESTNET });
    expect(mintsSix.ok).toBe(false); expect(mintsSix.usdt).toMatchObject({ verdict: 'mintsOther', mintsTo: '6' });
    const noWayBack = await run(liveCall({ drop: 'HyperFungibleToken.ContractToAsset#0' }), { endpoint: 'wss://example', net: TESTNET });
    expect(noWayBack.ok).toBe(false); expect(noWayBack.usdt.verdict).toBe('oneWay');
    const noContract = await run(liveCall({ drop: 'HyperFungibleToken.TokenContracts#1' }), { endpoint: 'wss://example', net: TESTNET });
    expect(noContract.ok).toBe(false); expect(noContract.usdt.verdict).toBe('notRegistered');
    const swapped = await run(liveCall({ replace: ['HyperFungibleToken.TokenContracts', 1, '0x509c02d7ee15a9f5fcf0a50c2c19e6bb81e1c00ec9'] }), { endpoint: 'wss://example', net: TESTNET });
    expect(swapped.ok).toBe(false); expect(swapped.usdt).toMatchObject({ verdict: 'mintsOther', mintsTo: '0' });
    const noFee = await run(liveCall({ drop: 'IsmpParams.BridgeFees#1' }), { endpoint: 'wss://example', net: TESTNET });
    expect(noFee.ok).toBe(false); expect(noFee.lines.join('\n')).toMatch(/Bridge fee for USDT \(pool asset\) 777001: NOT SET/);
    expect(verdict(noFee.ok)).toMatch(/^\nNOT READY: /);
  });
});
