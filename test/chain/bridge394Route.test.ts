// The app's own bridge route and send encoding against runtime 394: a real
// ApiPromise decodes the recorded 394 metadata and the raw storage values of
// the CEO's live run (test/fixtures/storage-394.json). Storage keys are built
// here by hand from the hashers, so a key the app encodes wrongly is not
// found. Only the provider is fake; nothing is signed or sent.
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, test } from 'vitest';
import { ApiPromise } from '@polkadot/api';
import { blake2AsHex, xxhashAsHex } from '@polkadot/util-crypto';
import { createBridgeChain, type MovePlan } from '../../src/bridge/polkadex.ts';
import type { PolkadexClient } from '../../src/chain/client.ts';
import { grantCall } from '../../scripts/faucet/chain.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';

type Fixture = { genesisHash: string; metadata: string; specVersion: number };
const fx394 = JSON.parse(readFileSync(new URL('../fixtures/metadata-394.json', import.meta.url), 'utf8')) as Fixture;
const fx393 = JSON.parse(readFileSync(new URL('../fixtures/metadata-393.json', import.meta.url), 'utf8')) as Fixture;
const live = JSON.parse(readFileSync(new URL('../fixtures/storage-394.json', import.meta.url), 'utf8')) as { entries: { item: string; args: unknown[]; value: string }[] };

const USDT_CONTRACT = '0x48224cdca08dbeb1b388ad1d408584c23e33db3b', PDEX_CONTRACT = '0x9c02d7ee15a9f5fcf0a50c2c19e6bb81e1c00ec9';
const COLLECTOR = 'esnDPLH736mkWfgPXdvz5tpb5Vqs2prstqMBbPY6FnCNFDAgR';
const RECIPIENT = '0x1234567890abcdef1234567890abcdef12345678';

// SCALE by hand: little endian integers, compact length, the Evm variant (index 0).
const le = (v: bigint, bytes: number) => v.toString(16).padStart(bytes * 2, '0').match(/../g)!.reverse().join('');
const u128 = (v: bigint | string) => le(BigInt(v), 16);
const evm = (chainId: number) => `00${le(BigInt(chainId), 4)}`;
const bytes = (hex: string) => { const h = hex.slice(2); if (h.length / 2 >= 64) throw new Error('short compact only'); return le(BigInt((h.length / 2) * 4), 1) + h; };
const keyArg = (a: unknown): string => typeof a === 'string' && /^\d+$/.test(a) ? u128(a)
  : typeof a === 'string' ? bytes(a) : evm((a as { Evm: number }).Evm);
const cat = (h: string) => blake2AsHex(`0x${h}`, 128).slice(2) + h;
const key = (item: string, args: readonly unknown[]) => {
  const [pallet, name] = item.split('.') as [string, string];
  return xxhashAsHex(pallet, 128) + xxhashAsHex(name, 128).slice(2) + args.map((a) => cat(keyArg(a))).join('');
};
// The pool asset's metadata (Assets.Metadata, ValueQuery): not part of the
// live run; the pool token's decimals (6) from the app config, the rest empty.
// deposit u128, name and symbol empty Bytes, decimals u8, is_frozen false.
const usdtMetadata = `0x${u128(0n)}0000${le(BigInt(TESTNET.assets.USDT!.decimals), 1)}00`;

const header = { parentHash: `0x${'11'.repeat(32)}`, number: '0x64', stateRoot: `0x${'22'.repeat(32)}`, extrinsicsRoot: `0x${'33'.repeat(32)}`, digest: { logs: [] } };
interface Store { set(item: string, args: readonly unknown[], value: string | null): void }
/** A provider answering from the fixture and a store of raw storage values; unknown keys are absent. */
function fakeProvider(fx: Fixture) {
  const store = new Map<string, string>();
  const runtime = { specName: 'node', implName: 'node', specVersion: fx.specVersion, implVersion: 1, authoringVersion: 1, transactionVersion: 3, stateVersion: 1, apis: [['0x37e397fc7c91f5e4', 1]] };
  const answer = (method: string, params: any[]): unknown => {
    switch (method) {
      case 'rpc_methods': return { methods: [] };
      case 'chain_getBlockHash': return fx.genesisHash;
      case 'state_getRuntimeVersion': return runtime;
      case 'system_chain': return 'Polkadex Testnet';
      case 'system_properties': return { ss58Format: 88, tokenDecimals: 12, tokenSymbol: 'PDEX' };
      case 'state_getMetadata': return fx.metadata;
      case 'chain_getHeader': return header;
      case 'chain_getFinalizedHead': return `0x${'44'.repeat(32)}`;
      case 'state_getStorage': return store.get(String(params[0]).toLowerCase()) ?? null;
      case 'state_queryStorageAt': return [{ block: params[1] ?? `0x${'44'.repeat(32)}`, changes: (params[0] as string[]).map((k) => [k, store.get(k.toLowerCase()) ?? null]) }];
      default: throw new Error(`Unexpected RPC ${method}`);
    }
  };
  const provider = {
    isClonable: false, hasSubscriptions: true, isConnected: true, stats: undefined,
    clone() { throw new Error('clone'); }, connect: async () => {}, disconnect: async () => {},
    on(type: string, cb: () => void) { if (type === 'connected') queueMicrotask(cb); return () => {}; },
    send: async (method: string, params: any[]) => answer(method, params),
    subscribe: async (_type: string, method: string, _params: unknown[], cb: (e: null, v: unknown) => void) => {
      if (method !== 'state_subscribeRuntimeVersion') throw new Error(`Unexpected subscription ${method}`);
      queueMicrotask(() => cb(null, runtime)); return 'runtime';
    },
    unsubscribe: async () => true,
  };
  const set: Store['set'] = (item, args, value) => { const k = key(item, args); if (value === null) store.delete(k); else store.set(k, value); };
  return { provider, set };
}
const apis: ApiPromise[] = [];
afterAll(async () => { for (const a of apis) await a.disconnect(); });
async function connect(fx: Fixture, withLive = true) {
  const f = fakeProvider(fx);
  if (withLive) for (const e of live.entries) f.set(e.item, e.args, e.value);
  f.set('Assets.Metadata', [TESTNET.assets.USDT!.assetsPalletId!], usdtMetadata);
  const api = await ApiPromise.create({ provider: f.provider as never, noInitWarn: true, throwOnConnect: true });
  apis.push(api);
  const client = { api: () => api, network: TESTNET, state: () => 'connected' } as unknown as PolkadexClient;
  return { api, chain: createBridgeChain(client), set: f.set };
}

describe('the app reads the live 394 registrations through polkadot.js', () => {
  test('the pool USDT route: the 20-byte contract behind its length prefix, maps back to 777001, fee 1 tUSDT, decimals 6 and 6', async () => {
    const { chain } = await connect(fx394);
    expect(chain.ready()).toBe(true);
    expect(await chain.route('USDT')).toEqual({ asset: 'USDT', assetId: '777001', contract: USDT_CONTRACT, localDecimals: 6, evmDecimals: 6,
      tokenFee: 1_000_000n, collector: COLLECTOR, spec: 394 });
  });
  test('the PDEX route: its own contract, maps back to 0, fee 6 PDEX, 12 decimals here and 18 on Ethereum', async () => {
    const { chain } = await connect(fx394);
    expect(await chain.route('PDEX')).toEqual({ asset: 'PDEX', assetId: '0', contract: PDEX_CONTRACT, localDecimals: 12, evmDecimals: 18,
      tokenFee: 6_000_000_000_000n, collector: COLLECTOR, spec: 394 });
  });
  test('the round trip still refuses: another asset, a missing entry, the other token\'s contract, no fee, no precision', async () => {
    const { chain, set } = await connect(fx394);
    const c2a = (contract: string) => ['HyperFungibleToken.ContractToAsset', [{ Evm: 11155111 }, contract]] as const;
    set(...c2a(USDT_CONTRACT), `0x${u128(6n)}`);
    await expect(chain.route('USDT')).rejects.toThrow('move.routeMismatch');
    set(...c2a(USDT_CONTRACT), null);
    await expect(chain.route('USDT')).rejects.toThrow('move.notRegistered');
    set(...c2a(USDT_CONTRACT), `0x${u128(777001n)}`);
    expect((await chain.route('USDT')).contract).toBe(USDT_CONTRACT);
    // The pool asset registered to the PDEX contract: that contract maps back to 0, not 777001.
    set('HyperFungibleToken.TokenContracts', [{ Evm: 11155111 }, '777001'], `0x${bytes(PDEX_CONTRACT)}`);
    await expect(chain.route('USDT')).rejects.toThrow('move.routeMismatch');
    set('HyperFungibleToken.TokenContracts', [{ Evm: 11155111 }, '777001'], null);
    await expect(chain.route('USDT')).rejects.toThrow('move.notRegistered');
    set('HyperFungibleToken.TokenContracts', [{ Evm: 11155111 }, '777001'], `0x${bytes(USDT_CONTRACT)}`);
    set('IsmpParams.BridgeFees', ['777001', { Evm: 11155111 }], null);
    await expect(chain.route('USDT')).rejects.toThrow('move.notRegistered');
    set('IsmpParams.BridgeFees', ['777001', { Evm: 11155111 }], `0x${u128(1_000_000n)}`);
    set('HyperFungibleToken.Precisions', ['777001', { Evm: 11155111 }], null);
    await expect(chain.route('USDT')).rejects.toThrow('move.notRegistered');
  });
  test('a contract that is registered both ways but is not the configured token is refused', async () => {
    const { chain, set } = await connect(fx394);
    const other = `0x${'ab'.repeat(20)}`;
    set('HyperFungibleToken.TokenContracts', [{ Evm: 11155111 }, '777001'], `0x${bytes(other)}`);
    set('HyperFungibleToken.ContractToAsset', [{ Evm: 11155111 }, other], `0x${u128(777001n)}`);
    await expect(chain.route('USDT')).rejects.toThrow('move.routeMismatch');
  });
});

describe('config matches the chain registration on testnet', () => {
  test('the Sepolia token contracts are the ones the chain registered (CEO run, 2026-11-09)', () => {
    expect(SEPOLIA.chainId).toBe(11155111);
    expect(SEPOLIA.tokens).toEqual({ USDT: USDT_CONTRACT, PDEX: PDEX_CONTRACT });
    const registered = (asset: string) => live.entries.find((e) => e.item === 'HyperFungibleToken.TokenContracts' && e.args[1] === asset)!.value;
    expect(registered(TESTNET.assets.USDT!.assetsPalletId!)).toBe(`0x${bytes(SEPOLIA.tokens.USDT)}`);
    expect(registered(SEPOLIA.nativeAssetId)).toBe(`0x${bytes(SEPOLIA.tokens.PDEX)}`);
    expect(TESTNET.assets.USDT!.assetsPalletId).toBe('777001');
  });
});

describe('the send call on 394, encoded by the app', () => {
  const plan: MovePlan = { assetId: '777001', destination: { Evm: 11155111 }, recipient: RECIPIENT, amount: 2_500_000n,
    timeout: SEPOLIA.timeoutSeconds, relayerFee: SEPOLIA.relayerFee, callData: null };
  test('HyperFungibleToken.send(asset 777001, Evm 11155111, 20-byte recipient, amount, timeout 0, relayer fee from config, no call data)', async () => {
    const { chain } = await connect(fx394);
    expect(SEPOLIA.timeoutSeconds).toBe(0); expect(SEPOLIA.relayerFee).toBe(0n);
    const expected = `0x4800${u128('777001')}${evm(11155111)}${bytes(RECIPIENT)}${u128(2_500_000n)}${le(0n, 8)}${u128(0n)}00`;
    expect(chain.describe(plan)).toBe(expected);
    expect(chain.describe({ ...plan, recipient: RECIPIENT.toUpperCase().replace('0X', '0x') })).toBe(expected);
  });
  test('a recipient that is not exactly 20 bytes is never encoded', async () => {
    const { chain } = await connect(fx394);
    expect(() => chain.describe({ ...plan, recipient: `0x${'00'.repeat(12)}${RECIPIENT.slice(2)}` })).toThrow('move.evmAddress');
    expect(() => chain.describe({ ...plan, recipient: RECIPIENT.slice(0, 40) })).toThrow('move.evmAddress');
  });
});

describe('the move capability gate', () => {
  test('opens on the 394 metadata and stays closed on 393 (no BridgeFees or FeeCollector)', async () => {
    expect((await connect(fx394)).chain.ready()).toBe(true);
    const old = await connect(fx393, false);
    expect(old.chain.ready()).toBe(false);
    await expect(old.chain.route('USDT')).rejects.toThrow('move.releaseRequired');
  });
});

test('runtime 394 encodes the faucet batch with both transfers to the same recipient', async () => {
  const { api } = await connect(fx394);
  const tx = grantCall(api, COLLECTOR);
  expect(tx.method.section).toBe('utility');
  expect(tx.method.method).toBe('batchAll');
  const calls = Array.from(tx.method.args[0] as unknown as Iterable<typeof tx.method>);
  expect(calls.map(call => [call.section, call.method])).toEqual([
    ['balances', 'transferKeepAlive'], ['assets', 'transferKeepAlive'],
  ]);
  expect(calls[0]!.args[0]!.toHex()).toBe(calls[1]!.args[1]!.toHex());
  expect(calls[0]!.args[1]!.toString()).toBe('10000000000000');
  expect(calls[1]!.args[0]!.toString()).toBe('777001');
  expect(calls[1]!.args[2]!.toString()).toBe('10000000');
});
