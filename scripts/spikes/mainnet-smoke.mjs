#!/usr/bin/env node
// Read-only smoke of a Polkadex network with the app's own code (test gap 6), for the mainnet
// before its config is filled in, and again before that config is released:
//
//   node --experimental-strip-types scripts/spikes/mainnet-smoke.mjs [--network polkadex|polkadex-testnet] [--rpc <wss url>] [--cross-check <wss url>] [--write] [--out <dir>]
//
// Against the network's config in src/config/networks.ts it reads the genesis, the runtime
// version, its transaction extensions (each one must be signable) and the constants the pool
// maths hard-codes. When the config has no required null left it also runs the app's chain
// session: the start-up self-check, the runtime quote against the local formula both ways and
// for exact out, a fee estimate, the built call decoded back to the reviewed arguments, and each
// cross-check endpoint at a shared final block. One line per check (ok, FAILED, or NOT SET with
// what the chain says), then READY or NOT READY. With --write it also saves
// test/fixtures/metadata-<network>-<spec>.json (v14, v15 and v16 metadata), for the mainnet
// fixture tests. JSON-RPC reads only. No keys, nothing is signed or sent. Exit 0 = READY.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expandMetadata, GenericExtrinsic, Metadata, TypeRegistry } from '@polkadot/types';
import { hexToU8a, u8aToHex } from '@polkadot/util';
import { decodeAddress } from '@polkadot/util-crypto';
import { allExtensions } from '@polkadot/types/extrinsic/signedExtensions';
import { rpcClient, hexToBytes, readCompact } from './rpc.mjs';
import { getNetwork, parseNetworkId } from '../../src/config/networks.ts';
import { requiredNulls, validateConfig } from '../../src/config/validate.ts';
import { installPolkadotFixes, unsignableExtensions } from '../../src/chain/txExtensions.ts';
import { LIBRARY_EXTENSIONS } from '../../src/chain/submit.ts';
import { browserDeps, connectPolkadex } from '../../src/chain/client.ts';
import { browserSessionDeps, createChainSession, runtimeConstantProblems } from '../../src/chain/swapSession.ts';
import { planSwap } from '../../src/chain/swapTx.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
/** @param {string} name @returns {string | undefined} */
const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const id = parseNetworkId(opt('network') ?? 'polkadex');
if (!id) { console.error('--network must be polkadex or polkadex-testnet'); process.exit(2); }
const base = getNetwork(id);
const rpc = opt('rpc') ?? base.rpc.endpoints[0] ?? '';
const crossCheck = opt('cross-check');
const net = { ...base, rpc: { ...base.rpc, endpoints: [rpc], ...(crossCheck ? { crossCheck: [crossCheck] } : {}) } };

/** @type {string[]} */
const lines = [];
let ready = true;
/** @param {'ok' | 'FAILED' | 'NOT SET'} result @param {string} what */
const line = (result, what) => { if (result !== 'ok') ready = false; lines.push(`${result.padEnd(8)}${what}`); };
/** @param {string} what @param {unknown} chain @param {unknown} config */
const pinned = (what, chain, config) => {
  if (config === null) line('NOT SET', `${what}: the config is null, the chain says ${String(chain)}`);
  else line(String(config).toLowerCase() === String(chain).toLowerCase() ? 'ok' : 'FAILED', `${what}: config ${String(config)}, chain ${String(chain)}`);
};

const deadline = setTimeout(() => { console.error('The smoke did not finish in 120 seconds.'); process.exit(1); }, 120_000);
const { call, close } = rpcClient(rpc);
/** @type {import('../../src/chain/swapSession.ts').ChainSession | undefined} */
let session;
try {
  // 1. Raw reads, whatever the config holds.
  const genesis = /** @type {string} */ (await call('chain_getBlockHash', [0]));
  const finalized = /** @type {string} */ (await call('chain_getFinalizedHead', []));
  const blockNumber = parseInt(/** @type {{ number: string }} */ (await call('chain_getHeader', [finalized])).number, 16);
  const rv = /** @type {{ specName: string, specVersion: number, transactionVersion: number }} */ (await call('state_getRuntimeVersion', [finalized]));
  const metadataHex = /** @type {string} */ (await call('state_getMetadata', [finalized]));
  console.log(`Network ${id}, endpoint ${rpc}, finalized #${blockNumber}, runtime ${rv.specName} ${rv.specVersion} (transaction version ${rv.transactionVersion})`);
  pinned('genesis', genesis, net.genesisHash);
  if (net.minSpecVersion === null) line('NOT SET', `minimum spec: the config is null, the chain runs ${rv.specVersion}`);
  else line(rv.specVersion >= net.minSpecVersion ? 'ok' : 'FAILED', `runtime ${rv.specVersion}, the config needs at least ${net.minSpecVersion}`);
  installPolkadotFixes({ TypeRegistry, GenericExtrinsic });
  const registry = new TypeRegistry();
  const metadata = new Metadata(registry, /** @type {`0x${string}`} */ (metadataHex));
  registry.setMetadata(metadata);
  const unknown = unsignableExtensions(registry, LIBRARY_EXTENSIONS, allExtensions);
  line(unknown.length ? 'FAILED' : 'ok', `transaction extensions: ${registry.signedExtensions.join(', ')}${unknown.length ? `; not signable: ${unknown.join(', ')}` : ''}`);
  const constants = runtimeConstantProblems({ consts: expandMetadata(registry, metadata).consts }, net.assets.PDEX.minBalance);
  line(constants.length ? 'FAILED' : 'ok', `pool maths constants${constants.length ? `: ${constants.join('; ')}` : ''}`);
  // The session needs every required value but the status keys, which only new swaps wait for.
  // Check the shipped settings, not the temporary RPC addresses used for this probe.
  const problems = validateConfig(base);
  for (const problem of problems) line('FAILED', `config ${problem}`);
  const missing = requiredNulls(base).filter((m) => m !== 'genesisHash' && m !== 'minSpecVersion');
  for (const m of missing) line('NOT SET', `config ${m} is null`);
  const needed = missing.filter((m) => m !== 'status.publicKeys');
  if (args.includes('--write')) {
    const out = resolve(opt('out') ?? join(ROOT, 'test', 'fixtures'));
    /** @type {Record<string, string>} */
    const metadataAtVersion = {};
    for (const v of [15, 16]) {
      const raw = hexToBytes(/** @type {string} */ (await call('state_call', ['Metadata_metadata_at_version', `0x${v.toString(16).padStart(2, '0')}000000`, finalized])));
      if (raw[0] !== 1) continue;
      const [off] = readCompact(raw, 1);
      metadataAtVersion[String(v)] = `0x${Buffer.from(raw.subarray(1 + off)).toString('hex')}`;
    }
    const facts = await chainFacts(expandMetadata(registry, metadata).query, registry, finalized);
    const label = id === 'polkadex' ? 'mainnet' : 'testnet';
    const file = join(out, `metadata-${label}-${rv.specVersion}.json`);
    mkdirSync(out, { recursive: true });
    writeFileSync(file, JSON.stringify({
      note: 'Written by scripts/spikes/mainnet-smoke.mjs --write. Test fixture; regenerate rather than edit.',
      network: label, endpoint: rpc, fetchedAt: new Date().toISOString(), specName: rv.specName, specVersion: rv.specVersion,
      transactionVersion: rv.transactionVersion, genesisHash: genesis, blockHash: finalized, blockNumber, metadata: metadataHex,
      metadataVersions: [14, ...Object.keys(metadataAtVersion).map(Number)], metadataAtVersion, ...facts,
    }, null, 1) + '\n');
    console.log(`Wrote ${file}`);
  }
  // 2. The app's own session, once the config can run it.
  if (problems.length === 0 && net.genesisHash !== null && needed.length === 0) {
    const client = await connectPolkadex(net, browserDeps());
    session = createChainSession(client, browserSessionDeps());
    await sessionChecks(session, client.api());
  } else line('NOT SET', 'the session checks (self-check, quotes, fee, call, cross-check) wait for the values above');
} catch (e) {
  line('FAILED', `stopped: ${e instanceof Error ? e.message : String(e)}`);
} finally {
  close();
  await session?.close();
  clearTimeout(deadline);
}
for (const l of lines) console.log(l);
console.log(ready ? 'READY' : 'NOT READY');
console.log('Read-only check complete. Nothing was signed or sent.');
process.exitCode = ready ? 0 : 1;

/**
 * What the config tests pin against: every asset (id, symbol, decimals, minimum, sufficient,
 * status) and every pool (pair and share token) at the block read.
 * @param {any} q the decorated storage
 * @param {TypeRegistry} registry
 * @param {string} at
 */
async function chainFacts(q, registry, at) {
  /**
   * The entries of a one-key map with a concat hasher: the decoded key (null for a key today's types cannot
   * read, such as a pool written before the asset kind changed), the value, and the key's own bytes.
   * @param {any} entry @returns {Promise<Array<[any, any, string]>>}
   */
  const entries = async (entry) => {
    const map = entry.meta.type.asMap;
    const keyType = registry.createLookupType(map.key), valueType = registry.createLookupType(map.value);
    const skip = 32 + ({ Blake2_128Concat: 16, Twox64Concat: 8, Identity: 0 })[/** @type {'Identity'} */ (map.hashers[0].type)];
    const keys = /** @type {string[]} */ (await call('state_getKeysPaged', [u8aToHex(entry.keyPrefix()), 1000, null, at]));
    return Promise.all(keys.map(async (k) => {
      const raw = hexToU8a(k).subarray(skip);
      let key = null;
      try { key = registry.createType(keyType, raw); } catch { /* kept as raw bytes below */ }
      return /** @type {[any, any, string]} */ ([key, registry.createType(valueType, await call('state_getStorage', [k, at])), u8aToHex(raw)]);
    }));
  };
  const named = new Map((await entries(q.assets.metadata)).map(([k, m]) => [k.toString(), m]));
  const assets = (await entries(q.assets.asset)).map(([k, d]) => ({ id: k.toString(), symbol: named.get(k.toString())?.symbol.toUtf8() ?? null,
    decimals: named.get(k.toString())?.decimals.toNumber() ?? null, minBalance: d.minBalance.toString(), isSufficient: d.isSufficient.isTrue, status: d.status.type }));
  const pools = (await entries(q.assetConversion.pools)).map(([k, v, raw]) => ({
    pair: k ? [...k].map((a) => (a.isNative ? 'Native' : a.asWithId.toString())) : null, ...(k ? {} : { unreadKey: raw }), lpToken: v.lpToken.toString() }));
  /** @param {{ id?: string, lpToken?: string }} a @param {{ id?: string, lpToken?: string }} b */
  const byId = (a, b) => (BigInt(a.id ?? a.lpToken ?? 0) < BigInt(b.id ?? b.lpToken ?? 0) ? -1 : 1);
  return { assets: assets.sort(byId), pools: pools.sort(byId) };
}

/**
 * The checks only a filled config can run, through the session the screens use.
 * @param {import('../../src/chain/swapSession.ts').ChainSession} session
 * @param {any} api
 */
async function sessionChecks(session, api) {
  const self = await session.selfCheck();
  line(self.length ? 'FAILED' : 'ok', `start-up self-check${self.length ? `: ${self.join('; ')}` : ''}`);
  const usdt = /** @type {NonNullable<typeof net.assets.USDT>} */ (net.assets.USDT);
  const head = await new Promise((res) => { const off = session.subscribeHeads((h) => { off(); res(h); }); });
  const asks = /** @type {const} */ ([
    ['exact in, PDEX to USDT', { kind: 'exactIn', from: net.assets.PDEX.kind, to: usdt.kind, amount: 10n ** BigInt(net.assets.PDEX.decimals) }],
    ['exact in, USDT to PDEX', { kind: 'exactIn', from: usdt.kind, to: net.assets.PDEX.kind, amount: 10n ** BigInt(usdt.decimals) }],
    ['exact out, PDEX for USDT', { kind: 'exactOut', from: usdt.kind, to: net.assets.PDEX.kind, amount: 10n ** BigInt(net.assets.PDEX.decimals) }],
  ]);
  for (const [what, ask] of asks) {
    const q = await session.quote(ask, /** @type {any} */ (head));
    if (typeof q === 'string') { line('FAILED', `runtime quote, ${what}: ${q}`); continue; }
    line(q.consistency === 'match' ? 'ok' : 'FAILED', `runtime quote, ${what}: ${q.amountIn} in, ${q.amountOut} out, the local formula ${q.consistency === 'match' ? 'agrees' : 'differs'}`);
    if (what !== 'exact in, PDEX to USDT') continue;
    const sendTo = /** @type {string} */ (net.pool.account);
    const plan = planSwap(q, { protectionBps: net.limits.protectionDefaultBps, sendTo }, net.limits);
    const fee = await session.estimateFee(plan, sendTo);
    line(fee > 0n ? 'ok' : 'FAILED', `fee estimate for the swap: ${fee}`);
    const call = api.registry.createType('Call', session.describe(plan).callHex);
    const camel = (/** @type {string} */ n) => n.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    /** @type {Record<string, any>} */
    const a = Object.fromEntries(call.meta.args.map((/** @type {any} */ m, /** @type {number} */ i) => [camel(m.name.toString()), call.args[i]]));
    const key = (/** @type {string} */ address) => u8aToHex(decodeAddress(address));
    const same = `${call.section}.${call.method}` === 'assetConversion.swapExactTokensForTokens' && JSON.stringify(a.path.toJSON()) === JSON.stringify(api.registry.createType(a.path.toRawType(), plan.path).toJSON())
      && a.amountIn.toString() === String(plan.amountIn) && a.amountOutMin.toString() === String(plan.amountOutMin) && key(a.sendTo.toString()) === key(sendTo) && a.keepAlive.isTrue === plan.keepAlive;
    line(same ? 'ok' : 'FAILED', `the built call decodes to the reviewed arguments: ${call.section}.${call.method} ${JSON.stringify(call.toHuman().args)}`);
  }
  const cap = net.limits.singleSourceSwapCapUsdt;
  if (net.rpc.crossCheck.length === 0) {
    line('ok', cap === null ? 'no cross-check endpoint, none needed on this network' : 'no cross-check endpoint, single-source swap cap applies');
    return;
  }
  const cc = await session.crossCheck();
  line(cc.result === 'match' ? 'ok' : 'FAILED', `cross-check at a shared final block: ${cc.result}, ${cc.agreeing} of ${net.rpc.crossCheck.length} endpoint(s) agree${cc.excluded.length ? `, excluded ${cc.excluded.map((e) => `${e.endpoint} (${e.why})`).join(', ')}` : ''}`);
}
