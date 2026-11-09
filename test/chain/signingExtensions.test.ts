// FR-W5: every extrinsic the app sends is signed with CheckMetadataHash mode 0
// (Disabled) and its additional-signed part None, and an extension the app
// does not know makes it refuse to sign instead of signing the wrong bytes.
// The sends go through the real WsProvider, ApiPromise and the app's own
// submit path into the e2e fake node, which checks each signature over bytes
// it builds itself (method, the extrinsic's explicit part, then spec version,
// transaction version, genesis, the mortality checkpoint and a 0x00 for
// CheckMetadataHash None). A wrong extension layout either fails that check
// or fails the explicit-part comparison below.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { Metadata, TypeRegistry, GenericExtrinsic } from '@polkadot/types';
import { compactToU8a, u8aConcat, u8aToHex } from '@polkadot/util';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { TESTNET } from '../../src/config/networks.ts';
import { planAdd, planRemove } from '../../src/core/pool/plan.ts';
import { replay, type TxEvent } from '../../src/core/lifecycle/txMachine.ts';
import { mapFailureCode } from '../../src/core/errors/polkadexErrors.ts';
import { t, type CopyKey } from '../../src/copy/en.ts';
import { enableExtension, type PolkadexAccount } from '../../src/wallets/injected.ts';
import { installPolkadotFixes, unsignableExtensions } from '../../src/chain/txExtensions.ts';
import { allExtensions } from '@polkadot/types/extrinsic/signedExtensions';
import { LIBRARY_EXTENSIONS, submit, UNKNOWN_EXTENSION_CODE } from '../../src/chain/submit.ts';
import type { SwapPlan } from '../../src/chain/swapTx.ts';
import type { AnyPlan } from '../../src/chain/liquidityTx.ts';
import type { ChainSession } from '../../src/chain/swapSession.ts';
import { createBridgeChain, type BridgeChain, type MovePlan, type SellPlan } from '../../src/bridge/polkadex.ts';
import { loadFixture } from '../../e2e/support/fakeChain.ts';
import { defaultSeed, FakeNode, PDEX_UNIT, USDT_UNIT } from '../../e2e/support/fakeNode.ts';
import { e2eWallet, EXTENSION_KEY, injectWallet, SIGN_BRIDGE, type E2eWallet } from '../../e2e/support/wallet.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIX = loadFixture(REPO);
const RAW = JSON.parse(readFileSync(join(REPO, 'test/fixtures/metadata-393.json'), 'utf8')) as { metadata: string; metadataAtVersion: Record<string, string> };
const USDT = { WithId: '777001' };
const ETH = `0x${'12'.repeat(20)}`;

/** Spec 393's transaction extensions, in the order the runtime applies them (pinned: a runtime upgrade that changes it must be looked at). */
const SPEC_393_EXTENSIONS = [
  'CheckNonZeroSender', 'CheckSpecVersion', 'CheckTxVersion', 'CheckGenesis', 'CheckMortality',
  'CheckNonce', 'CheckWeight', 'ChargeAssetTxPayment', 'CheckMetadataHash', 'WeightReclaim',
];

function registryOf(hex: string): TypeRegistry {
  installPolkadotFixes({ TypeRegistry, GenericExtrinsic });
  const r = new TypeRegistry();
  r.setMetadata(new Metadata(r, hex as `0x${string}`));
  return r;
}

describe('spec 393 transaction extensions (fixture)', () => {
  test('the list and its order are pinned, in the v14 metadata and in the v16 metadata the app loads', () => {
    for (const hex of [RAW.metadata, RAW.metadataAtVersion['16']!]) {
      const r = registryOf(hex);
      expect(r.metadata.extrinsic.transactionExtensions.map((e) => e.identifier.toString())).toEqual(SPEC_393_EXTENSIONS);
      expect(r.signedExtensions).toEqual(SPEC_393_EXTENSIONS);
    }
  });

  test('CheckMetadataHash: explicit part is the one-byte mode enum (0 Disabled, 1 Enabled), additional-signed part is Option<[u8; 32]>', () => {
    const r = registryOf(RAW.metadataAtVersion['16']!);
    const ext = r.metadata.extrinsic.transactionExtensions.find((e) => e.identifier.toString() === 'CheckMetadataHash')!;
    const explicit = r.lookup.getSiType(ext.type).def;
    expect(explicit.isComposite).toBe(true);
    expect(explicit.asComposite.fields.length).toBe(1);
    const mode = explicit.asComposite.fields[0]!;
    expect(mode.name.unwrap().toString()).toBe('mode');
    const modeDef = r.lookup.getSiType(mode.type).def;
    expect(modeDef.asVariant.variants.map((v) => [v.name.toString(), v.index.toNumber(), v.fields.length])).toEqual([['Disabled', 0, 0], ['Enabled', 1, 0]]);
    expect(r.lookup.getTypeDef(ext.implicit).type).toBe('Option<[u8;32]>');
    // What the library encodes for it: a u8 explicit field and an Option<[u8;32]> payload field.
    expect(r.getSignedExtensionTypes()).toMatchObject({ mode: 'u8' });
    expect(r.getSignedExtensionExtra()).toMatchObject({ metadataHash: 'Option<[u8;32]>' });
  });

  test('every extension of spec 393 is one the app can sign for, and the library table the check uses knows them', () => {
    for (const name of SPEC_393_EXTENSIONS) expect(LIBRARY_EXTENSIONS).toContain(name);
    for (const hex of [RAW.metadata, RAW.metadataAtVersion['16']!]) expect(unsignableExtensions(registryOf(hex), LIBRARY_EXTENSIONS)).toEqual([]);
  });
});

/** WebSocket for @polkadot/api's WsProvider, wired to the fake node in memory; keeps every extrinsic the app submits. */
let node: FakeNode;
const submitted: string[] = [];
class NodeSocket {
  onopen: (() => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  readyState = 0;
  private served = node.connect((m) => queueMicrotask(() => { if (this.readyState === 1) this.onmessage?.({ data: m }); }));
  constructor() { queueMicrotask(() => { this.readyState = 1; this.onopen?.(); }); }
  close() { this.readyState = 3; this.served.close(); queueMicrotask(() => this.onclose?.({ code: 1000, reason: '' })); }
  send(body: string) {
    const { method, params } = JSON.parse(body) as { method: string; params?: unknown[] };
    if (method === 'author_submitAndWatchExtrinsic') submitted.push(String(params![0]));
    this.served.message(body);
  }
}

describe('FR-W5: every extrinsic the app sends is signed with CheckMetadataHash disabled (real api, fake node)', () => {
  let wallet: E2eWallet;
  let account: PolkadexAccount;
  let session: ChainSession;
  let bridge: BridgeChain;
  let api: any;
  let closeClient: () => Promise<void>;

  beforeAll(async () => {
    vi.stubGlobal('WebSocket', NodeSocket);
    wallet = await e2eWallet(FIX);
    node = new FakeNode(FIX, { seed: defaultSeed(wallet.publicKey), blockTimeMs: 0, inclusionDelayMs: 5, finalityDelayMs: 5 });
    const win: Record<string, unknown> = { [SIGN_BRIDGE]: async (p: never) => wallet.signPayload(p) };
    vi.stubGlobal('window', win);
    injectWallet({ address: wallet.address, name: 'E2E', bridge: SIGN_BRIDGE, key: EXTENSION_KEY });
    account = (await enableExtension(win as never, EXTENSION_KEY, { hash: (d: Uint8Array) => blake2AsU8a(d, 512), genesisHash: TESTNET.genesisHash })).accounts[0]!;
    const { connectPolkadex, browserDeps } = await import('../../src/chain/client.ts');
    const { createChainSession } = await import('../../src/chain/swapSession.ts');
    const client = await connectPolkadex(TESTNET, browserDeps());
    closeClient = () => client.close();
    api = client.api();
    session = createChainSession(client, { socket: () => { throw new Error('no cross-check endpoints on testnet'); }, setTimeout, clearTimeout, now: () => Date.now() });
    bridge = createBridgeChain(client);
  }, 60_000);
  afterAll(async () => { await closeClient?.(); node?.stop(); vi.unstubAllGlobals(); });

  /** Sends through one of the app's send paths and waits until the transaction is in a block (or refused). */
  async function sent(go: (emit: (e: TxEvent) => void) => void): Promise<{ events: TxEvent[]; hex: string }> {
    const events: TxEvent[] = [];
    const before = submitted.length;
    await new Promise<void>((resolve) => go((e) => { events.push(e); if (e.type === 'inBlock' || e.type === 'thrown' || e.type === 'walletRejected') resolve(); }));
    expect(submitted.length).toBe(before + 1);
    return { events, hex: submitted.at(-1)! };
  }
  const viaSession = (plan: AnyPlan) => sent((emit) => { session.send(plan, session.describe(plan).callHex, account, { emit }); });

  /** The proof for one extrinsic: the payload the wallet was asked to sign, the bytes on the wire, and the node's own signature check. */
  function expectMetadataHashDisabled(r: { events: TxEvent[]; hex: string }, call: string) {
    // The node accepted it: its signature check uses 0x00 (None) as CheckMetadataHash's additional-signed byte.
    expect(r.events.map((e) => e.type)).toContain('inBlock');
    const payload = wallet.signed.at(-1)! as unknown as Record<string, unknown>;
    expect(payload.signedExtensions).toEqual(SPEC_393_EXTENSIONS);
    expect(payload.mode).toBe(0);
    expect(payload.metadataHash ?? null).toBeNull();
    const ext: any = node.registry.createType('Extrinsic', r.hex);
    expect(`${ext.method.section}.${ext.method.method}`).toBe(call);
    expect(ext.isSigned).toBe(true);
    expect(ext.mode.toNumber()).toBe(0);
    // The explicit part, rebuilt by hand in the runtime's order: CheckMortality (era),
    // CheckNonce (compact), ChargeAssetTxPayment (compact tip, assetId None),
    // CheckMetadataHash (mode 0). The other extensions add no explicit bytes.
    const sig = ext.inner.signature;
    const full: Uint8Array = sig.toU8a();
    const extra = full.subarray(sig.signer.toU8a().length + sig.multiSignature.toU8a().length);
    const expected = u8aConcat(ext.era.toU8a(), compactToU8a(ext.nonce.toBigInt()), compactToU8a(0), Uint8Array.of(0), Uint8Array.of(0));
    expect(u8aToHex(extra)).toBe(u8aToHex(expected));
  }

  const swapPlan = (p: Partial<SwapPlan> & Pick<SwapPlan, 'kind'>): SwapPlan => ({
    path: ['Native', USDT], amountIn: 0n, amountOutMin: 0n, amountOut: 0n, amountInMax: 0n, sendTo: account.address, keepAlive: true, ...p,
  });

  test('swap exact in', async () => {
    expectMetadataHashDisabled(await viaSession(swapPlan({ kind: 'exactIn', amountIn: 2n * PDEX_UNIT, amountOut: 1n, amountOutMin: 1n })), 'assetConversion.swapExactTokensForTokens');
  });

  test('swap exact out', async () => {
    expectMetadataHashDisabled(await viaSession(swapPlan({ kind: 'exactOut', path: [USDT, 'Native'], amountOut: PDEX_UNIT, amountIn: 1n, amountInMax: 100n * USDT_UNIT })), 'assetConversion.swapTokensForExactTokens');
  });

  test('add liquidity and remove liquidity', async () => {
    const [rP, rU] = node.reserves()!;
    const add = planAdd({ reservePdex: rP, reserveUsdt: rU, lpSupply: node.lpSupply() }, 'PDEX', 5n * PDEX_UNIT, 50, account.address, ['Native', USDT]);
    if (!add.ok) throw new Error('plan');
    expectMetadataHashDisabled(await viaSession(add.plan), 'assetConversion.addLiquidity');
    const [rP2, rU2] = node.reserves()!;
    const remove = planRemove({ reservePdex: rP2, reserveUsdt: rU2, lpSupply: node.lpSupply() }, node.account(wallet.publicKey).lp / 4n, 50, account.address, ['Native', USDT]);
    expectMetadataHashDisabled(await viaSession(remove), 'assetConversion.removeLiquidity');
  });

  const move: MovePlan = { assetId: '777001', destination: { Evm: 11155111 }, recipient: ETH, amount: 1_000_000n, timeout: 86400, relayerFee: 0n, callData: null };

  test('bridge send (hyperFungibleToken.send)', async () => {
    expectMetadataHashDisabled(await sent((emit) => { bridge.send(move, bridge.describe(move), account, { emit }); }), 'hyperFungibleToken.send');
  });

  test('one-approval sell batch (utility.batchAll of the swap and the send)', async () => {
    const plan: SellPlan = { swap: swapPlan({ kind: 'exactIn', amountIn: PDEX_UNIT, amountOut: 1n, amountOutMin: 1n }), move };
    expectMetadataHashDisabled(await sent((emit) => { bridge.sendSell!(plan, bridge.describeSell!(plan), account, { emit }); }), 'utility.batchAll');
  });

  test('fee paid in USDT: ChargeAssetTxPayment carries assetId Some(WithId 777001) on the wire (F3)', async () => {
    const tx = api.tx.assetConversion.swapExactTokensForTokens(['Native', USDT], PDEX_UNIT, 1, account.address, true);
    const events: TxEvent[] = [];
    const before = submitted.length;
    await new Promise<void>((resolve) => {
      submit(tx, { address: account.address, signer: { signPayload: async (p: never) => wallet.signPayload(p) } as never }, api.registry, { feeAsset: USDT, mortalityBlocks: 64 }, (e) => { events.push(e); if (e.type === 'inBlock' || e.type === 'thrown') resolve(); });
    });
    expect(submitted.length).toBe(before + 1);
    expect(events.map((e) => e.type)).toContain('inBlock');
    const ext: any = node.registry.createType('Extrinsic', submitted.at(-1)!);
    const sig = ext.inner.signature;
    const full: Uint8Array = sig.toU8a();
    const extra = full.subarray(sig.signer.toU8a().length + sig.multiSignature.toU8a().length);
    // era, compact nonce, compact tip 0, Option Some (0x01), NativeOrWithId::WithId (0x01), u128 little endian, mode 0.
    const id = new Uint8Array(16); new DataView(id.buffer).setBigUint64(0, 777001n, true);
    const expected = u8aConcat(ext.era.toU8a(), compactToU8a(ext.nonce.toBigInt()), compactToU8a(0), Uint8Array.of(1, 1), id, Uint8Array.of(0));
    expect(u8aToHex(extra)).toBe(u8aToHex(expected));
  });

  test('a wallet that signs with the metadata hash enabled is refused by the node check (so these tests can fail)', async () => {
    const enabled = { signPayload: async (p: Record<string, unknown>) => wallet.signPayload({ ...p, mode: 1 } as never) };
    const tx = api.tx.assetConversion.swapExactTokensForTokens(['Native', USDT], PDEX_UNIT, 1, account.address, true);
    const events: TxEvent[] = [];
    await submit(tx, { address: account.address, signer: enabled }, api.registry, { feeAsset: null, mortalityBlocks: 64 }, (e) => events.push(e)).done;
    expect(events.at(-1)).toMatchObject({ type: 'thrown', failure: { code: 'pool.BadProof' } });
  });
});

describe('FR-W5: an extension the app does not know makes it refuse to sign', () => {
  /** Spec 393's v16 metadata plus one more extension, appended to every extension set. */
  function withExtra(explicit: 'u32' | 'unit', implicit: 'u32' | 'unit'): TypeRegistry {
    const base = registryOf(RAW.metadataAtVersion['16']!);
    const json = new Metadata(base, RAW.metadataAtVersion['16'] as `0x${string}`).toJSON() as any;
    const v = json.metadata.v16;
    const id = (def: string) => v.lookup.types.find((x: any) => JSON.stringify(x.type.def) === def).id as number;
    const ids = { u32: id('{"primitive":"U32"}'), unit: id('{"tuple":[]}') };
    v.extrinsic.transactionExtensions.push({ identifier: 'CheckFutureThing', type: ids[explicit], implicit: ids[implicit] });
    for (const k of Object.keys(v.extrinsic.transactionExtensionsByVersion)) v.extrinsic.transactionExtensionsByVersion[k].push(v.extrinsic.transactionExtensions.length - 1);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const r = new TypeRegistry();
      r.setMetadata(new Metadata(r, json));
      return r;
    } finally { warn.mockRestore(); }
  }

  test('the library alone would sign an unknown extension with a field as if it had none (the danger)', () => {
    const r = withExtra('u32', 'unit');
    expect(r.signedExtensions.at(-1)).toBe('CheckFutureThing');
    expect(Object.keys(r.getSignedExtensionTypes())).toEqual(['era', 'nonce', 'tip', 'assetId', 'mode']);
  });

  test('an unknown extension with an explicit or an additional-signed field is named; a field-less one is not', () => {
    expect(unsignableExtensions(withExtra('u32', 'unit'), LIBRARY_EXTENSIONS)).toEqual(['CheckFutureThing']);
    expect(unsignableExtensions(withExtra('unit', 'u32'), LIBRARY_EXTENSIONS)).toEqual(['CheckFutureThing']);
    expect(unsignableExtensions(withExtra('unit', 'unit'), LIBRARY_EXTENSIONS)).toEqual([]);
  });

  test('submit refuses before the wallet is asked, with a clear message and nothing spent', async () => {
    const r = withExtra('u32', 'unit');
    const signAndSend = vi.fn();
    const wallet = vi.fn();
    const events: TxEvent[] = [];
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const h = submit({ signAndSend }, { address: 'es1', signer: { signPayload: wallet } }, r, { feeAsset: null, mortalityBlocks: 64 }, (e) => events.push(e), { onWalletRequest: wallet, beforeWallet: wallet });
      await h.done;
      h.cancelWatch();
      expect(error).toHaveBeenCalledWith(expect.stringContaining('CheckFutureThing'));
    } finally { error.mockRestore(); }
    expect(signAndSend).not.toHaveBeenCalled();
    expect(wallet).not.toHaveBeenCalled();
    expect(events).toEqual([{ type: 'thrown', failure: { code: UNKNOWN_EXTENSION_CODE } }]);
    expect(replay(events)).toMatchObject({ name: 'failed', failure: { code: UNKNOWN_EXTENSION_CODE } });
    const shown = mapFailureCode(UNKNOWN_EXTENSION_CODE);
    expect(shown).toMatchObject({ spent: 'nothing', code: UNKNOWN_EXTENSION_CODE });
    expect(t(shown.main as CopyKey)).toMatch(/nothing was sent/i);
  });

  test('a registry whose metadata cannot be read is refused too (fail closed)', async () => {
    const events: TxEvent[] = [];
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      for (const r of [{}, { get metadata(): never { throw new Error('not set'); } }, null]) {
        expect(unsignableExtensions(r, LIBRARY_EXTENSIONS).length).toBe(1);
        await submit({ signAndSend: vi.fn() }, { address: 'es1', signer: {} }, r, { feeAsset: null, mortalityBlocks: 64 }, (e) => events.push(e)).done;
      }
    } finally { error.mockRestore(); }
    expect(events).toEqual(Array(3).fill({ type: 'thrown', failure: { code: UNKNOWN_EXTENSION_CODE } }));
  });

  test('v14 metadata (whose additional-signed types the library misreports) refuses an unknown extension even when it looks field-less', () => {
    const r = registryOf(RAW.metadata);
    const list = [...r.metadata.extrinsic.transactionExtensions];
    const weightReclaim = list[list.length - 1]!;
    const fake = { identifier: { toString: () => 'CheckFutureThing' }, type: weightReclaim.type, implicit: weightReclaim.implicit };
    const proxied = new Proxy(r, { get: (o, k) => (k === 'metadata' ? { extrinsic: { transactionExtensions: [...list, fake] } } : Reflect.get(o, k, o)) });
    expect(unsignableExtensions(proxied, LIBRARY_EXTENSIONS)).toEqual(['CheckFutureThing']);
  });
});

describe('FR-W5: a known extension whose shape changed is refused too (F2)', () => {
  /** Spec 393's v16 metadata with one known extension's explicit or additional-signed type replaced. */
  function drifted(name: string, change: { explicit?: 'u32' | 'unit'; implicit?: 'u32' | 'unit' }): TypeRegistry {
    const json = new Metadata(registryOf(RAW.metadataAtVersion['16']!), RAW.metadataAtVersion['16'] as `0x${string}`).toJSON() as any;
    const v = json.metadata.v16;
    const id = (def: string) => v.lookup.types.find((x: any) => JSON.stringify(x.type.def) === def).id as number;
    const ids = { u32: id('{"primitive":"U32"}'), unit: id('{"tuple":[]}') };
    const ext = v.extrinsic.transactionExtensions.find((x: any) => x.identifier === name);
    if (change.explicit) ext.type = ids[change.explicit];
    if (change.implicit) ext.implicit = ids[change.implicit];
    const r = new TypeRegistry();
    r.setMetadata(new Metadata(r, json));
    return r;
  }
  const check = (r: TypeRegistry) => unsignableExtensions(r, LIBRARY_EXTENSIONS, allExtensions as never);

  test('the unchanged spec 393 metadata (v14 and v16) still passes the shape check', () => {
    for (const hex of [RAW.metadata, RAW.metadataAtVersion['16']!]) expect(check(registryOf(hex))).toEqual([]);
  });

  test('a known extension that gains or loses a field is named', () => {
    expect(check(drifted('CheckNonce', { implicit: 'u32' }))).toEqual(['CheckNonce']);
    expect(check(drifted('CheckMetadataHash', { explicit: 'unit' }))).toEqual(['CheckMetadataHash']);
    expect(check(drifted('CheckSpecVersion', { explicit: 'u32' }))).toEqual(['CheckSpecVersion']);
    expect(check(drifted('WeightReclaim', { explicit: 'u32' }))).toEqual(['WeightReclaim']);
    expect(check(drifted('CheckGenesis', { implicit: 'unit' }))).toEqual(['CheckGenesis']);
  });

  test('submit refuses before the wallet is asked when a known extension changed shape', async () => {
    const signAndSend = vi.fn();
    const events: TxEvent[] = [];
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await submit({ signAndSend }, { address: 'es1', signer: {} }, drifted('CheckNonce', { implicit: 'u32' }), { feeAsset: null, mortalityBlocks: 64 }, (e) => events.push(e)).done;
      expect(error).toHaveBeenCalledWith(expect.stringContaining('CheckNonce'));
    } finally { error.mockRestore(); }
    expect(signAndSend).not.toHaveBeenCalled();
    expect(events).toEqual([{ type: 'thrown', failure: { code: UNKNOWN_EXTENSION_CODE } }]);
  });
});
