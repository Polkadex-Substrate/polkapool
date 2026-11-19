// Audit MON-17: with fees paid in USDT the fee swap emits its own SwapExecuted
// before the user's, among the same extrinsic's events. The result shown and
// saved is the event whose amount equals the plan's exact side (amount_in for
// exact-in, amount_out for exact-out), never simply the first; a check from
// Activity applies the same pair rule as the live path.
import { describe, expect, test, vi } from 'vitest';
import { readSwapExecuted } from '../../src/chain/events.ts';
import { verifyByHash, type BlockSource } from '../../src/chain/verifyTx.ts';
import type { ActivityRecord } from '../../src/core/activity/activity.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { recheckActivity } from '../../src/features/activity/recheck.ts';
import { ALICE } from '../helpers/moveSetup.ts';
import { fakeSession, memoryStorage, TX_HASH } from '../helpers/fakeSession.ts';

const ev = (section: string, method: string, data: unknown[] = []) => ({ event: { section, method, data } });
const c = (v: unknown) => ({ toString: () => String(v) });
const USDT = { WithId: '777001' };
// USDT to PDEX: the fee swap buys 0.02 PDEX for 4 USDT units first, then the user's swap.
const feeSwap = ev('assetConversion', 'SwapExecuted', ['w', 'w', c(4n), c(20_000_000_000n), [[USDT, 4], ['Native', 20_000_000_000]]]);
const userSwap = ev('assetConversion', 'SwapExecuted', ['w', 'w', c(10_000_000n), c(54n * 10n ** 12n), [[USDT, 10_000_000], ['Native', 54n * 10n ** 12n]]]);

describe('the user swap among the extrinsic events', () => {
  test('exact-in picks the event whose amount in is the plan amount; exact-out the one whose amount out is', () => {
    expect(readSwapExecuted([feeSwap, userSwap], { kind: 'exactIn', amount: 10_000_000n })).toMatchObject({ amountIn: 10_000_000n, amountOut: 54n * 10n ** 12n });
    expect(readSwapExecuted([feeSwap, userSwap], { kind: 'exactOut', amount: 54n * 10n ** 12n })).toMatchObject({ amountIn: 10_000_000n });
  });
  test('no event with the plan amount: none, so the result says unreadable instead of showing the fee swap', () => {
    expect(readSwapExecuted([feeSwap], { kind: 'exactIn', amount: 10_000_000n })).toBeNull();
    expect(readSwapExecuted([ev('assetConversion', 'SwapExecuted', ['w', 'w'])], { kind: 'exactIn', amount: 1n })).toBeNull();
  });
  test('by hash: the same choice', async () => {
    const H = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
    const src: BlockSource = {
      bestNumber: async () => 200, finalizedNumber: async () => 190, blockHash: async (n) => H(n),
      extrinsicHashes: async (h) => (h === H(105) ? [TX_HASH] : []),
      events: async () => [{ index: 0, record: feeSwap }, { index: 0, record: userSwap }, { index: 0, record: ev('system', 'ExtrinsicSuccess', [{}]) }],
    };
    const r = await verifyByHash(src, TX_HASH, 100, 64, {}, { kind: 'exactIn', amount: 10_000_000n });
    expect(r).toMatchObject({ found: true, swap: { amountIn: 10_000_000n, amountOut: 54n * 10n ** 12n } });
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
    const svc = { activity, session: f.session, net: TESTNET, factories: { now: () => 1000 } as AppServicesValue['factories'] };
    return { verify, svc, activity };
  }
  test('asks for the event with the plan amount on its exact side', async () => {
    const r = run(base, { amountIn: 10_000_000n, amountOut: 5n, pathFirst: USDT, pathLast: 'Native' });
    expect(await recheckActivity(r.svc, base)).toBe('found');
    expect(r.verify).toHaveBeenCalledWith(TX_HASH, 10, { kind: 'exactIn', amount: 10_000_000n });
    expect(r.activity.getSnapshot()[0]!.amounts).toMatchObject({ inActual: '10000000', outActual: '5' });
    const out = { ...base, amounts: { out: '7', inMax: '9' }, pair: { from: 'USDT', to: 'PDEX', kind: 'exactOut' } } as ActivityRecord;
    const r2 = run(out, { amountIn: 8n, amountOut: 7n, pathFirst: USDT, pathLast: 'Native' });
    await recheckActivity(r2.svc, out);
    expect(r2.verify).toHaveBeenCalledWith(TX_HASH, 10, { kind: 'exactOut', amount: 7n });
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
  });
  test('a network with no USDT configured never takes a USDT event as this swap', async () => {
    const r = run(base, { amountIn: 10_000_000n, amountOut: 5n, pathFirst: USDT, pathLast: 'Native' });
    const svc = { ...r.svc, net: { ...TESTNET, assets: { ...TESTNET.assets, USDT: null } } };
    expect(await recheckActivity(svc, base)).toBe('found');
    expect(r.activity.getSnapshot()[0]!.amounts.inActual).toBeUndefined();
  });
});
