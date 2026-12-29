import { describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { Metadata, TypeRegistry, expandMetadata } from '@polkadot/types';
import { createBridgeChain, tokenSent, type MovePlan } from '../../src/bridge/polkadex.ts';
import type { PolkadexClient } from '../../src/chain/client.ts';
import { TESTNET } from '../../src/config/networks.ts';
import * as submission from '../../src/chain/submit.ts';
import { WRONG_EVM } from '../helpers/evmAddresses.ts';

const CONTRACT = `0x${'12'.repeat(20)}`, COMMITMENT = `0x${'34'.repeat(32)}`;
const codec = (v: unknown) => ({ toString: () => String(v), toHex: () => String(v) });
const some = (v: unknown) => ({ isSome: true, isNone: false, unwrap: () => codec(v) });
function setup() {
  const hft = {
    // The registry gives each asset its configured Sepolia token (route() refuses any other).
    tokenContracts: vi.fn(async (_dest: unknown, id: string) => some(id === TESTNET.bridge!.nativeAssetId ? TESTNET.bridge!.tokens.PDEX : TESTNET.bridge!.tokens.USDT)), precisions: vi.fn(async () => some(6)),
    contractToAsset: vi.fn(async () => some('777001')),
  };
  const params: Record<string, any> = { bridgeFees: vi.fn(async () => some(0)), feeCollector: vi.fn(async () => some('collector')), coprocessor: vi.fn(async () => some('KUSAMA-4009')) };
  const api: any = {
    runtimeVersion: { specVersion: codec(394) }, registry: { chainDecimals: [12] },
    tx: { hyperFungibleToken: { send: () => ({ method: { toHex: () => '0x4800' } }) } },
    query: { hyperFungibleToken: hft, ismpParams: params, assets: { metadata: async () => ({ decimals: codec(6) }) }, system: { events: async () => [] } },
    rpc: { chain: { getFinalizedHead: async () => '0xfinal', getHeader: async () => ({ hash: codec('0xbest') }) }, childstate: { getStorage: vi.fn(async () => some('0x0411')) } },
  };
  api.at = async () => api;
  const client = { api: () => api, network: TESTNET, state: () => 'connected' } as unknown as PolkadexClient;
  return { chain: createBridgeChain(client), api, hft, params };
}
describe('Polkadex HFT route and encoding', () => {
  test('fee, head and signing adapters forward guards and tracking hooks', async () => {
    const f = setup(), plan: MovePlan = { assetId: '0', destination: { Evm: 11155111 }, recipient: CONTRACT, amount: 1n, timeout: 3600, relayerFee: 0n, callData: null };
    const paymentInfo = vi.fn(async () => ({ partialFee: codec(123) }));
    f.api.tx.hyperFungibleToken.send = () => ({ method: codec('0x4800'), paymentInfo });
    f.api.rpc.chain.getHeader = async () => ({ number: codec(10) });
    const unsubscribe = vi.fn(); f.api.rpc.chain.subscribeNewHeads = async (cb: (h: unknown) => void) => { cb({ number: codec(11) }); return unsubscribe; };
    expect(await f.chain.fee(plan, 'sender')).toBe(123n); expect(paymentInfo).toHaveBeenCalledWith('sender'); expect(await f.chain.head()).toBe(10);
    const spy = vi.spyOn(submission, 'submit').mockReturnValue({ done: Promise.resolve(), cancelWatch() {} });
    try {
      for (const hooks of [{ emit: vi.fn() }, { emit: vi.fn(), beforeWallet: vi.fn(), onWalletRequest: vi.fn(), onTxHash: vi.fn(), onSentBlock: vi.fn(), onIncluded: vi.fn() }]) {
        f.chain.send(plan, '0x4800', { address: 'sender', signer: {} }, hooks);
        const opts = spy.mock.calls.at(-1)![5]!; expect(await opts.currentHead!()).toBe(10);
        const head = vi.fn(); expect(await opts.subscribeHeads!(head)).toBe(unsubscribe); expect(head).toHaveBeenCalledWith(11);
        expect(opts.beforeWallet).toBe(hooks.beforeWallet); expect(opts.onWalletRequest).toBe(hooks.onWalletRequest);
      }
    } finally { spy.mockRestore(); }
  });
  test('route reads refuse missing contracts, invalid precision, absent runtime support and disconnected nodes', async () => {
    const f = setup(); f.hft.contractToAsset.mockResolvedValue(some('0'));
    expect((await f.chain.route('PDEX')).localDecimals).toBe(12);
    f.api.rpc.chain.getHeader = async () => ({ hash: codec('0xfinal') }); expect((await f.chain.route('PDEX')).assetId).toBe('0');
    f.hft.precisions.mockResolvedValue(some(31)); await expect(f.chain.route('PDEX')).rejects.toThrow('routeMismatch');
    f.hft.precisions.mockResolvedValue(some(6)); f.api.registry.chainDecimals = [8]; await expect(f.chain.route('PDEX')).rejects.toThrow('routeMismatch');
    f.hft.tokenContracts.mockResolvedValue(null as any); await expect(f.chain.route('PDEX')).rejects.toThrow('notRegistered');
    delete f.api.tx.hyperFungibleToken.send; await expect(f.chain.route('PDEX')).rejects.toThrow('notRegistered');
    for (const [network, state] of [[TESTNET, 'offline'], [{ ...TESTNET, bridge: null }, 'connected']] as const) {
      const chain = createBridgeChain({ network, state: () => state } as unknown as PolkadexClient); await expect(chain.head()).rejects.toThrow('offline');
    }
    const noAsset = createBridgeChain({ network: { ...TESTNET, assets: { ...TESTNET.assets, USDT: null } }, state: () => 'connected', api: () => f.api } as unknown as PolkadexClient);
    await expect(noAsset.route('USDT')).rejects.toThrow('notRegistered');
    await expect(f.chain.delivered('bad')).rejects.toThrow('invalid');
  });
  test('a pruned source window is inconclusive, while a complete expired window proves absence', async () => {
    const f = setup(); f.api.rpc.chain.getHeader = async () => ({ number: codec(10000) });
    f.api.rpc.chain.getBlockHash = async () => codec('0x0000');
    expect(await f.chain.source(COMMITMENT, 10, '0x4800', 'sender')).toEqual({ state: 'pending' });
    expect(await f.chain.localSwap!(COMMITMENT, 10, '0x2e00', 'sender', 'PDEX', 'USDT')).toEqual({ state: 'pending' });
    f.api.rpc.chain.getBlockHash = async () => codec('0xblock'); f.api.rpc.chain.getBlock = async () => ({ block: { extrinsics: [] } });
    expect(await f.chain.source(COMMITMENT, 10, '0x4800', 'sender')).toEqual({ state: 'expired' });
    // Review S2 M2: a staged swap absent from a complete, final sending window can never be included.
    expect(await f.chain.localSwap!(COMMITMENT, 10, '0x2e00', 'sender', 'PDEX', 'USDT')).toEqual({ state: 'expired' });
    f.api.rpc.chain.getBlock = async () => ({ block: { extrinsics: [{ hash: codec(COMMITMENT), signer: 'sender', method: codec('0x4800') }] } });
    // Found long final with no readable result: unreadable at its position, never pending for ever (audit MON-12).
    expect(await f.chain.source(COMMITMENT, 10, '0x4800', 'sender')).toEqual({ state: 'unreadable', block: 10 });
  });
  test('resuming a local swap requires finality, the exact signed call, the same owner and the requested pair', async () => {
    const f = setup(), hash = `0x${'78'.repeat(32)}`;
    let finalized = 9, sender = 'owner', recipient = 'owner', callHex = '0x2e00';
    f.api.rpc.chain.getHeader = async (at: unknown) => ({ number: codec(at ? finalized : 10) });
    f.api.rpc.chain.getBlockHash = async () => codec('0xblock');
    f.api.rpc.chain.getBlock = async () => ({ block: { extrinsics: [{ hash: codec(hash), signer: sender, method: { toHex: () => callHex } }] } });
    const event = (section: string, method: string, data: unknown[] = []) => ({ phase: { isApplyExtrinsic: true, asApplyExtrinsic: codec(0) }, event: { section, method, data } });
    f.api.query.system.events = async () => [event('system', 'ExtrinsicSuccess'), event('assetConversion', 'SwapExecuted', [sender, recipient, 100n, 25n, [['Native', 1], [{ WithId: '777001' }, 2]]])];
    expect(await f.chain.localSwap!(hash, 10, '0x2e00', 'owner', 'PDEX', 'USDT')).toEqual({ state: 'pending' });
    finalized = 10;
    expect(await f.chain.localSwap!(hash, 10, '0x2e00', 'owner', 'PDEX', 'USDT')).toEqual({ state: 'complete', received: 25n });
    sender = 'other'; await expect(f.chain.localSwap!(hash, 10, '0x2e00', 'owner', 'PDEX', 'USDT')).rejects.toThrow('changed'); sender = 'owner';
    recipient = 'other'; await expect(f.chain.localSwap!(hash, 10, '0x2e00', 'owner', 'PDEX', 'USDT')).rejects.toThrow('changed'); recipient = 'owner';
    callHex = '0x2e01'; await expect(f.chain.localSwap!(hash, 10, '0x2e00', 'owner', 'PDEX', 'USDT')).rejects.toThrow('changed'); callHex = '0x2e00';
    await expect(f.chain.localSwap!(hash, 10, '0x2e00', 'owner', 'USDT', 'PDEX')).rejects.toThrow('changed');
    f.api.query.system.events = async () => [event('system', 'ExtrinsicFailed', ['failed'])];
    expect(await f.chain.localSwap!(hash, 10, '0x2e00', 'owner', 'PDEX', 'USDT')).toEqual({ state: 'failed' });
    f.api.query.system.events = async () => [];
    expect(await f.chain.localSwap!(hash, 10, '0x2e00', 'owner', 'PDEX', 'USDT')).toEqual({ state: 'pending' });
  });
  test('reads exact pool asset 777001, both registry directions, precisions and explicitly configured zero fee', async () => {
    const f = setup(), r = await f.chain.route('USDT');
    expect(r).toMatchObject({ assetId: '777001', contract: TESTNET.bridge!.tokens.USDT, localDecimals: 6, evmDecimals: 6, tokenFee: 0n });
    expect(f.hft.tokenContracts).toHaveBeenCalledWith({ Evm: 11155111 }, '777001');
    expect(f.hft.contractToAsset).toHaveBeenCalledWith({ Evm: 11155111 }, TESTNET.bridge!.tokens.USDT);
    expect(f.params.bridgeFees).toHaveBeenCalledWith('777001', { Evm: 11155111 });
    f.hft.contractToAsset.mockResolvedValue(some('7'));
    await expect(f.chain.route('USDT')).rejects.toThrow('routeMismatch');
  });
  test('absent fees and older metadata cannot masquerade as zero cost', async () => {
    const f = setup();
    f.params.bridgeFees.mockResolvedValue({ isNone: true, isSome: false });
    await expect(f.chain.route('USDT')).rejects.toThrow('notRegistered');
    delete f.params.bridgeFees;
    await expect(f.chain.route('USDT')).rejects.toThrow('releaseRequired');
  });
  test('does not sign with a stale finalized fee when governance changed the latest state', async () => {
    const f = setup();
    f.api.at = async (block: unknown) => String(block) === '0xfinal' ? f.api : {
      ...f.api, query: { ...f.api.query, ismpParams: { ...f.params, bridgeFees: async () => some(500) } },
    };
    await expect(f.chain.route('USDT')).rejects.toThrow('move.changed');
    f.params.bridgeFees.mockResolvedValue(some(500));
    expect((await f.chain.route('USDT')).tokenFee).toBe(500n);
  });
  test('send parameters encode with actual runtime metadata, not a guessed ABI', () => {
    const fx = JSON.parse(readFileSync(new URL('../fixtures/metadata-393.json', import.meta.url), 'utf8'));
    const registry = new TypeRegistry(), md = new Metadata(registry, fx.metadata);
    registry.setMetadata(md); const decorated = expandMetadata(registry, md);
    const plan: MovePlan = { assetId: '777001', destination: { Evm: 11155111 }, recipient: CONTRACT,
      amount: 1000000n, timeout: 3600, relayerFee: 123n, callData: null };
    const f = setup();
    f.api.tx.hyperFungibleToken.send = (p: MovePlan) => ({ method: decorated.tx.hyperFungibleToken!.send!(p) });
    const bytes = f.chain.describe(plan);
    expect(bytes.slice(0, 6)).toBe('0x4800');
    const decoded = registry.createType('Call', bytes);
    expect(decoded.args[0]!.toJSON()).toMatchObject({ assetId: 777001, destination: { evm: 11155111 }, recipient: CONTRACT, amount: 1000000, timeout: 3600, relayerFee: 123, callData: null });
    expect(() => f.chain.send(plan, '0x4801', { address: 'sender', signer: {} }, { emit() {} })).toThrow('changed');
  });
  test('uses commitment-correlated finalized child-trie receipt, never a balance change', async () => {
    const f = setup(); expect(await f.chain.delivered(COMMITMENT)).toBe(true);
    const args = f.api.rpc.childstate.getStorage.mock.calls[0];
    expect(Buffer.from(args[0].slice(2), 'hex').toString()).toBe(':child_storage:default:ISMPv2');
    expect(Buffer.from(args[1].slice(2, -64), 'hex').toString()).toBe('RequestReceipts');
    expect(args[1].slice(-64)).toBe(COMMITMENT.slice(2)); expect(args[2]).toBe('0xfinal');
    f.api.rpc.childstate.getStorage.mockResolvedValue({ isSome: false }); expect(await f.chain.delivered(COMMITMENT)).toBe(false);
  });
  test('outgoing event requires one exact TokenSent event and a full commitment', () => {
    const event = { event: { section: 'hyperFungibleToken', method: 'TokenSent', data: ['from', 'to', 1n, { evm: 11155111 }, COMMITMENT] } };
    expect(tokenSent([event])).toBe(COMMITMENT); expect(tokenSent([event, event])).toBeNull(); expect(tokenSent([])).toBeNull();
    expect(tokenSent([{ event: { ...event.event, data: [] } }])).toBeNull();
  });
  test('source recovery checks the signed call and only its own events in a finalized block', async () => {
    const f = setup(), hash = `0x${'78'.repeat(32)}`;
    let final = 9;
    f.api.rpc.chain.getHeader = async () => ({ number: codec(final) });
    f.api.rpc.chain.getBlockHash = async () => codec('0xblock');
    f.api.rpc.chain.getBlock = async () => ({ block: { extrinsics: [
      { hash: codec('0xother') }, { hash: codec(hash), signer: 'sender', method: { toHex: () => '0x4800' } },
    ] } });
    const event = (index: number, section: string, method: string, data: unknown[] = []) => ({
      phase: { isApplyExtrinsic: true, asApplyExtrinsic: codec(index) }, event: { section, method, data },
    });
    f.api.query.system.events = async () => [
      event(0, 'system', 'ExtrinsicFailed', ['failure in another transaction']),
      event(1, 'system', 'ExtrinsicSuccess'), event(1, 'hyperFungibleToken', 'TokenSent', ['sender', CONTRACT, 1n, {}, COMMITMENT]),
    ];
    expect(await f.chain.source(hash, 10, '0x4800', 'sender')).toEqual({ state: 'pending' });
    final = 14;
    f.api.rpc.chain.getBlockHash = async (n: number) => codec(n === 12 ? '0xblock' : '0xempty');
    const getBlock = f.api.rpc.chain.getBlock;
    f.api.rpc.chain.getBlock = async (block: string) => block === '0xempty' ? { block: { extrinsics: [] } } : getBlock();
    expect(await f.chain.source(hash, 10, '0x4800', 'sender')).toEqual({ state: 'sent', block: 12, commitment: COMMITMENT });
    await expect(f.chain.source(hash, 10, '0x4801', 'sender')).rejects.toThrow('changed');
    await expect(f.chain.source(hash, 10, '0x4800', 'other')).rejects.toThrow('changed');
    f.api.query.system.events = async () => [event(1, 'system', 'ExtrinsicFailed', ['failed'])];
    expect(await f.chain.source(hash, 10, '0x4800', 'sender')).toEqual({ state: 'failed', block: 12 });
  });
});
describe('the HFT send recipient is exactly 20 bytes at the encoding boundary', () => {
  const plan = (recipient: unknown): MovePlan => ({ assetId: '777001', destination: { Evm: 11155111 }, recipient: recipient as string, amount: 1n, timeout: 0, relayerFee: 0n, callData: null });
  const swap = { from: 'Native', to: { WithId: '777001' } } as any;
  test.each(WRONG_EVM)('refuses %s before any call is built, priced or signed', async (_name, value) => {
    const f = setup(), built = vi.fn(() => ({ method: codec('0x4800'), paymentInfo: async () => ({ partialFee: codec(1) }) }));
    f.api.tx.hyperFungibleToken.send = built; f.api.tx.utility = { batchAll: vi.fn() };
    const spy = vi.spyOn(submission, 'submit');
    try {
      expect(() => f.chain.describe(plan(value))).toThrow('move.evmAddress');
      await expect(f.chain.fee(plan(value), 'sender')).rejects.toThrow('move.evmAddress');
      expect(() => f.chain.send(plan(value), '0x4800', { address: 'sender', signer: {} }, { emit() {} })).toThrow('move.evmAddress');
      expect(() => f.chain.describeSell!({ swap, move: plan(value) })).toThrow('move.evmAddress');
      await expect(f.chain.sellFee!({ swap, move: plan(value) }, 'sender')).rejects.toThrow('move.evmAddress');
      expect(() => f.chain.sendSell!({ swap, move: plan(value) }, '0x4800', { address: 'sender', signer: {} }, { emit() {} })).toThrow('move.evmAddress');
      expect(built).not.toHaveBeenCalled(); expect(f.api.tx.utility.batchAll).not.toHaveBeenCalled(); expect(spy).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });
  test('the encoded call carries exactly the 20 address bytes, lower case, with the real 393 metadata', () => {
    const fx = JSON.parse(readFileSync(new URL('../fixtures/metadata-393.json', import.meta.url), 'utf8'));
    const registry = new TypeRegistry(), md = new Metadata(registry, fx.metadata);
    registry.setMetadata(md); const decorated = expandMetadata(registry, md);
    const f = setup(); f.api.tx.hyperFungibleToken.send = (p: MovePlan) => ({ method: decorated.tx.hyperFungibleToken!.send!(p) });
    const mixed = '0x52908400098527886E0F7030069857D2E4169EE7';
    const decoded = registry.createType('Call', f.chain.describe(plan(mixed)));
    const recipient = (decoded.args[0] as any).recipient.toU8a(true) as Uint8Array;
    expect(recipient.length).toBe(20);
    expect((decoded.args[0]!.toJSON() as any).recipient).toBe(mixed.toLowerCase());
  });
});
describe('move capability from live metadata', () => {
  test('spec 393 metadata lacks the fee storages, so moves are not offered', () => {
    const fx = JSON.parse(readFileSync(new URL('../fixtures/metadata-393.json', import.meta.url), 'utf8'));
    const registry = new TypeRegistry(), md = new Metadata(registry, fx.metadata);
    registry.setMetadata(md); const decorated = expandMetadata(registry, md);
    expect(decorated.query.ismpParams?.coprocessor).toBeTruthy(); expect(decorated.query.ismpParams?.bridgeFees).toBeUndefined();
    const api = { tx: decorated.tx, query: decorated.query };
    const chain = createBridgeChain({ api: () => api, network: TESTNET, state: () => 'connected' } as unknown as PolkadexClient);
    expect(chain.ready()).toBe(false);
  });
  test('ready only with the send call and every fee storage, while connected and configured', () => {
    expect(setup().chain.ready()).toBe(true);
    const variants: Array<(api: any) => void> = [
      (api) => { delete api.tx.hyperFungibleToken; }, (api) => { api.tx.hyperFungibleToken = {}; },
      (api) => { delete api.query.ismpParams; }, (api) => { delete api.query.ismpParams.bridgeFees; },
      (api) => { delete api.query.ismpParams.feeCollector; }, (api) => { delete api.query.ismpParams.coprocessor; },
    ];
    for (const change of variants) { const f = setup(); change(f.api); expect(f.chain.ready()).toBe(false); }
    const f = setup();
    expect(createBridgeChain({ api: () => f.api, network: TESTNET, state: () => 'connecting' } as unknown as PolkadexClient).ready()).toBe(false);
    expect(createBridgeChain({ api: () => f.api, network: { ...TESTNET, bridge: null }, state: () => 'connected' } as unknown as PolkadexClient).ready()).toBe(false);
  });
});
