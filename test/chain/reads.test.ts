// queries.ts, quotes.ts, swapTx.ts planning, with fake api objects shaped like
// polkadot.js codecs. The quote fake answers exactly as testnet did.

import { describe, expect, test } from 'vitest';
import {
  readAssetBalance, readAssetInfo, readBlockTimeMs, readConsumerLimit, readLpBalance, readLpSupply, readNativeBalance, readPoolLpToken, readReserves,
} from '../../src/chain/queries.ts';
import { fetchQuote } from '../../src/chain/quotes.ts';
import { planSwap, PlanError } from '../../src/chain/swapTx.ts';
import { getAmountIn, getAmountOut } from '../../src/core/amm/formula.ts';
import { TESTNET } from '../../src/config/networks.ts';

const TUSDT = { WithId: '777001' } as const;
const c = (v: bigint | number | string) => ({ toString: () => String(v) });
const some = <T>(v: T) => ({ isNone: false, isSome: true, unwrap: () => v });
const none = { isNone: true, isSome: false, unwrap: () => { throw new Error('none'); } };

const SEED_PDEX = 2_222_222_222_222_222n;
const SEED_USDT = 400_000_000n;

function chainFake(o: { reserves?: [bigint, bigint] | null; runtimeOffset?: bigint; runtimeNone?: boolean } = {}) {
  const ats: string[] = [];
  const reserves = o.reserves === undefined ? [SEED_PDEX, SEED_USDT] as [bigint, bigint] : o.reserves;
  const isNative = (k: unknown) => k === 'Native';
  const callApi = {
    assetConversionApi: {
      getReserves: async (a1: unknown) => (reserves === null ? none : some(isNative(a1) ? [c(reserves[0]), c(reserves[1])] : [c(reserves[1]), c(reserves[0])])),
      quotePriceExactTokensForTokens: async (a1: unknown, _a2: unknown, amount: bigint) => {
        if (o.runtimeNone || reserves === null) return none;
        const [rIn, rOut] = isNative(a1) ? reserves : [reserves[1], reserves[0]];
        const r = getAmountOut(amount, rIn, rOut);
        return r.ok ? some(c(r.value + (o.runtimeOffset ?? 0n))) : none;
      },
      quotePriceTokensForExactTokens: async (a1: unknown, _a2: unknown, amount: bigint) => {
        if (o.runtimeNone || reserves === null) return none;
        const [rIn, rOut] = isNative(a1) ? reserves : [reserves[1], reserves[0]];
        const r = getAmountIn(amount, rIn, rOut);
        return r.ok ? some(c(r.value + (o.runtimeOffset ?? 0n))) : none;
      },
    },
  };
  return { api: { call: callApi, at: async (h: string) => { ats.push(h); return { call: callApi }; } }, ats };
}

describe('fetchQuote: runtime API and local recompute at one block (LLD 3.5)', () => {
  test('10 PDEX exact in = 1,786,584, consistent, all reads at the same hash', async () => {
    const f = chainFake();
    const q = await fetchQuote(f.api, { kind: 'exactIn', from: 'Native', to: TUSDT, amount: 10_000_000_000_000n }, { number: 7, hash: '0xhead' }, { endpoint: 'wss://x', nowMs: 1 });
    expect(q).toMatchObject({ amountIn: 10_000_000_000_000n, amountOut: 1_786_584n, consistency: 'match', reserveIn: SEED_PDEX, reserveOut: SEED_USDT, lpFee: 30_000_000_000n, endpoint: 'wss://x', at: { number: 7, hash: '0xhead' } });
    expect(f.ats.every((h) => h === '0xhead')).toBe(true);
    expect(f.ats.length).toBe(2);
  });
  test('5 PDEX exact out from the post-swap-1 reserves costs 896,659', async () => {
    const f = chainFake({ reserves: [SEED_PDEX + 10_000_000_000_000n, SEED_USDT - 1_786_584n] });
    const q = await fetchQuote(f.api, { kind: 'exactOut', from: TUSDT, to: 'Native', amount: 5_000_000_000_000n }, { number: 8, hash: '0xh' }, { endpoint: 'e', nowMs: 2 });
    expect(q).toMatchObject({ amountIn: 896_659n, amountOut: 5_000_000_000_000n, consistency: 'match' });
  });
  test('a runtime answer one base unit off is a mismatch (signing blocked downstream)', async () => {
    const q = await fetchQuote(chainFake({ runtimeOffset: 1n }).api, { kind: 'exactIn', from: 'Native', to: TUSDT, amount: 10n ** 13n }, { number: 1, hash: '0x' }, { endpoint: 'e', nowMs: 0 });
    expect(q).toMatchObject({ consistency: 'mismatch' });
    if (typeof q === 'object') expect(() => planSwap(q, { protectionBps: 50, sendTo: 'x' }, TESTNET.limits)).toThrow(PlanError);
  });
  test('runtime None while the formula answers is a mismatch; no pool and no liquidity are reported', async () => {
    const q = await fetchQuote(chainFake({ runtimeNone: true }).api, { kind: 'exactIn', from: 'Native', to: TUSDT, amount: 10n ** 13n }, { number: 1, hash: '0x' }, { endpoint: 'e', nowMs: 0 });
    expect(q).toMatchObject({ consistency: 'mismatch' });
    expect(await fetchQuote(chainFake({ reserves: null }).api, { kind: 'exactIn', from: 'Native', to: TUSDT, amount: 1n }, { number: 1, hash: '0x' }, { endpoint: 'e', nowMs: 0 })).toBe('no-pool');
    expect(await fetchQuote(chainFake({ reserves: [0n, 5n] }).api, { kind: 'exactIn', from: 'Native', to: TUSDT, amount: 1n }, { number: 1, hash: '0x' }, { endpoint: 'e', nowMs: 0 })).toBe('no-liquidity');
    expect(await fetchQuote(chainFake().api, { kind: 'exactOut', from: TUSDT, to: 'Native', amount: SEED_PDEX }, { number: 1, hash: '0x' }, { endpoint: 'e', nowMs: 0 })).toBe('no-quote');
  });
});

describe('planSwap (LLD 3.6)', () => {
  const quoteIn = { kind: 'exactIn' as const, from: 'Native' as const, to: TUSDT, amountIn: 10n ** 13n, amountOut: 1_786_584n, consistency: 'match' as const };
  test('exact in: amount_out_min rounded up; keep alive defaults to true', () => {
    expect(planSwap(quoteIn, { protectionBps: 50, sendTo: 'es...' }, TESTNET.limits)).toEqual({
      kind: 'exactIn', path: ['Native', TUSDT], amountIn: 10n ** 13n, amountOutMin: 1_777_652n, amountOut: 1_786_584n, amountInMax: 0n, sendTo: 'es...', keepAlive: true,
    });
    expect(planSwap(quoteIn, { protectionBps: 50, sendTo: 'x', keepAlive: false }, TESTNET.limits).keepAlive).toBe(false);
  });
  test('refuses protection above the 5% cap, zero amounts and same-asset paths', () => {
    expect(() => planSwap(quoteIn, { protectionBps: 501, sendTo: 'x' }, TESTNET.limits)).toThrow(/outside/);
    expect(() => planSwap({ ...quoteIn, amountOut: 0n }, { protectionBps: 50, sendTo: 'x' }, TESTNET.limits)).toThrow(/above zero/);
    expect(() => planSwap({ ...quoteIn, to: 'Native' }, { protectionBps: 50, sendTo: 'x' }, TESTNET.limits)).toThrow(RangeError);
  });
});

describe('queries (LLD 5.1)', () => {
  const api = {
    query: {
      system: { account: async () => ({ consumers: c(4), data: { free: c(5n * 10n ** 12n), reserved: c(1), frozen: c(2) } }) },
      assets: {
        account: async (id: string) => (id === '777001' ? some({ balance: c(1_786_584), status: { type: 'Liquid' } }) : id === '9' ? some({ balance: c(3), status: { type: 'Odd' } }) : none),
        asset: async (id: string) => (id === '777001' ? some({ supply: c(10), minBalance: c(1), isSufficient: { isTrue: true }, status: { type: 'Live' } }) : none),
        metadata: async () => ({ decimals: c(6) }),
      },
      assetConversion: { pools: async ([a1]: [unknown]) => (a1 === 'Native' ? some({ lpToken: c(256008) }) : none) },
      poolAssets: {
        asset: async (id: string) => (id === '256008' ? some({ supply: c(942_809_041_582n) }) : none),
        account: async (id: string, who: string) => (who === 'me' && id === '256008' ? some({ balance: c(5) }) : none),
      },
    },
    call: { assetConversionApi: { getReserves: async () => some([c(1), c(2)]) } },
    at: async () => api,
  };
  test('balances leave as bigint; an absent asset account is "none", not an error', async () => {
    expect(await readNativeBalance(api, 'me')).toEqual({ free: 5n * 10n ** 12n, reserved: 1n, frozen: 2n, consumers: 4 });
    expect(await readAssetBalance(api, '777001', 'me')).toEqual({ balance: 1_786_584n, status: 'Liquid' });
    expect(await readAssetBalance(api, '1', 'me')).toEqual({ balance: 0n, status: 'none' });
    expect(await readAssetBalance(api, '9', 'me')).toEqual({ balance: 3n, status: 'Blocked' });
  });
  test('the consumer limit is the chain constant when the runtime exposes it, else the configured one', () => {
    expect(readConsumerLimit({ consts: { system: { maxConsumers: c(32) } } }, 16)).toBe(32);
    expect(readConsumerLimit({ consts: { system: {} } }, 16)).toBe(16);
    expect(readConsumerLimit({ consts: {} }, 16)).toBe(16);
    expect(readConsumerLimit({}, 16)).toBe(16);
    expect(readConsumerLimit({ consts: { system: { maxConsumers: c('x') } } }, 16)).toBe(16);
  });
  test('the block time is the chain constant (BABE expected block time, else twice the timestamp minimum period), else the configured one (audit MON-20)', () => {
    expect(readBlockTimeMs({ consts: { babe: { expectedBlockTime: c(12_000) } } }, 6_000)).toBe(12_000);
    expect(readBlockTimeMs({ consts: { timestamp: { minimumPeriod: c(3_000) } } }, 12_000)).toBe(6_000);
    expect(readBlockTimeMs({ consts: { babe: { expectedBlockTime: c(0) }, timestamp: { minimumPeriod: c(6_000) } } }, 12_000)).toBe(12_000);
    expect(readBlockTimeMs({ consts: { babe: { expectedBlockTime: c('x') } } }, 12_000)).toBe(12_000);
    expect(readBlockTimeMs({ consts: {} }, 12_000)).toBe(12_000);
    expect(readBlockTimeMs({}, 12_000)).toBe(12_000);
  });
  // Review S5 L6: a node cannot switch the stall check off (or make it fire at once) with an extreme
  // block time: the chain's value is held within a quarter to four times the configured one.
  test('the block time from the chain stays within a quarter to four times the configured one', () => {
    expect(readBlockTimeMs({ consts: { babe: { expectedBlockTime: c(10 ** 12) } } }, 12_000)).toBe(48_000);
    expect(readBlockTimeMs({ consts: { babe: { expectedBlockTime: c(48_001) } } }, 12_000)).toBe(48_000);
    expect(readBlockTimeMs({ consts: { babe: { expectedBlockTime: c(48_000) } } }, 12_000)).toBe(48_000);
    expect(readBlockTimeMs({ consts: { babe: { expectedBlockTime: c(1) } } }, 12_000)).toBe(3_000);
    expect(readBlockTimeMs({ consts: { babe: { expectedBlockTime: c(3_000) } } }, 12_000)).toBe(3_000);
    expect(readBlockTimeMs({ consts: { timestamp: { minimumPeriod: c(10 ** 9) } } }, 12_000)).toBe(48_000);
    expect(readBlockTimeMs({ consts: { timestamp: { minimumPeriod: c(1) } } }, 12_000)).toBe(3_000);
  });
  test('asset info, pool, share token, reserves', async () => {
    expect(await readAssetInfo(api, '777001')).toEqual({ supply: 10n, minBalance: 1n, isSufficient: true, status: 'Live', decimals: 6 });
    expect(await readAssetInfo(api, '2')).toBeNull();
    expect(await readPoolLpToken(api, 'Native', TUSDT)).toBe('256008');
    expect(await readPoolLpToken(api, TUSDT, 'Native')).toBeNull();
    expect(await readLpSupply(api, '256008')).toBe(942_809_041_582n);
    expect(await readLpSupply(api, '1')).toBeNull();
    expect(await readLpBalance(api, '256008', 'me')).toBe(5n);
    expect(await readLpBalance(api, '256008', 'you')).toBe(0n);
    expect(await readReserves(api, 'Native', TUSDT, '0xh')).toEqual([1n, 2n]);
    expect(await readReserves(api, 'Native', TUSDT)).toEqual([1n, 2n]);
  });
});
