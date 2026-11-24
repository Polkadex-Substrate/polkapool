// Audit MON-17: with fees paid in USDT the fee swap emits its own SwapExecuted
// before the user's, among the same extrinsic's events. The result shown and
// saved is the event whose amount equals the plan's exact side (amount_in for
// exact-in, amount_out for exact-out), never simply the first; a check from
// Activity applies the same pair rule as the live path.
import { describe, expect, test, vi } from 'vitest';
import { TypeRegistry } from '@polkadot/types';
import { readSwapExecuted, type KindJson, type SwapWant } from '../../src/chain/events.ts';
import { verifyByHash, type BlockSource } from '../../src/chain/verifyTx.ts';
import type { ActivityRecord } from '../../src/core/activity/activity.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { recheckActivity } from '../../src/features/activity/recheck.ts';
import { ALICE, hash } from '../helpers/moveSetup.ts';
import { fakeSession, memoryStorage, TX_HASH } from '../helpers/fakeSession.ts';

const ev = (section: string, method: string, data: unknown[] = []) => ({ event: { section, method, data } });
const c = (v: unknown) => ({ toString: () => String(v) });
const USDT = { WithId: '777001' };
const registry = new TypeRegistry();
// The signer's public key (ALICE) and another account's, as the AccountId32 codecs the api gives.
const SIGNER = new Uint8Array(32).fill(7);
const OTHER = new Uint8Array(32).fill(9);
const acc = (pk: Uint8Array) => registry.createType('AccountId32', pk);
const swapEv = (who: Uint8Array, to: Uint8Array, a: bigint, b: bigint, path: [unknown, unknown]) =>
  ev('assetConversion', 'SwapExecuted', [acc(who), acc(to), c(a), c(b), [[path[0], a], [path[1], b]]]);
const U2P: [KindJson, KindJson] = [USDT, 'Native'];
const P2U: [KindJson, KindJson] = ['Native', USDT];
const want = (kind: 'exactIn' | 'exactOut', amount: bigint, path = U2P, account = SIGNER): SwapWant => ({ kind, amount, account, path });
// USDT to PDEX: the fee swap buys 0.02 PDEX for 4 USDT units first, then the user's swap.
const feeSwap = swapEv(SIGNER, SIGNER, 4n, 20_000_000_000n, [USDT, 'Native']);
const userSwap = swapEv(SIGNER, SIGNER, 10_000_000n, 54n * 10n ** 12n, [USDT, 'Native']);

describe('the user swap among the extrinsic events', () => {
  test('exact-in picks the event whose amount in is the plan amount; exact-out the one whose amount out is', () => {
    expect(readSwapExecuted([feeSwap, userSwap], want('exactIn', 10_000_000n))).toMatchObject({ amountIn: 10_000_000n, amountOut: 54n * 10n ** 12n });
    expect(readSwapExecuted([feeSwap, userSwap], want('exactOut', 54n * 10n ** 12n))).toMatchObject({ amountIn: 10_000_000n });
  });
  test('no event with the plan amount: none, so the result says unreadable instead of showing the fee swap', () => {
    expect(readSwapExecuted([feeSwap], want('exactIn', 10_000_000n))).toBeNull();
    expect(readSwapExecuted([ev('assetConversion', 'SwapExecuted', [acc(SIGNER), acc(SIGNER)])], want('exactIn', 1n))).toBeNull();
  });
  test('by hash: the same choice', async () => {
    const H = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
    const src: BlockSource = {
      bestNumber: async () => 200, finalizedNumber: async () => 190, blockHash: async (n) => H(n),
      extrinsicHashes: async (h) => (h === H(105) ? [TX_HASH] : []),
      events: async () => [{ index: 0, record: feeSwap }, { index: 0, record: userSwap }, { index: 0, record: ev('system', 'ExtrinsicSuccess', [{}]) }],
    };
    const r = await verifyByHash(src, TX_HASH, 100, 64, {}, want('exactIn', 10_000_000n));
    expect(r).toMatchObject({ found: true, swap: { amountIn: 10_000_000n, amountOut: 54n * 10n ** 12n } });
  });
});

// Roadmap S8-2: the fee swap (fee in USDT) is by and to the signer and can carry
// the plan's exact amount. The match is on the signer (who and send_to), the
// plan's pair at both ends and the exact side; where a fee swap still ties,
// its place in the extrinsic decides (the fee swap runs before the call, a
// refund swap after it).
describe('S8-2: signer, pair and exact side', () => {
  const X = 20_000_000_000n; // the plan's exact amount, equal to the fee swap's PDEX out
  test('exact-out USDT to PDEX whose amount out equals the fee swap\'s: the user swap (after the fee swap) is the result', () => {
    const fee = swapEv(SIGNER, SIGNER, 4n, X, [USDT, 'Native']);
    const user = swapEv(SIGNER, SIGNER, 5n, X, [USDT, 'Native']);
    expect(readSwapExecuted([fee, user], want('exactOut', X))).toMatchObject({ amountIn: 5n, amountOut: X });
  });
  test('exact-in USDT to PDEX whose amount in equals the fee swap\'s: the user swap', () => {
    const fee = swapEv(SIGNER, SIGNER, 4n, X, [USDT, 'Native']);
    const user = swapEv(SIGNER, SIGNER, 4n, X - 1n, [USDT, 'Native']);
    expect(readSwapExecuted([fee, user], want('exactIn', 4n))).toMatchObject({ amountIn: 4n, amountOut: X - 1n });
  });
  test('exact-in PDEX to USDT whose amount in equals a refund swap after it: the user swap (before the refund)', () => {
    const user = swapEv(SIGNER, SIGNER, X, 9n, ['Native', USDT]);
    const refund = swapEv(SIGNER, SIGNER, X, 3n, ['Native', USDT]);
    expect(readSwapExecuted([user, refund], want('exactIn', X, P2U))).toMatchObject({ amountOut: 9n });
  });
  test('a fee swap for the other pair direction with the plan amount is not the result', () => {
    const fee = swapEv(SIGNER, SIGNER, X, 4n, [USDT, 'Native']);
    const user = swapEv(SIGNER, SIGNER, X, 7n, ['Native', USDT]);
    expect(readSwapExecuted([fee, user], want('exactIn', X, P2U))).toMatchObject({ amountOut: 7n, pathFirst: 'Native' });
    expect(readSwapExecuted([fee], want('exactIn', X, P2U))).toBeNull();
  });
  test('a swap by another account, or sent to another account, is never the result', () => {
    const other = swapEv(OTHER, SIGNER, 10_000_000n, 1n, [USDT, 'Native']);
    const elsewhere = swapEv(SIGNER, OTHER, 10_000_000n, 2n, [USDT, 'Native']);
    expect(readSwapExecuted([other, elsewhere, userSwap], want('exactIn', 10_000_000n))).toMatchObject({ amountOut: 54n * 10n ** 12n });
    expect(readSwapExecuted([other, elsewhere], want('exactIn', 10_000_000n))).toBeNull();
  });
  test('an account that cannot be read is not the signer', () => {
    const odd = ev('assetConversion', 'SwapExecuted', ['w', { toU8a: () => { throw new Error('x'); } }, c(10_000_000n), c(1n), [[USDT, 1], ['Native', 1]]]);
    const short = ev('assetConversion', 'SwapExecuted', [{ toU8a: () => new Uint8Array(4) }, acc(SIGNER), c(10_000_000n), c(1n), [[USDT, 1], ['Native', 1]]]);
    expect(readSwapExecuted([odd, short], want('exactIn', 10_000_000n))).toBeNull();
    expect(readSwapExecuted([userSwap], want('exactIn', 10_000_000n, U2P, new Uint8Array(0)))).toBeNull();
  });
  test('an event with an unreadable path is not the result when a pair is wanted', () => {
    const bad = ev('assetConversion', 'SwapExecuted', [acc(SIGNER), acc(SIGNER), c(10_000_000n), c(1n), { [Symbol.iterator]: () => { throw new Error('x'); } }]);
    expect(readSwapExecuted([bad], want('exactIn', 10_000_000n))).toBeNull();
  });
  test('the fee swap of runtime 394 (SwapCreditExecuted, no account) is never read as the result', () => {
    const credit = ev('assetConversion', 'SwapCreditExecuted', [c(4n), c(X), [[USDT, 4], ['Native', X]]]);
    expect(readSwapExecuted([credit], want('exactOut', X))).toBeNull();
  });
  test('two matching swaps where neither end is PDEX cannot be told apart: none', () => {
    const A = { WithId: '1' }, B = { WithId: '2' };
    const one = swapEv(SIGNER, SIGNER, 3n, 4n, [A, B]);
    const two = swapEv(SIGNER, SIGNER, 3n, 5n, [A, B]);
    expect(readSwapExecuted([one, two], want('exactIn', 3n, [A, B]))).toBeNull();
    expect(readSwapExecuted([one], want('exactIn', 3n, [A, B]))).toMatchObject({ amountOut: 4n });
  });
});

describe('Activity check of a swap', () => {
  const base: ActivityRecord = { v: 1, id: 'abcd1234', network: TESTNET.id, account: ALICE, kind: 'swap', state: 'inBlock', createdMs: 1, updatedMs: 1,
    legs: [{ chain: 'polkadex', kind: 'swap', state: 'inBlock', txHash: TX_HASH, sentBlock: 10 }],
    amounts: { in: '10000000', outMin: '1' }, pair: { from: 'USDT', to: 'PDEX', kind: 'exactIn' }, appCommit: 'test', supportCode: '0xabcd1234' };
  function run(record: ActivityRecord, swap: { amountIn: bigint; amountOut: bigint; pathFirst: 'Native' | { WithId: string }; pathLast: 'Native' | { WithId: string } }) {
    const f = fakeSession(), activity = new ActivityStore(memoryStorage(), TESTNET.id);
    activity.upsert(record);
    const verify = vi.spyOn(f.session, 'verify').mockResolvedValue({ found: true, blockHash: `0x${'01'.repeat(32)}`, blockNumber: 11, finalized: true, outcome: { ok: true }, swap, liquidity: null, feePaid: 1n });
    const svc = { activity, session: f.session, net: TESTNET, hash: hash as AppServicesValue['hash'], factories: { now: () => 1000 } as AppServicesValue['factories'] };
    return { verify, svc, activity };
  }
  test('asks for the event by the record\'s account, with its pair and the plan amount on its exact side', async () => {
    const r = run(base, { amountIn: 10_000_000n, amountOut: 5n, pathFirst: USDT, pathLast: 'Native' });
    expect(await recheckActivity(r.svc, base)).toBe('found');
    expect(r.verify).toHaveBeenCalledWith(TX_HASH, 10, { kind: 'exactIn', amount: 10_000_000n, account: SIGNER, path: [USDT, 'Native'] });
    expect(r.activity.getSnapshot()[0]!.amounts).toMatchObject({ inActual: '10000000', outActual: '5' });
    const out = { ...base, amounts: { out: '7', inMax: '9' }, pair: { from: 'USDT', to: 'PDEX', kind: 'exactOut' } } as ActivityRecord;
    const r2 = run(out, { amountIn: 8n, amountOut: 7n, pathFirst: USDT, pathLast: 'Native' });
    await recheckActivity(r2.svc, out);
    expect(r2.verify).toHaveBeenCalledWith(TX_HASH, 10, { kind: 'exactOut', amount: 7n, account: SIGNER, path: [USDT, 'Native'] });
  });
  test('an event for another pair is not saved as the result (the live pair rule)', async () => {
    const r = run(base, { amountIn: 10_000_000n, amountOut: 5n, pathFirst: 'Native', pathLast: USDT });
    expect(await recheckActivity(r.svc, base)).toBe('found');
    const saved = r.activity.getSnapshot()[0]!;
    expect(saved.state).toBe('finalized');
    expect(saved.amounts.inActual).toBeUndefined();
    expect(saved.amounts.outActual).toBeUndefined();
  });
  test('a swap record without its pair or its exact amount is checked without a wanted amount, and no result is saved without the pair', async () => {
    const { pair: _p, ...noPair } = base;
    const r = run(noPair as ActivityRecord, { amountIn: 10_000_000n, amountOut: 5n, pathFirst: USDT, pathLast: 'Native' });
    expect(await recheckActivity(r.svc, noPair as ActivityRecord)).toBe('found');
    expect(r.verify).toHaveBeenCalledWith(TX_HASH, 10);
    expect(r.activity.getSnapshot()[0]!.amounts.inActual).toBeUndefined();
    const noIn = { ...base, amounts: { outMin: '1' } };
    const r2 = run(noIn, { amountIn: 10_000_000n, amountOut: 5n, pathFirst: USDT, pathLast: 'Native' });
    await recheckActivity(r2.svc, noIn);
    expect(r2.verify.mock.calls[0]).toEqual([TX_HASH, 10]);
    expect(r2.activity.getSnapshot()[0]!.amounts.inActual).toBeUndefined();
  });
  test('without the account\'s key (hash not loaded, or an account that does not decode) no result is saved', async () => {
    const r = run(base, { amountIn: 10_000_000n, amountOut: 5n, pathFirst: USDT, pathLast: 'Native' });
    expect(await recheckActivity({ ...r.svc, hash: null }, base)).toBe('found');
    expect(r.verify.mock.calls[0]).toEqual([TX_HASH, 10]);
    expect(r.activity.getSnapshot()[0]!.amounts.inActual).toBeUndefined();
    const odd = { ...base, account: 'not-an-address' };
    const r2 = run(odd, { amountIn: 10_000_000n, amountOut: 5n, pathFirst: USDT, pathLast: 'Native' });
    await recheckActivity(r2.svc, odd);
    expect(r2.verify.mock.calls[0]).toEqual([TX_HASH, 10]);
    expect(r2.activity.getSnapshot()[0]!.amounts.inActual).toBeUndefined();
  });
  test('a network with no USDT configured never takes a USDT event as this swap', async () => {
    const r = run(base, { amountIn: 10_000_000n, amountOut: 5n, pathFirst: USDT, pathLast: 'Native' });
    const svc = { ...r.svc, net: { ...TESTNET, assets: { ...TESTNET.assets, USDT: null } } };
    expect(await recheckActivity(svc, base)).toBe('found');
    expect(r.verify.mock.calls[0]).toEqual([TX_HASH, 10]);
    expect(r.activity.getSnapshot()[0]!.amounts.inActual).toBeUndefined();
  });
});
