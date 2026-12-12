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
import type { SignerPayloadJSON } from '@polkadot/types/types';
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
import { LIBRARY_EXTENSIONS, signAndSendOptions, submit, UNKNOWN_EXTENSION_CODE } from '../../src/chain/submit.ts';
import { METADATA_HASH_CODE, metadataHashOf } from '../../src/chain/metadataHash.ts';
import { RUNTIME_393_HASH } from '../helpers/metadataHashVector.ts';
import { Keyring } from '@polkadot/keyring';
import { bnToU8a, hexToU8a } from '@polkadot/util';
import { cryptoWaitReady, signatureVerify } from '@polkadot/util-crypto';
import type { SwapPlan } from '../../src/chain/swapTx.ts';
import type { AnyPlan } from '../../src/chain/liquidityTx.ts';
import type { ChainSession } from '../../src/chain/swapSession.ts';
import { createBridgeChain, type BridgeChain, type MovePlan, type SellPlan } from '../../src/bridge/polkadex.ts';
import { loadFixture } from '../../e2e/support/fakeChain.ts';
import { defaultSeed, FakeNode, PDEX_UNIT, USDT_UNIT } from '../../e2e/support/fakeNode.ts';
import { e2eWallet, EXTENSION_KEY, injectWallet, SIGN_BRIDGE, type E2eWallet } from '../../e2e/support/wallet.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// The mode 1 node uses the independently pinned 393 hash. Never pair it with a later runtime.
const FIX = loadFixture(REPO, 393);
const RAW = JSON.parse(readFileSync(join(REPO, 'test/fixtures/metadata-393.json'), 'utf8')) as { metadata: string; metadataAtVersion: Record<string, string> };
const MAINNET_RAW = JSON.parse(readFileSync(join(REPO, 'test/fixtures/metadata-mainnet-394.json'), 'utf8')) as typeof RAW;
const TESTNET_394_RAW = JSON.parse(readFileSync(join(REPO, 'test/fixtures/metadata-394.json'), 'utf8')) as typeof RAW;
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

// The same pins for the mainnet 394 capture (test gap 5) and the testnet 394 capture at block 149531 (issue #101).
for (const [label, raw] of [['spec 393', RAW], ['testnet 394', TESTNET_394_RAW], ['mainnet 394', MAINNET_RAW]] as const) describe(`${label} transaction extensions (fixture)`, () => {
  test('the capture holds the v15 and v16 metadata a node gives the app', () => {
    expect(Object.keys(raw.metadataAtVersion)).toEqual(['15', '16']);
  });

  test('the list and its order are pinned, in the v14 metadata and in the v16 metadata the app loads', () => {
    for (const hex of [raw.metadata, raw.metadataAtVersion['16']!]) {
      const r = registryOf(hex);
      expect(r.metadata.extrinsic.transactionExtensions.map((e) => e.identifier.toString())).toEqual(SPEC_393_EXTENSIONS);
      expect(r.signedExtensions).toEqual(SPEC_393_EXTENSIONS);
    }
  });

  test('CheckMetadataHash: explicit part is the one-byte mode enum (0 Disabled, 1 Enabled), additional-signed part is Option<[u8; 32]>', () => {
    const r = registryOf(raw.metadataAtVersion['16']!);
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

  test(`every extension of ${label} is one the app can sign for, and the library table the check uses knows them`, () => {
    for (const name of SPEC_393_EXTENSIONS) expect(LIBRARY_EXTENSIONS).toContain(name);
    for (const hex of [raw.metadata, raw.metadataAtVersion['16']!]) expect(unsignableExtensions(registryOf(hex), LIBRARY_EXTENSIONS)).toEqual([]);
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
    if (method === 'author_submitAndWatchExtrinsic' || method === 'author_submitExtrinsic') submitted.push(String(params![0]));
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
  /** S9-2: a session and bridge on a network whose mode 1 list holds MODE1 (no shipped config does). */
  const MODE1 = 'e2e-mode1';
  let session1: ChainSession;
  let bridge1: BridgeChain;
  let closeClient1: () => Promise<void>;

  beforeAll(async () => {
    vi.stubGlobal('WebSocket', NodeSocket);
    wallet = await e2eWallet(FIX);
    node = new FakeNode(FIX, { seed: defaultSeed(wallet.publicKey), blockTimeMs: 0, inclusionDelayMs: 5, finalityDelayMs: 5, metadataHash: RUNTIME_393_HASH });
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
    const net1 = { ...TESTNET, features: { ...TESTNET.features, metadataHashWallets: [MODE1] } };
    const client1 = await connectPolkadex(net1, browserDeps());
    closeClient1 = () => client1.close();
    session1 = createChainSession(client1, { socket: () => { throw new Error('no cross-check endpoints on testnet'); }, setTimeout, clearTimeout, now: () => Date.now() });
    bridge1 = createBridgeChain(client1);
  }, 60_000);
  afterAll(async () => { await closeClient?.(); await closeClient1?.(); node?.stop(); vi.unstubAllGlobals(); });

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

  // ---- S9-2: CheckMetadataHash mode 1 for a wallet on the list ----------------

  /** The proof for one mode 1 extrinsic: the payload carries mode 1 and the runtime's hash, the wire carries mode 0x01, and the node's check (over Some(hash)) passed. */
  function expectMetadataHashEnabled(r: { events: TxEvent[]; hex: string }, call: string) {
    expect(r.events.map((e) => e.type)).toContain('inBlock');
    const payload = wallet.signed.at(-1)! as unknown as Record<string, unknown>;
    expect(payload.signedExtensions).toEqual(SPEC_393_EXTENSIONS);
    expect(Number(payload.mode)).toBe(1);
    expect(payload.metadataHash).toBe(RUNTIME_393_HASH);
    const ext: any = node.registry.createType('Extrinsic', r.hex);
    expect(`${ext.method.section}.${ext.method.method}`).toBe(call);
    expect(ext.mode.toNumber()).toBe(1);
    const sig = ext.inner.signature;
    const full: Uint8Array = sig.toU8a();
    const extra = full.subarray(sig.signer.toU8a().length + sig.multiSignature.toU8a().length);
    const expected = u8aConcat(ext.era.toU8a(), compactToU8a(ext.nonce.toBigInt()), compactToU8a(0), Uint8Array.of(0), Uint8Array.of(1));
    expect(u8aToHex(extra)).toBe(u8aToHex(expected));
  }
  const mode1Account = () => ({ ...account, source: MODE1 });

  test('S9-2: the options for mode 0 are unchanged byte for byte; mode 1 adds the mode and the hash only', () => {
    const signer = { tag: 's' };
    expect(signAndSendOptions(signer, { feeAsset: null, mortalityBlocks: 64 })).toEqual({ signer, withSignedTransaction: true, allowCallDataAlteration: false, era: 64, tip: 0n });
    expect(signAndSendOptions(signer, { feeAsset: null, mortalityBlocks: 64 }, RUNTIME_393_HASH)).toEqual({ signer, withSignedTransaction: true, allowCallDataAlteration: false, era: 64, tip: 0n, mode: 1, metadataHash: RUNTIME_393_HASH });
  });

  test('S9-2: a wallet on the list signs the swap with mode 1 and the hash of the connected runtime; the node accepts it', async () => {
    const plan = swapPlan({ kind: 'exactIn', amountIn: 2n * PDEX_UNIT, amountOut: 1n, amountOutMin: 1n });
    expectMetadataHashEnabled(await sent((emit) => { session1.send(plan, session1.describe(plan).callHex, mode1Account(), { emit }); }), 'assetConversion.swapExactTokensForTokens');
  });

  for (const mode of [0, 1] as const) {
    const source = mode === 1 ? MODE1 : EXTENSION_KEY;
    test(`wallet-built swap keeps metadata mode ${mode} and reaches the fake node unchanged`, async () => {
      const plan = swapPlan({ kind: 'exactIn', amountIn: PDEX_UNIT, amountOut: 1n, amountOutMin: 1n });
      const signer = { signPayload: async (p: SignerPayloadJSON) => wallet.signTransaction(p) };
      const r = await sent(emit => {
        session1.send(plan, session1.describe(plan).callHex, { ...account, source, signer }, { emit });
      });
      const check = mode === 1 ? expectMetadataHashEnabled : expectMetadataHashDisabled;
      check(r, 'assetConversion.swapExactTokensForTokens');
    });

    test(`wallet-built swap changing metadata mode ${mode} is refused before either submission RPC`, async () => {
      const plan = swapPlan({ kind: 'exactIn', amountIn: PDEX_UNIT, amountOut: 1n, amountOutMin: 1n });
      const before = submitted.length;
      const events: TxEvent[] = [], hashes: string[] = [];
      let requested: number | undefined;
      const signer = { signPayload: async (p: SignerPayloadJSON) => {
        requested = p.mode;
        // Exercise both a new payload and an extension mutating its argument in place.
        if (mode === 0) return wallet.signTransaction(p, { mode: 1, metadataHash: RUNTIME_393_HASH });
        p.mode = 0;
        delete p.metadataHash;
        return wallet.signTransaction(p);
      } };
      await new Promise<void>(resolve => {
        session1.send(plan, session1.describe(plan).callHex, { ...account, source, signer }, {
          emit: e => {
            events.push(e);
            if (e.type === 'inBlock' || e.type === 'thrown' || e.type === 'walletRejected') resolve();
          },
          onTxHash: h => hashes.push(h),
        });
      });
      expect(requested).toBe(mode);
      expect(submitted).toHaveLength(before);
      expect(hashes).toEqual([]);
      expect(replay(events)).toEqual({ name: 'failed', failure: { code: 'sign.WalletChanged' } });
    });
  }

  test('S9-2: the pool add, the bridge send and the sell batch go out with mode 1 for that wallet too', async () => {
    const [rP, rU] = node.reserves()!;
    const add = planAdd({ reservePdex: rP, reserveUsdt: rU, lpSupply: node.lpSupply() }, 'PDEX', 5n * PDEX_UNIT, 50, account.address, ['Native', USDT]);
    if (!add.ok) throw new Error('plan');
    expectMetadataHashEnabled(await sent((emit) => { session1.send(add.plan, session1.describe(add.plan).callHex, mode1Account(), { emit }); }), 'assetConversion.addLiquidity');
    expectMetadataHashEnabled(await sent((emit) => { bridge1.send(move, bridge1.describe(move), mode1Account(), { emit }); }), 'hyperFungibleToken.send');
    const plan: SellPlan = { swap: swapPlan({ kind: 'exactIn', amountIn: PDEX_UNIT, amountOut: 1n, amountOutMin: 1n }), move };
    expectMetadataHashEnabled(await sent((emit) => { bridge1.sendSell!(plan, bridge1.describeSell!(plan), mode1Account(), { emit }); }), 'utility.batchAll');
  });

  test('S9-2: on the same network a wallet not on the list, or with no source, still signs mode 0 with the same bytes', async () => {
    const plan = swapPlan({ kind: 'exactIn', amountIn: 2n * PDEX_UNIT, amountOut: 1n, amountOutMin: 1n });
    expectMetadataHashDisabled(await sent((emit) => { session1.send(plan, session1.describe(plan).callHex, { ...account, source: 'polkadot-js' }, { emit }); }), 'assetConversion.swapExactTokensForTokens');
    expectMetadataHashDisabled(await sent((emit) => { session1.send(plan, session1.describe(plan).callHex, { address: account.address, signer: account.signer }, { emit }); }), 'assetConversion.swapExactTokensForTokens');
    expectMetadataHashDisabled(await sent((emit) => { bridge1.send(move, bridge1.describe(move), { ...account, source: 'polkadot-js' }, { emit }); }), 'hyperFungibleToken.send');
  });

  test('S9-2: a wrong hash, or a runtime built without the hash, is refused by the node check (so the mode 1 tests can fail)', async () => {
    const send = async (hash: () => Promise<string>) => {
      const tx = api.tx.assetConversion.swapExactTokensForTokens(['Native', USDT], PDEX_UNIT, 1, account.address, true);
      const events: TxEvent[] = [];
      await submit(tx, { address: account.address, signer: account.signer }, api.registry, { feeAsset: null, mortalityBlocks: 64, metadataHash: hash }, (e) => events.push(e)).done;
      return events;
    };
    expect((await send(async () => `0x${'00'.repeat(32)}`)).at(-1)).toMatchObject({ type: 'thrown', failure: { code: 'pool.BadProof' } });
    node.metadataHash = null;
    try {
      expect((await send(() => metadataHashOf(api))).at(-1)).toMatchObject({ type: 'thrown', failure: { code: 'pool.BadProof' } });
    } finally { node.metadataHash = RUNTIME_393_HASH; }
  });

  test('S9-2: the hash cannot be computed: refused before the wallet is asked, nothing signed, nothing spent', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      for (const hash of [async () => { throw new Error('metadata v14 cannot give the hash'); }, async () => '0x1234', () => Promise.reject('offline')]) {
        const signAndSend = vi.fn();
        const wallet = vi.fn();
        const events: TxEvent[] = [];
        await submit({ signAndSend }, { address: account.address, signer: { signPayload: wallet } }, api.registry, { feeAsset: null, mortalityBlocks: 64, metadataHash: hash }, (e) => events.push(e), { beforeWallet: wallet, onWalletRequest: wallet }).done;
        expect(signAndSend).not.toHaveBeenCalled();
        expect(wallet).not.toHaveBeenCalled();
        expect(events.at(-1)).toEqual({ type: 'thrown', failure: { code: METADATA_HASH_CODE } });
        expect(replay(events)).toMatchObject({ name: 'failed', failure: { code: METADATA_HASH_CODE } });
      }
      expect(error).toHaveBeenCalledWith(expect.stringContaining('metadata hash'));
    } finally { error.mockRestore(); }
    const shown = mapFailureCode(METADATA_HASH_CODE);
    expect(shown).toMatchObject({ spent: 'nothing', code: METADATA_HASH_CODE });
    expect(t(shown.main as CopyKey)).toMatch(/nothing was sent/i);
  });
});

describe('S9-2: mode 1 encoding with the spec 394 extension list (offline)', () => {
  // No reference hash for 394 is pinned (metadataHash.test.ts), so this proves where
  // mode 1 and a hash land in 394's layout:
  // the mode byte after ChargeAssetTxPayment in the explicit part, and Some(hash) as
  // CheckMetadataHash's additional-signed part, before WeightReclaim (which adds nothing).
  test('explicit part ends with 0x01; the signed payload ends with 0x01 ++ hash; the signature verifies over those bytes', async () => {
    await cryptoWaitReady();
    const RAW394 = JSON.parse(readFileSync(join(REPO, 'test/fixtures/metadata-394.json'), 'utf8')) as { metadata: string; genesisHash: string; specVersion: number; transactionVersion: number };
    const r = registryOf(RAW394.metadata);
    expect(r.signedExtensions).toEqual(SPEC_393_EXTENSIONS);
    const pair = new Keyring({ type: 'sr25519', ss58Format: 88 }).addFromUri('//Mode1');
    const H = `0x${'ab'.repeat(32)}`;
    const blockHash = `0x${'44'.repeat(32)}`;
    const ext: any = r.createType('Extrinsic', r.createType('Call', { callIndex: [0, 0], args: { remark: '0x00' } }));
    const payload = { blockHash, era: r.createType('ExtrinsicEra', '0x00'), genesisHash: RAW394.genesisHash, nonce: 7, runtimeVersion: { specVersion: RAW394.specVersion, transactionVersion: RAW394.transactionVersion }, tip: 0, mode: 1, metadataHash: H, signedExtensions: r.signedExtensions };
    const signed = ext.sign(pair, payload);
    expect(signed.mode.toNumber()).toBe(1);
    const sig = signed.inner.signature;
    const full: Uint8Array = sig.toU8a();
    const extra = full.subarray(sig.signer.toU8a().length + sig.multiSignature.toU8a().length);
    expect(u8aToHex(extra)).toBe(u8aToHex(u8aConcat(Uint8Array.of(0), compactToU8a(7), compactToU8a(0), Uint8Array.of(0), Uint8Array.of(1))));
    const additional = u8aConcat(bnToU8a(RAW394.specVersion, { bitLength: 32 }), bnToU8a(RAW394.transactionVersion, { bitLength: 32 }), hexToU8a(RAW394.genesisHash), hexToU8a(blockHash), Uint8Array.of(1), hexToU8a(H));
    const message = u8aConcat(ext.method.toU8a(), extra, additional);
    expect(signatureVerify(message.length > 256 ? blake2AsU8a(message) : message, sig.signature.toU8a(), pair.address).isValid).toBe(true);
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
