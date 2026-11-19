// Pure parts of scripts/spikes/bridge-394-check.mjs: what the runtime
// metadata says about the bridge (pallets, the IsmpParams fee storages, the
// HFT send call), decoding of storage entries, and which local asset an
// arrival from the tUSDT contract mints. Unit tested on the committed 393
// and 394 fixtures, the latter with the live storage values of the CEO's
// 2026-11-09 run (test/unit/bridge394Check.test.ts). Read-only: nothing here signs
// or submits; `run` only calls the JSON-RPC reads it is handed.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Metadata, TypeRegistry, expandMetadata } from '@polkadot/types';
import { compactStripLength, hexToU8a, u8aToHex } from '@polkadot/util';

/** @typedef {import('@polkadot/types').TypeRegistry} Registry */
/** @typedef {import('@polkadot/types').Metadata} MetadataLatest */
/** @typedef {import('@polkadot/types/types').CallFunction} CallFunction */
/** @typedef {import('@polkadot/types/primitive/types').StorageEntry} StorageEntry */
/** @typedef {import('@polkadot/types/metadata/decorate/types').DecoratedMeta} Decorated */
/** @typedef {Readonly<import('../../src/config/networks.ts').PolkadexNetworkConfig>} Net */
/** @typedef {{ registry: Registry, metadata: MetadataLatest, decorated: Decorated }} Meta */
/** A JSON-RPC read: the result is wire data, narrowed by the caller. @typedef {(method: string, params?: unknown[]) => Promise<unknown>} RpcCall */
/** One storage entry decoded to JSON. @typedef {{ args: unknown[], value: unknown }} Entry */
/** @typedef {{ name: string, type: string }} Field */
/** @typedef {{ pallet: string, call: string, fields: Field[], recipient: string | null, timeout: string | null }} Signature */
/** @typedef {{ poolAssetId: string, contract: string | null, mintsTo: string | null, registered: { contract: string, assetId: string }[], verdict: 'ok' | 'notRegistered' | 'mintsOther' | 'oneWay' }} Mapping */
/** @typedef {{ pallets: Record<string, number | null>, storage: Record<string, string[]>, ismpParams: Record<string, boolean>, missing: string[], ready: boolean, send: Signature | null, teleport: Signature | null }} Surface */
/** @typedef {{ usdt?: bigint | null | undefined, pdex?: bigint | null | undefined }} Fees */

export const PALLETS = ['Ismp', 'IsmpParams', 'HyperFungibleToken', 'TokenGateway', 'Hyperbridge'];
/** What the app's capability gate (src/bridge/polkadex.ts ready()) needs, by pallet and item. */
/** @type {readonly (readonly [kind: 'tx' | 'query', section: string, item: string, label: string])[]} */
export const REQUIRED = [['tx', 'hyperFungibleToken', 'send', 'HyperFungibleToken.send'],
  ['query', 'ismpParams', 'bridgeFees', 'IsmpParams.BridgeFees'], ['query', 'ismpParams', 'feeCollector', 'IsmpParams.FeeCollector'],
  ['query', 'ismpParams', 'coprocessor', 'IsmpParams.Coprocessor']];

/** @param {string} metadataHex @returns {Meta} */
export function decodeMetadata(metadataHex) {
  const registry = new TypeRegistry();
  const metadata = new Metadata(registry, /** @type {`0x${string}`} */ (metadataHex));
  registry.setMetadata(metadata);
  return { registry, metadata, decorated: expandMetadata(registry, metadata) };
}

/** @param {Registry} registry @param {Parameters<Registry['lookup']['getTypeDef']>[0]} id */
const typeOf = (registry, id) => registry.lookup.getTypeDef(id).type;
/**
 * A call's fields, with a struct argument (HFT send takes one `params`) opened up.
 * @param {Registry} registry @param {CallFunction} call @returns {Field[]}
 */
function callFields(registry, call) {
  const fields = call.meta.fields;
  const only = fields[0];
  if (fields.length === 1 && only) {
    const def = registry.lookup.getSiType(only.type).def;
    if (def.isComposite) return def.asComposite.fields.map((f) => ({ name: f.name.toString(), type: typeOf(registry, f.type) }));
  }
  return fields.map((f) => ({ name: f.name.toString(), type: typeOf(registry, f.type) }));
}
/** @param {Registry} registry @param {CallFunction | undefined} call @param {string} pallet @param {string} name @returns {Signature | null} */
function signature(registry, call, pallet, name) {
  if (!call) return null;
  const fields = callFields(registry, call);
  /** @param {RegExp} re */
  const find = (re) => fields.find((f) => re.test(f.name))?.type ?? null;
  return { pallet, call: name, fields, recipient: find(/^(recipient|to)$/), timeout: find(/^timeout$/) };
}

/**
 * The bridge surface of one runtime: pallets, fee storages, send signatures, and whether the app's gate would open.
 * @param {Meta} meta @returns {Surface}
 */
export function bridgeSurface({ registry, metadata, decorated }) {
  /** @type {Record<string, number | null>} */
  const pallets = Object.fromEntries(PALLETS.map((n) => [n, null]));
  /** @type {Record<string, string[]>} */
  const storage = {};
  for (const p of metadata.asLatest.pallets) {
    const name = p.name.toString();
    if (!(name in pallets)) continue;
    pallets[name] = p.index.toNumber();
    storage[name] = p.storage.isSome ? p.storage.unwrap().items.map((i) => i.name.toString()) : [];
  }
  const ismpParams = Object.fromEntries(['BridgeFees', 'FeeCollector', 'Coprocessor'].map((n) => [n, (storage.IsmpParams ?? []).includes(n)]));
  const missing = REQUIRED.filter(([kind, section, item]) => !decorated[kind][section]?.[item]).map(([, , , label]) => label);
  return {
    pallets, storage, ismpParams, missing, ready: missing.length === 0,
    send: signature(registry, decorated.tx.hyperFungibleToken?.send, 'HyperFungibleToken', 'send'),
    teleport: signature(registry, decorated.tx.tokenGateway?.teleport, 'TokenGateway', 'teleport'),
  };
}

/** @typedef {{ specName: string, specVersion: number, transactionVersion: number }} RuntimeVersion */
/** @typedef {{ block: { extrinsics: string[], header: { parentHash: string } } }} Block */

/**
 * The raw storage key of an entry (no length prefix), and the prefix that lists a map.
 * @param {StorageEntry} entry @param {unknown[]} args
 */
export const storageKey = (entry, ...args) => u8aToHex(compactStripLength(entry(...args))[1]);
/** @param {StorageEntry} entry */
export const storagePrefix = (entry) => u8aToHex(entry.keyPrefix());

/**
 * One storage entry as JSON: its key arguments (concat hashers) and its value
 * (null when absent). The value is SCALE as the node returns it, so it is
 * decoded from bytes: a hex string given to createType is read as the value
 * itself (Bytes keep their length prefix, integers are read big endian).
 * @param {Registry} registry @param {StorageEntry} entry @param {string} keyHex @param {string | null | undefined} valueHex
 * @returns {Entry}
 */
export function decodeEntry(registry, entry, keyHex, valueHex) {
  const key = registry.createType('StorageKey', keyHex);
  key.setMeta(entry.meta, entry.section, entry.method);
  const t = entry.meta.type, valueType = registry.createLookupType(t.isMap ? t.asMap.value : t.asPlain);
  return { args: key.args.map((a) => a.toJSON()), value: valueHex == null ? null : registry.createType(valueType, hexToU8a(valueHex)).toJSON() };
}

/**
 * The IsmpParams.BridgeFees entry for one asset to this chain, in local base units; null when not set.
 * @param {Entry[]} fees @param {{ chainId: number, assetId: string | number }} where @returns {bigint | null}
 */
export function bridgeFee(fees, { chainId, assetId }) {
  const hit = fees.find((e) => String(e.args[0]) === String(assetId) && destIs(e.args[1], chainId));
  return hit && hit.value !== null ? BigInt(/** @type {string | number} */ (hit.value)) : null;
}

/** @param {bigint} v @param {number} decimals */
const units = (v, decimals) => {
  const s = v.toString().padStart(decimals + 1, '0'), whole = s.slice(0, s.length - decimals), frac = s.slice(s.length - decimals).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
};

/** @param {unknown} d @param {number} chainId */
const destIs = (d, chainId) => !!d && typeof d === 'object' && Number(/** @type {Record<string, unknown>} */ (d).evm ?? /** @type {Record<string, unknown>} */ (d).Evm) === chainId;
/** @param {unknown} x */
const lower = (x) => String(x).toLowerCase();

/**
 * Which local asset an arrival mints, for the configured pool asset: the
 * Sepolia contract registered for `poolAssetId`, the asset that contract maps
 * back to, and every registration for this chain.
 *   ok             both directions agree on the pool asset
 *   notRegistered  no contract for the pool asset (arrivals cannot mint it)
 *   mintsOther     the pool asset's contract mints another asset on arrival
 *   oneWay         the contract is registered for the pool asset but not mapped back
 * @param {{ tokenContracts: Entry[], contractToAsset: Entry[] }} regs
 * @param {{ chainId: number, poolAssetId: string | number | null }} where
 * @returns {Mapping}
 */
export function mintMapping({ tokenContracts, contractToAsset }, { chainId, poolAssetId }) {
  const registered = contractToAsset.filter((e) => destIs(e.args[0], chainId)).map((e) => ({ contract: lower(e.args[1]), assetId: String(e.value) }));
  const forward = tokenContracts.find((e) => destIs(e.args[0], chainId) && String(e.args[1]) === String(poolAssetId));
  const contract = forward ? lower(forward.value) : null;
  const back = contract ? registered.find((r) => r.contract === contract) : undefined;
  const mintsTo = back ? back.assetId : null;
  const verdict = !contract ? 'notRegistered' : mintsTo === null ? 'oneWay' : mintsTo === String(poolAssetId) ? 'ok' : 'mintsOther';
  return { poolAssetId: String(poolAssetId), contract, mintsTo, registered, verdict };
}

/**
 * The verdict lines for the CEO and the exit decision: ready only when the
 * gate would open, the pool asset and PDEX map both ways and both have a
 * bridge fee set (the app refuses a route without one).
 * @param {Surface} surface @param {Mapping} usdt @param {Mapping} pdex
 * @param {{ specVersion: number, minSpecVersion: number | null, fees?: Fees, net?: Net | null }} info
 * @returns {{ lines: string[], ok: boolean }}
 */
export function summary(surface, usdt, pdex, { specVersion, minSpecVersion, fees = {}, net = null }) {
  /** @type {string[]} */
  const lines = [];
  lines.push(`Runtime spec ${specVersion}: ${minSpecVersion !== null && specVersion >= minSpecVersion ? 'at or above' : 'BELOW'} the app's minimum ${minSpecVersion}.`);
  lines.push(surface.ready ? 'Bridge storages and the send call are present: the app\'s capability gate would open.'
    : `The app's capability gate stays closed; missing: ${surface.missing.join(', ')}.`);
  /** @param {string} label @param {Mapping} m */
  const say = (label, m) => m.verdict === 'ok' ? `${label} ${m.poolAssetId}: registered both ways (contract ${m.contract}); an arrival mints asset ${m.mintsTo}.`
    : m.verdict === 'notRegistered' ? `${label} ${m.poolAssetId}: NOT registered for this chain; arrivals cannot mint it.`
      : m.verdict === 'oneWay' ? `${label} ${m.poolAssetId}: contract ${m.contract} is registered but does not map back; the app refuses this route.`
        : `${label} ${m.poolAssetId}: contract ${m.contract} mints asset ${m.mintsTo} on arrival, NOT ${m.poolAssetId}; the app refuses this route.`;
  lines.push(say('USDT (pool asset)', usdt));
  lines.push(say('PDEX (native)', pdex));
  /** @param {string} label @param {Mapping} m @param {bigint | null | undefined} v @param {{ decimals: number, symbol: string }} asset */
  const fee = (label, m, v, asset) => v == null ? `Bridge fee for ${label} ${m.poolAssetId}: NOT SET; the app refuses this route.`
    : `Bridge fee for ${label} ${m.poolAssetId}: ${units(v, asset.decimals)} ${asset.symbol} (${v} base units), taken on top of the amount sent from Polkadex.`;
  lines.push(fee('USDT (pool asset)', usdt, fees.usdt, net?.assets.USDT ?? { decimals: 0, symbol: 'units' }));
  lines.push(fee('PDEX (native)', pdex, fees.pdex, net?.assets.PDEX ?? { decimals: 0, symbol: 'units' }));
  const s = surface.send;
  lines.push(s ? `Send call: ${s.pallet}.${s.call}(${s.fields.map((f) => `${f.name}: ${f.type}`).join(', ')}); recipient ${s.recipient}, timeout ${s.timeout}.`
    : 'Send call: HyperFungibleToken.send is ABSENT.');
  if (s && s.recipient === 'Bytes') lines.push('The recipient is plain Bytes: the runtime does not check an Ethereum address length; the app checks 20 bytes.');
  return { lines, ok: surface.ready && usdt.verdict === 'ok' && pdex.verdict === 'ok' && fees.usdt != null && fees.pdex != null };
}

/** The last line the CEO reads. @param {boolean} ok */
export const verdict = (ok) => ok ? '\nREADY: the bridge can be tested on this runtime (the app still checks every route itself).'
  : '\nNOT READY: see the lines above. The bridge stays off in the app.';

/** @param {unknown} v */
const json = (v) => JSON.stringify(v, (_, x) => typeof x === 'bigint' ? x.toString() : x);

/** @param {RpcCall} call @param {StorageEntry} entry @param {string} at @param {number} limit @param {Registry} registry @returns {Promise<Entry[]>} */
async function entries(call, entry, at, limit, registry) {
  const keys = /** @type {string[] | null} */ (await call('state_getKeysPaged', [storagePrefix(entry), limit, null, at])) ?? [];
  /** @type {Entry[]} */
  const out = [];
  for (const k of keys) out.push(decodeEntry(registry, entry, k, /** @type {string | null} */ (await call('state_getStorage', [k, at]))));
  return out;
}
/** @param {RpcCall} call @param {StorageEntry | undefined} entry @param {string} at @param {Registry} registry */
async function plain(call, entry, at, registry) {
  if (!entry) return { present: false };
  const k = storageKey(entry);
  return { present: true, ...decodeEntry(registry, entry, k, /** @type {string | null} */ (await call('state_getStorage', [k, at]))) };
}

/**
 * The whole check over a JSON-RPC `call` (read-only methods only). With
 * `write`, saves the metadata fixture as metadata-<spec>.json in `out`, the
 * same format as fetch-metadata-393.mjs. Returns { ok, lines, file }.
 * @param {RpcCall} call
 * @param {{ endpoint: string, net: Net, write?: boolean, out?: string, maxBlocks?: number, samples?: number, log?: (line: string) => void }} opts
 */
export async function run(call, { endpoint, net, write = false, out, maxBlocks = 100, samples = 12, log = () => {} }) {
  const bridge = net.bridge, usdtAsset = net.assets.USDT;
  if (!bridge || !usdtAsset) throw new Error('This network has no bridge or no USDT asset configured; there is nothing to check.');
  const genesisHash = /** @type {string} */ (await call('chain_getBlockHash', [0]));
  const blockHash = /** @type {string} */ (await call('chain_getFinalizedHead', []));
  const header = /** @type {{ number: string }} */ (await call('chain_getHeader', [blockHash]));
  const blockNumber = parseInt(header.number, 16);
  const rv = /** @type {RuntimeVersion} */ (await call('state_getRuntimeVersion', [blockHash]));
  log(`Endpoint ${endpoint}, finalized #${blockNumber} ${blockHash}`);
  log(`Genesis ${genesisHash} ${genesisHash === net.genesisHash ? 'matches the app config' : `DIFFERS from the app config ${net.genesisHash}`}`);
  log(`Runtime ${rv.specName} spec ${rv.specVersion} (transaction version ${rv.transactionVersion})`);
  const metadataHex = /** @type {string} */ (await call('state_getMetadata', [blockHash]));
  const meta = decodeMetadata(metadataHex), { registry, decorated } = meta;
  const surface = bridgeSurface(meta);
  log(`Pallets: ${PALLETS.map((p) => `${p} ${surface.pallets[p] ?? 'ABSENT'}`).join(', ')}`);
  log(`IsmpParams storage: ${(surface.storage.IsmpParams ?? []).join(', ') || 'none'}`);
  log(`HyperFungibleToken storage: ${(surface.storage.HyperFungibleToken ?? []).join(', ') || 'none'}`);
  if (surface.pallets.TokenGateway !== null) log(`TokenGateway storage: ${(surface.storage.TokenGateway ?? []).join(', ') || 'none'}`);
  const q = decorated.query, limit = 100;
  log(`IsmpParams.FeeCollector: ${json(await plain(call, q.ismpParams?.feeCollector, blockHash, registry))}`);
  log(`IsmpParams.Coprocessor: ${json(await plain(call, q.ismpParams?.coprocessor, blockHash, registry))}`);
  const bridgeFees = q.ismpParams?.bridgeFees ? await entries(call, q.ismpParams.bridgeFees, blockHash, limit, registry) : [];
  if (q.ismpParams?.bridgeFees) log(`IsmpParams.BridgeFees: ${json(bridgeFees)}`);
  const hft = q.hyperFungibleToken ?? {};
  /** @param {string} name */
  const read = async (name) => hft[name] ? entries(call, hft[name], blockHash, limit, registry) : [];
  const tokenContracts = await read('tokenContracts'), contractToAsset = await read('contractToAsset');
  log(`HyperFungibleToken.TokenContracts: ${json(tokenContracts)}`);
  log(`HyperFungibleToken.ContractToAsset: ${json(contractToAsset)}`);
  log(`HyperFungibleToken.Precisions: ${json(await read('precisions'))}`);
  log(`HyperFungibleToken.NativeAssets: ${json(await read('nativeAssets'))}`);
  if (surface.teleport) log(`TokenGateway.teleport(${surface.teleport.fields.map((f) => `${f.name}: ${f.type}`).join(', ')})`);
  const chainId = bridge.chainId, regs = { tokenContracts, contractToAsset };
  const usdt = mintMapping(regs, { chainId, poolAssetId: usdtAsset.assetsPalletId });
  const pdex = mintMapping(regs, { chainId, poolAssetId: bridge.nativeAssetId });
  const fees = { usdt: bridgeFee(bridgeFees, { chainId, assetId: usdt.poolAssetId }), pdex: bridgeFee(bridgeFees, { chainId, assetId: pdex.poolAssetId }) };
  const result = summary(surface, usdt, pdex, { specVersion: rv.specVersion, minSpecVersion: net.minSpecVersion, fees, net });
  let file = null;
  if (write) {
    if (out === undefined) throw new Error('Refusing to write a fixture: no output directory was given.');
    if (genesisHash !== net.genesisHash) throw new Error('Refusing to write a fixture: the genesis is not the configured testnet.');
    /** @type {{ block: number, blockHash: string, index: number, specVersion: number, hex: string }[]} */
    const extrinsics = [];
    let hash = blockHash, n = blockNumber, walked = 0;
    while (walked < maxBlocks && n > 0 && extrinsics.length < samples) {
      const blk = /** @type {Block} */ (await call('chain_getBlock', [hash]));
      if (/** @type {RuntimeVersion} */ (await call('state_getRuntimeVersion', [hash])).specVersion !== rv.specVersion) break;
      blk.block.extrinsics.forEach((hex, index) => { if (extrinsics.length < samples) extrinsics.push({ block: n, blockHash: hash, index, specVersion: rv.specVersion, hex }); });
      hash = blk.block.header.parentHash; n -= 1; walked += 1;
    }
    const fixture = {
      note: 'Written by scripts/spikes/bridge-394-check.mjs --write. Test fixture; regenerate rather than edit.',
      network: 'testnet', endpoint, fetchedAt: new Date().toISOString(),
      specName: rv.specName, specVersion: rv.specVersion, transactionVersion: rv.transactionVersion,
      genesisHash, blockHash, blockNumber, metadata: metadataHex, metadataVersions: [14], metadataAtVersion: {}, extrinsics,
    };
    mkdirSync(out, { recursive: true });
    file = join(out, `metadata-${rv.specVersion}.json`);
    writeFileSync(file, JSON.stringify(fixture, null, 1) + '\n');
    log(`Wrote ${file}${rv.specVersion === 394 ? '' : ` (NOTE: the chain runs spec ${rv.specVersion}, not 394)`}`);
  }
  return { ...result, file, surface, usdt, pdex };
}
