import { describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { Metadata, TypeRegistry, expandMetadata } from '@polkadot/types';
import { createBridgeChain, sellFacts, type MovePlan, type SellPlan } from '../../src/bridge/polkadex.ts';
import type { PolkadexClient } from '../../src/chain/client.ts';
import type { SwapPlan } from '../../src/chain/swapTx.ts';
import { TESTNET } from '../../src/config/networks.ts';
import * as submission from '../../src/chain/submit.ts';

const ETH = `0x${'12'.repeat(20)}`, COMMITMENT = `0x${'34'.repeat(32)}`, SENDER = 'sender';
const codec = (v: unknown) => ({ toString: () => String(v), toHex: () => String(v) });
const swap: SwapPlan = { kind: 'exactIn', path: ['Native', { WithId: '777001' }], amountIn: 100_000_000_000_000n, amountOutMin: 17_000_000n, amountOut: 17_100_000n, amountInMax: 0n, sendTo: SENDER, keepAlive: true };
const move: MovePlan = { assetId: '777001', destination: { Evm: 11155111 }, recipient: ETH, amount: 16_999_900n, timeout: 86400, relayerFee: 0n, callData: null };
const plan: SellPlan = { swap, move };
const swapEvent = (who = SENDER, to = SENDER, out: unknown = 17_050_000n, last: unknown = { WithId: '777001' }) =>
  ({ event: { section: 'assetConversion', method: 'SwapExecuted', data: [who, to, 100n, out, [['Native', 100n], [last, out]]] } });
const sentEvent = (amount: unknown = 16_999_900n) => ({ event: { section: 'hyperFungibleToken', method: 'TokenSent', data: [SENDER, ETH, amount, {}, COMMITMENT] } });

function decorated() {
  const fx = JSON.parse(readFileSync(new URL('../fixtures/metadata-393.json', import.meta.url), 'utf8'));
  const registry = new TypeRegistry(), md = new Metadata(registry, fx.metadata);
  registry.setMetadata(md);
  return { registry, d: expandMetadata(registry, md) };
}

describe('one-approval sell batch (FR-R4)', () => {
  test('encodes utility.batch_all of the exact-in swap then the move, with the runtime metadata', () => {
    const { registry, d } = decorated();
    // Decorated calls stand in for api.tx; the outer call is wrapped like a submittable.
    const api: any = { tx: { assetConversion: d.tx.assetConversion, hyperFungibleToken: d.tx.hyperFungibleToken, utility: { batchAll: (calls: unknown[]) => ({ method: d.tx.utility!.batchAll!(calls) }) } } };
    const chain = createBridgeChain({ api: () => api, network: TESTNET, state: () => 'connected' } as unknown as PolkadexClient);
    const bytes = chain.describeSell!({ ...plan, swap: { ...swap, sendTo: '5C4hrfjw9DjXZTzV3MwzrrAr9P1MJhSrvWGWqi1eSuyUpnhM' } });
    const call = registry.createType('Call', bytes);
    expect(`${call.section}.${call.method}`).toBe('utility.batchAll');
    const calls = (call.args[0] as any).toArray().map((c: any) => `${c.section}.${c.method}`);
    expect(calls).toEqual(['assetConversion.swapExactTokensForTokens', 'hyperFungibleToken.send']);
    const [s, m] = (call.args[0] as any).toArray();
    expect(s.args[1].toString()).toBe(swap.amountIn.toString()); expect(s.args[2].toString()).toBe(swap.amountOutMin.toString()); expect(s.args[4].toJSON()).toBe(true);
    expect(m.args[0].toJSON()).toMatchObject({ assetId: 777001, recipient: ETH, amount: 16_999_900, timeout: 86400 });
  });
  test('fee and sending use the same batch; the reviewed bytes must match', async () => {
    const paymentInfo = vi.fn(async () => ({ partialFee: codec(777) }));
    const batchAll = vi.fn((calls: unknown[]) => ({ method: codec(`0x0102${calls.length}`), paymentInfo }));
    const api: any = {
      tx: { utility: { batchAll }, assetConversion: { swapExactTokensForTokens: vi.fn(() => 'swap') }, hyperFungibleToken: { send: vi.fn(() => 'send') } },
      registry: {}, rpc: { chain: { getHeader: async () => ({ number: codec(10) }), subscribeNewHeads: async () => () => {} } },
    };
    const chain = createBridgeChain({ api: () => api, network: TESTNET, state: () => 'connected' } as unknown as PolkadexClient);
    expect(await chain.sellFee!(plan, SENDER)).toBe(777n); expect(paymentInfo).toHaveBeenCalledWith(SENDER);
    expect(batchAll).toHaveBeenLastCalledWith(['swap', 'send']);
    expect(api.tx.assetConversion.swapExactTokensForTokens).toHaveBeenCalledWith(swap.path, swap.amountIn, swap.amountOutMin, SENDER, true);
    expect(() => chain.sendSell!(plan, '0xother', { address: SENDER, signer: {} }, { emit() {} })).toThrow('move.changed');
    const spy = vi.spyOn(submission, 'submit').mockReturnValue({ done: Promise.resolve(), cancelWatch() {} });
    try {
      const hooks = { emit: vi.fn(), beforeWallet: vi.fn(), onWalletRequest: vi.fn(), onTxHash: vi.fn(), onSentBlock: vi.fn(), onIncluded: vi.fn() };
      chain.sendSell!(plan, '0x01022', { address: SENDER, signer: {} }, hooks);
      const opts = spy.mock.calls.at(-1)![5]!; expect(opts.beforeWallet).toBe(hooks.beforeWallet); expect(opts.onTxHash).toBe(hooks.onTxHash);
      expect(await opts.currentHead!()).toBe(10);
    } finally { spy.mockRestore(); }
  });
  test('reads the executed swap and the amount sent from our own events only', () => {
    expect(sellFacts([swapEvent(), sentEvent()], SENDER, TESTNET)).toEqual({ swapOut: 17_050_000n, sentAmount: 16_999_900n });
    expect(sellFacts([swapEvent(), swapEvent(), sentEvent()], SENDER, TESTNET)).toEqual({ sentAmount: 16_999_900n });
    expect(sellFacts([swapEvent('other'), sentEvent()], SENDER, TESTNET)).toEqual({ sentAmount: 16_999_900n });
    expect(sellFacts([swapEvent(SENDER, 'other'), sentEvent()], SENDER, TESTNET)).toEqual({ sentAmount: 16_999_900n });
    expect(sellFacts([swapEvent(SENDER, SENDER, 1n, 'Native'), sentEvent()], SENDER, TESTNET)).toEqual({ sentAmount: 16_999_900n });
    expect(sellFacts([swapEvent(SENDER, SENDER, null), sentEvent()], SENDER, TESTNET)).toEqual({ sentAmount: 16_999_900n });
    expect(sellFacts([swapEvent()], SENDER, TESTNET)).toEqual({ swapOut: 17_050_000n });
    expect(sellFacts([swapEvent(), sentEvent('not a number')], SENDER, TESTNET)).toEqual({ swapOut: 17_050_000n });
    expect(sellFacts([swapEvent(), sentEvent(), sentEvent()], SENDER, TESTNET)).toEqual({ swapOut: 17_050_000n });
  });
  test('source reports the sell facts only when asked, and a failed batch item is a failure', async () => {
    const hash = `0x${'78'.repeat(32)}`;
    const ev = (section: string, method: string, data: unknown[] = []) => ({ phase: { isApplyExtrinsic: true, asApplyExtrinsic: codec(0) }, event: { section, method, data } });
    let events = [ev('system', 'ExtrinsicSuccess'), { ...swapEvent(), phase: { isApplyExtrinsic: true, asApplyExtrinsic: codec(0) } }, { ...sentEvent(), phase: { isApplyExtrinsic: true, asApplyExtrinsic: codec(0) } }];
    const api: any = {
      registry: { findMetaError: () => ({ section: 'assetConversion', name: 'ProvidedMinimumNotSufficientForSwap' }) },
      query: { system: { events: async () => events } },
      rpc: { chain: { getHeader: async () => ({ number: codec(10) }), getFinalizedHead: async () => '0xfinal', getBlockHash: async () => codec('0xblock'),
        getBlock: async () => ({ block: { extrinsics: [{ hash: codec(hash), signer: SENDER, method: { toHex: () => '0x0102' } }] } }) } },
    };
    api.at = async () => api;
    const chain = createBridgeChain({ api: () => api, network: TESTNET, state: () => 'connected' } as unknown as PolkadexClient);
    expect(await chain.source(hash, 10, '0x0102', SENDER)).toEqual({ state: 'sent', block: 10, commitment: COMMITMENT });
    expect(await chain.source(hash, 10, '0x0102', SENDER, true)).toEqual({ state: 'sent', block: 10, commitment: COMMITMENT, swapOut: 17_050_000n, sentAmount: 16_999_900n });
    const moduleError = { isModule: true, asModule: {} };
    for (const failed of [
      [ev('utility', 'BatchInterrupted', [0, moduleError]), ev('system', 'ExtrinsicSuccess')],
      [ev('utility', 'ItemFailed', [moduleError]), ev('system', 'ExtrinsicSuccess')],
      [ev('system', 'ExtrinsicFailed', [moduleError])],
    ]) { events = failed; expect(await chain.source(hash, 10, '0x0102', SENDER, true)).toEqual({ state: 'failed', block: 10 }); }
    events = [{ ...swapEvent(), phase: { isApplyExtrinsic: true, asApplyExtrinsic: codec(0) } }, { ...sentEvent(), phase: { isApplyExtrinsic: true, asApplyExtrinsic: codec(0) } }];
    expect(await chain.source(hash, 10, '0x0102', SENDER, true)).toEqual({ state: 'pending' });
  });
});
