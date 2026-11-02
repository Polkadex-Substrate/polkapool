import { describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { Metadata, TypeRegistry, expandMetadata } from '@polkadot/types';
import { createBridgeChain, tokenSent, type MovePlan } from '../../src/bridge/polkadex.ts';
import type { PolkadexClient } from '../../src/chain/client.ts';
import { TESTNET } from '../../src/config/networks.ts';

const CONTRACT = `0x${'12'.repeat(20)}`, COMMITMENT = `0x${'34'.repeat(32)}`;
const codec = (v: unknown) => ({ toString: () => String(v), toHex: () => String(v) });
const some = (v: unknown) => ({ isSome: true, isNone: false, unwrap: () => codec(v) });
function setup() {
  const hft = {
    tokenContracts: vi.fn(async () => some(CONTRACT)), precisions: vi.fn(async () => some(6)),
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
  test('reads exact pool asset 777001, both registry directions, precisions and explicitly configured zero fee', async () => {
    const f = setup(), r = await f.chain.route('USDT');
    expect(r).toMatchObject({ assetId: '777001', contract: CONTRACT, localDecimals: 6, evmDecimals: 6, tokenFee: 0n });
    expect(f.hft.tokenContracts).toHaveBeenCalledWith({ Evm: 11155111 }, '777001');
    expect(f.hft.contractToAsset).toHaveBeenCalledWith({ Evm: 11155111 }, CONTRACT);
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
    final = 10;
    expect(await f.chain.source(hash, 10, '0x4800', 'sender')).toEqual({ state: 'sent', commitment: COMMITMENT });
    await expect(f.chain.source(hash, 10, '0x4801', 'sender')).rejects.toThrow('changed');
    await expect(f.chain.source(hash, 10, '0x4800', 'other')).rejects.toThrow('changed');
    f.api.query.system.events = async () => [event(1, 'system', 'ExtrinsicFailed', ['failed'])];
    expect(await f.chain.source(hash, 10, '0x4800', 'sender')).toEqual({ state: 'failed' });
  });
});
