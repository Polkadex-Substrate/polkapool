#!/usr/bin/env node
// Spike M0 S2 (LLD section 11): read the testnet 393 metadata, save the
// fixture the unit tests use, and answer the questions it can answer.
//
//   node scripts/spikes/fetch-metadata-393.mjs [--rpc <wss url>] [--out <dir>] [--blocks <n>]
//
// Writes test/fixtures/metadata-393.json in the same format as the explorer's
// scripts/fetch-metadata.mjs (state_getMetadata v14, v15 and v16 where
// offered, and real extrinsic samples from recent blocks of the same runtime),
// then prints:
//   - the genesis and spec check against this app's config;
//   - the pallets present: AssetConversion, Assets, PoolAssets and the
//     Hyperbridge family (Ismp, IsmpGrandpa, Hyperbridge, TokenGateway,
//     HyperFungibleToken): question U1;
//   - the AssetConversion and HyperFungibleToken error lists;
//   - the Ismp events (question Q-T2) and the storage names the app reads;
//   - a live quote for 10 PDEX -> tUSDT through the raw runtime API call.
//
// Read-only: JSON-RPC reads only, no keys, nothing is submitted.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Metadata, TypeRegistry } from '@polkadot/types';
import { rpcClient, byteAt, hexToBytes, bytesToHex, readCompact, u32le, TESTNET_RPC, TESTNET_GENESIS, TESTNET_SPEC } from './rpc.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
/** @param {string} name @param {string} fallback */
const opt = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    const value = args[i + 1];
    return i >= 0 && value ? value : fallback;
};
const URL_ = opt('rpc', TESTNET_RPC);
const OUT = resolve(opt('out', join(ROOT, 'test', 'fixtures')));
const MAX_WALK = Number(opt('blocks', '300'));
const SAMPLES = 12;

const PALLETS_OF_INTEREST = ['AssetConversion', 'AssetConversionTxPayment', 'Assets', 'PoolAssets', 'Utility', 'Ismp', 'IsmpGrandpa', 'Hyperbridge', 'TokenGateway', 'HyperFungibleToken', 'IsmpParams'];

/**
 * @typedef {import('@polkadot/types').TypeRegistry} Registry
 * @typedef {{ specName: string, specVersion: number, implVersion: number, transactionVersion: number }} RuntimeVersion
 * @typedef {{ block: { extrinsics: string[], header: { parentHash: string } } }} Block
 */

/** @param {Registry} registry @param {Parameters<Registry['lookup']['getSiType']>[0]} typeId */
function variantNames(registry, typeId) {
    return registry.lookup.getSiType(typeId).def.asVariant.variants.map((v) => v.name.toString());
}

/** @param {string} hex @returns {{ version: number, kind: 'signed' | 'general' | 'bare' }} */
function classify(hex) {
    const u8a = hexToBytes(hex);
    const [off] = readCompact(u8a);
    const byte = byteAt(u8a, off);
    const flags = byte & 0xc0;
    return { version: byte & 0x3f, kind: flags === 0x80 ? 'signed' : flags === 0x40 ? 'general' : 'bare' };
}

async function main() {
    console.log(`[S2] ${URL_}`);
    const { call, close } = rpcClient(URL_);
    try {
        const genesisHash = /** @type {string} */ (await call('chain_getBlockHash', [0]));
        const blockHash = /** @type {string} */ (await call('chain_getFinalizedHead'));
        const header = /** @type {{ number: string }} */ (await call('chain_getHeader', [blockHash]));
        const blockNumber = parseInt(header.number, 16);
        const rv = /** @type {RuntimeVersion} */ (await call('state_getRuntimeVersion', [blockHash]));
        console.log(`  finalized #${blockNumber} ${blockHash}`);
        console.log(`  ${rv.specName} spec ${rv.specVersion} impl ${rv.implVersion} tx ${rv.transactionVersion}`);
        console.log(`  genesis ${genesisHash} ${genesisHash === TESTNET_GENESIS ? 'MATCHES the app config' : 'DIFFERS from the app config ' + TESTNET_GENESIS}`);
        if (rv.specVersion !== TESTNET_SPEC) console.log(`  NOTE: the app is configured for spec ${TESTNET_SPEC}; the chain runs ${rv.specVersion}.`);

        const metadata = /** @type {string} */ (await call('state_getMetadata', [blockHash]));
        let versions = [14];
        try {
            const u8a = hexToBytes(/** @type {string} */ (await call('state_call', ['Metadata_metadata_versions', '0x', blockHash])));
            const [off, len] = readCompact(u8a);
            versions = [];
            for (let i = 0; i < len; i++) { const p = off + i * 4; versions.push(byteAt(u8a, p) | (byteAt(u8a, p + 1) << 8) | (byteAt(u8a, p + 2) << 16) | (byteAt(u8a, p + 3) << 24)); }
        } catch { /* v14 only */ }
        /** @type {Record<number, string>} */
        const atVersion = {};
        for (const v of versions.filter((x) => x >= 15)) {
            const u8a = hexToBytes(/** @type {string} */ (await call('state_call', ['Metadata_metadata_at_version', u32le(v), blockHash])));
            if (u8a[0] !== 1) continue;
            const [off, len] = readCompact(u8a, 1);
            atVersion[v] = bytesToHex(u8a.subarray(1 + off, 1 + off + len));
        }
        console.log(`  metadata versions offered: ${versions.join(', ')}`);

        /** @type {{ block: number, blockHash: string, index: number, specVersion: number, format: string, hex: string }[]} */
        const extrinsics = [];
        /** @type {Record<string, number>} */
        const have = { 'v4-signed': 0, 'v5-general': 0, 'v5-bare': 0 };
        /** @type {Record<number, { total: number, bare: number, signed: number, general: number }>} */
        const seenFormats = {};
        let hash = blockHash, n = blockNumber, walked = 0;
        while (walked < MAX_WALK && n > 0) {
            const blk = /** @type {Block} */ (await call('chain_getBlock', [hash]));
            const v = /** @type {RuntimeVersion} */ (await call('state_getRuntimeVersion', [hash])).specVersion;
            if (v !== rv.specVersion) break;
            blk.block.extrinsics.forEach((/** @type {string} */ hex, /** @type {number} */ index) => {
                const { version, kind } = classify(hex);
                const e = seenFormats[version] || (seenFormats[version] = { total: 0, bare: 0, signed: 0, general: 0 });
                e.total += 1; e[kind] += 1;
                const label = version === 4 && kind === 'signed' ? 'v4-signed' : version === 5 && kind === 'general' ? 'v5-general' : version === 5 && kind === 'bare' ? 'v5-bare' : null;
                if (label && (have[label] ?? 0) < SAMPLES) { have[label] = (have[label] ?? 0) + 1; extrinsics.push({ block: n, blockHash: hash, index, specVersion: v, format: label, hex }); }
            });
            if ((have['v4-signed'] ?? 0) >= SAMPLES && (have['v5-bare'] ?? 0) >= SAMPLES) break;
            hash = blk.block.header.parentHash; n -= 1; walked += 1;
        }
        console.log(`  extrinsic samples: ${extrinsics.length} from ${walked} block(s); seenFormats=${JSON.stringify(seenFormats)}`);

        const out = {
            note: 'Written by scripts/spikes/fetch-metadata-393.mjs. Test fixture; regenerate rather than edit.',
            network: 'testnet', endpoint: URL_, fetchedAt: new Date().toISOString(),
            specName: rv.specName, specVersion: rv.specVersion, transactionVersion: rv.transactionVersion,
            genesisHash, blockHash, blockNumber,
            metadata, metadataVersions: versions, metadataAtVersion: atVersion, extrinsics,
        };
        mkdirSync(OUT, { recursive: true });
        const file = join(OUT, `metadata-${rv.specVersion}.json`);
        writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
        console.log(`  wrote ${file}`);

        const registry = new TypeRegistry();
        const md = new Metadata(registry, /** @type {`0x${string}`} */ (metadata));
        registry.setMetadata(md);
        const pallets = md.asLatest.pallets;
        console.log('\n[U1] pallets of interest (name: index, or ABSENT):');
        for (const name of PALLETS_OF_INTEREST) {
            const p = pallets.find((x) => x.name.toString() === name);
            console.log(`  ${name}: ${p ? p.index.toNumber() : 'ABSENT'}`);
        }
        /** @param {string} name @param {'errors' | 'events' | 'storage'} part */
        const show = (name, part) => {
            const p = pallets.find((x) => x.name.toString() === name);
            if (!p || p[part].isNone) return console.log(`  ${name} ${part}: none`);
            if (part === 'storage') return console.log(`  ${name} storage: ${p.storage.unwrap().items.map((i) => i.name.toString()).join(', ')}`);
            console.log(`  ${name} ${part}: ${variantNames(registry, p[part].unwrap().type).join(', ')}`);
        };
        console.log('\n[errors]');
        show('AssetConversion', 'errors');
        show('HyperFungibleToken', 'errors');
        console.log('\n[events] (Q-T2: which Ismp event carries the commitment on arrival)');
        show('AssetConversion', 'events');
        show('Ismp', 'events');
        show('HyperFungibleToken', 'events');
        console.log('\n[storage the app reads]');
        show('AssetConversion', 'storage');
        show('Assets', 'storage');
        show('PoolAssets', 'storage');
        show('HyperFungibleToken', 'storage');
        console.log(`\n[extensions] ${registry.signedExtensions.join(', ')}`);

        // Live quote, the testnet note's exact bytes: 10 PDEX (Native) -> tUSDT (WithId 777001), include_fee = true.
        const args10 = '0x00' + '0129db0b00000000000000000000000000' + '00a0724e180900000000000000000000' + '01';
        const res = /** @type {string} */ (await call('state_call', ['AssetConversionApi_quote_price_exact_tokens_for_tokens', args10, blockHash]));
        const u8a = hexToBytes(res);
        let quote = 'None (no pool or no liquidity)';
        if (u8a[0] === 1 && u8a.length === 17) {
            let v = 0n;
            for (let i = 16; i >= 1; i--) v = (v << 8n) | BigInt(byteAt(u8a, i));
            quote = `${v} base units = ${Number(v) / 1e6} tUSDT`;
        }
        console.log(`\n[quote] 10 PDEX -> tUSDT at #${blockNumber}: ${res} = ${quote}`);
        console.log('\nDone. Next: npm test (the fixture tests run on the new file), then node --experimental-strip-types scripts/spikes/live-quote-check.mjs');
    } finally {
        close();
    }
}

main().catch((e) => { console.error(`FAILED: ${e instanceof Error ? e.message : String(e)}`); process.exit(1); });
