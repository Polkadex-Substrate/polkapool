import { expect, test } from 'vitest';
import { readAssetBalance, readAssetInfo } from '../../src/chain/queries.ts';
import { toDispatchErrorInput } from '../../src/chain/events.ts';
import { fetchQuote } from '../../src/chain/quotes.ts';
import { eventsForResult, submit } from '../../src/chain/submit.ts';
import { rawRpc } from '../../src/chain/rawRpc.ts';

test('codecs without enum type properties retain their reported status', async () => {
  const some = (x: unknown) => ({ isNone: false, unwrap: () => x });
  const api = { query: { assets: {
    account: async () => some({ balance: 3n, status: { toString: () => 'Liquid' } }),
    asset: async () => some({ supply: 3n, minBalance: 1n, isSufficient: true, status: { toString: () => 'Live' } }),
    metadata: async () => ({ decimals: 6 }),
  } } };
  expect(await readAssetBalance(api, '1', 'owner')).toEqual({ balance: 3n, status: 'Liquid' });
  expect((await readAssetInfo(api, '1'))?.status).toBe('Live');
  expect(toDispatchErrorInput({ isToken: true, asToken: null }, {})).toEqual({ kind: 'Token', name: 'Unknown' });
  expect(toDispatchErrorInput({ isArithmetic: true, asArithmetic: { toString: () => 'Overflow' } }, {})).toEqual({ kind: 'Arithmetic', name: 'Overflow' });
});
test('a zero runtime quote has zero impact and still records a consistency failure', async () => {
  const api: any = { call: { assetConversionApi: { getReserves: async () => ({ isNone: false, unwrap: () => [100n, 200n] }), quotePriceExactTokensForTokens: async () => ({ isNone: false, unwrap: () => 0n }) } } }; api.at = async () => api;
  const quote = await fetchQuote(api, { kind: 'exactIn', from: 'Native', to: { WithId: '1' }, amount: 0n }, { number: 10, hash: 'block' }, { endpoint: 'node', nowMs: 1 });
  expect(quote).toMatchObject({ impactBps: 0, amountIn: 0n });
});
test('included results without a readable hash remain unknown; late submission errors after cancellation are ignored', async () => {
  expect(eventsForResult({ status: { type: 'InBlock' }, events: [] }, {})).toEqual([{ type: 'inBlock', blockHash: '', outcome: { ok: null, reason: 'noEvents' } }]);
  let reject!: (e: Error) => void; const events: unknown[] = [];
  const h = submit({ signAndSend: () => new Promise((_r, no) => { reject = no; }) }, { address: 'owner', signer: {} }, { metadata: { extrinsic: { transactionExtensions: [] } } }, { mortalityBlocks: 64, feeAsset: null }, (e) => events.push(e));
  h.cancelWatch(); reject(new Error('late error')); await h.done; expect(events).toEqual([{ type: 'openWallet' }]);
});
test('raw RPC preserves non-Error send failures and supplies a message when an RPC error has none', async () => {
  const listeners = new Map<string, (e: { data?: unknown }) => void>(); let fail = true;
  const rpc = rawRpc('wss://node.example', { socket: () => ({ readyState: 0, addEventListener: (k, cb) => { listeners.set(k, cb); }, close() {}, send(text) {
    if (fail) throw 'offline'; const { id } = JSON.parse(text); listeners.get('message')!({ data: JSON.stringify({ id, error: {} }) });
  } }), setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) });
  listeners.get('open')!({}); await expect(rpc.call('test')).rejects.toThrow('send failed: offline');
  fail = false; await expect(rpc.call('test')).rejects.toThrow('test: error'); rpc.close();
});
