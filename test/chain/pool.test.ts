// Pool chain adapters (M3): LiquidityAdded / LiquidityRemoved parsing (field
// order from the 393 metadata), the builders' argument order against a
// recording api, the session's one-block pool read, and verify-by-hash
// carrying the pool event.

import { describe, expect, test } from 'vitest';
import { readLiquidity } from '../../src/chain/events.ts';
import { buildLiquidityTx, buildPlanTx, isLiquidityPlan } from '../../src/chain/liquidityTx.ts';
import { createChainSession } from '../../src/chain/swapSession.ts';
import { verifyByHash, type BlockSource } from '../../src/chain/verifyTx.ts';
import type { PolkadexClient } from '../../src/chain/client.ts';
import type { SwapPlan } from '../../src/chain/swapTx.ts';
import type { AddPlan, RemovePlan } from '../../src/core/pool/plan.ts';
import { TESTNET } from '../../src/config/networks.ts';

const c = (v: unknown) => ({ toString: () => String(v), toHex: () => String(v) });
const ev = (section: string, method: string, data: unknown[] = []) => ({ event: { section, method, data } });
const H = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
const POOL_ID = [{ isNative: true }, { isWithId: true, asWithId: c(777001) }];

const ADD: AddPlan = {
  kind: 'add', pair: ['Native', { WithId: '777001' }], pdexDesired: 11n, usdtDesired: 12n, pdexMin: 13n, usdtMin: 14n,
  expectedPdex: 11n, expectedUsdt: 12n, expectedShares: 500n, mintTo: 'esME',
};
const REMOVE: RemovePlan = {
  kind: 'remove', pair: ['Native', { WithId: '777001' }], shares: 21n, pdexMin: 22n, usdtMin: 23n, expectedPdex: 24n, expectedUsdt: 25n, withdrawTo: 'esME',
};
const SWAP: SwapPlan = { kind: 'exactIn', path: ['Native', { WithId: '777001' }], amountIn: 1n, amountOutMin: 1n, amountOut: 1n, amountInMax: 0n, sendTo: 'esX', keepAlive: true };

describe('LiquidityAdded and LiquidityRemoved', () => {
  test('added: amounts in call order, shares minted, pool id and share token', () => {
    const e = readLiquidity([ev('system', 'ExtrinsicSuccess'), ev('assetConversion', 'LiquidityAdded', ['who', 'mint_to', POOL_ID, c(5n), c(6n), c(256008), c(7n)])]);
    expect(e).toEqual({ kind: 'added', amount1: 5n, amount2: 6n, shares: 7n, pool: ['Native', { WithId: '777001' }], lpToken: '256008' });
  });
  test('removed: amount1, amount2, lp_token_burned (withdrawal_fee ignored)', () => {
    const e = readLiquidity([ev('assetConversion', 'LiquidityRemoved', ['who', 'to', POOL_ID, c(8n), c(9n), c(256008), c(10n), c(0)])]);
    expect(e).toEqual({ kind: 'removed', amount1: 8n, amount2: 9n, shares: 10n, pool: ['Native', { WithId: '777001' }], lpToken: '256008' });
  });
  test('unreadable parts stay null; missing amounts give no result; other events are not read', () => {
    expect(readLiquidity([ev('assetConversion', 'LiquidityAdded', ['w', 'm', [POOL_ID[0]], c(5n), c(6n), c('x'), c(7n)])])).toMatchObject({ pool: [null, null], lpToken: null });
    expect(readLiquidity([ev('assetConversion', 'LiquidityAdded', ['w', 'm', { [Symbol.iterator]: () => { throw new Error('x'); } }, c(5n), c(6n), null, c(7n)])])).toMatchObject({ pool: [null, null], lpToken: null });
    expect(readLiquidity([ev('assetConversion', 'LiquidityAdded', ['w', 'm', null, c(5n), c(6n), { toString: () => { throw new Error('x'); } }, c(7n)])])).toMatchObject({ pool: [null, null], lpToken: null });
    expect(readLiquidity([ev('assetConversion', 'LiquidityAdded', ['w', 'm', POOL_ID, c(5n)])])).toBeNull();
    expect(readLiquidity([ev('assetConversion', 'SwapExecuted', ['w', 't', c(1n), c(2n), []]), ev('poolAssets', 'Issued', [])])).toBeNull();
  });
});

describe('builders: arguments in the runtime order', () => {
  const recorder = () => {
    const calls: Array<{ name: string; args: unknown[] }> = [];
    const mk = (name: string) => (...args: unknown[]) => { calls.push({ name, args }); return { name }; };
    return { calls, api: { tx: { assetConversion: { addLiquidity: mk('addLiquidity'), removeLiquidity: mk('removeLiquidity'), swapExactTokensForTokens: mk('swapExactTokensForTokens'), swapTokensForExactTokens: mk('swapTokensForExactTokens') } } } };
  };
  test('add_liquidity(asset1, asset2, amount1_desired, amount2_desired, amount1_min, amount2_min, mint_to)', () => {
    const r = recorder();
    buildLiquidityTx(r.api, ADD);
    expect(r.calls).toEqual([{ name: 'addLiquidity', args: ['Native', { WithId: '777001' }, 11n, 12n, 13n, 14n, 'esME'] }]);
  });
  test('remove_liquidity(asset1, asset2, lp_token_burn, amount1_min_receive, amount2_min_receive, withdraw_to)', () => {
    const r = recorder();
    buildLiquidityTx(r.api, REMOVE);
    expect(r.calls).toEqual([{ name: 'removeLiquidity', args: ['Native', { WithId: '777001' }, 21n, 22n, 23n, 'esME'] }]);
  });
  test('one dispatcher for every plan', () => {
    const r = recorder();
    expect(isLiquidityPlan(ADD)).toBe(true);
    expect(isLiquidityPlan(REMOVE)).toBe(true);
    expect(isLiquidityPlan(SWAP)).toBe(false);
    buildPlanTx(r.api, SWAP);
    buildPlanTx(r.api, REMOVE);
    expect(r.calls.map((x) => x.name)).toEqual(['swapExactTokensForTokens', 'removeLiquidity']);
  });
});

function poolApi(o: { supply?: bigint | null; held?: bigint | null; reserves?: [bigint, bigint] | null } = {}) {
  const some = (v: unknown) => ({ isNone: false, isSome: true, unwrap: () => v });
  const none = { isNone: true, isSome: false, unwrap: () => { throw new Error('none'); } };
  const ats: string[] = [];
  const asked: string[] = [];
  const tx = {
    method: { section: 'assetConversion', method: 'addLiquidity', toHex: () => '0x2e01ff', toHuman: () => ({ amount1_desired: '11' }) },
    paymentInfo: async () => ({ partialFee: c(21_000_000_000n) }),
  };
  const view = {
    call: { assetConversionApi: { getReserves: async () => (o.reserves === null ? none : some((o.reserves ?? [100n, 200n]).map(c))) } },
    query: { poolAssets: {
      asset: async (id: string) => { asked.push(`asset:${id}`); return o.supply === null ? none : some({ supply: c(o.supply ?? 1000n) }); },
      account: async (id: string, who: string) => { asked.push(`account:${id}:${who}`); return o.held === null ? none : some({ balance: c(o.held ?? 10n) }); },
    } },
  };
  const api = {
    registry: {},
    tx: { assetConversion: { addLiquidity: () => tx, removeLiquidity: () => tx } },
    at: async (h: string) => { ats.push(h); return view; },
    query: view.query,
    call: view.call,
  };
  return { api, ats, asked };
}

function client(api: unknown, net = TESTNET): PolkadexClient {
  return {
    network: net, api: () => api, endpoint: () => 'wss://x', state: () => 'connected',
    capabilities: () => ({ specVersion: 393, swap: { ok: true }, pool: { ok: true }, hftSend: { ok: false, reason: 'x' }, batchAll: { ok: true }, assetFeeExtension: 'ok' }),
    onState: () => () => {}, onRuntimeChange: () => () => {}, close: async () => {},
  } as unknown as PolkadexClient;
}
const deps = { socket: () => { throw new Error('no sockets'); }, setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>), now: () => 1 };

describe('session: the pool and one account read at the same head', () => {
  test('reserves, supply and the account’s shares all at the head’s hash, for the configured share token', async () => {
    const f = poolApi();
    const s = createChainSession(client(f.api), deps);
    expect(await s.poolState({ number: 7, hash: H(7) }, 'esME')).toEqual({ reserves: [100n, 200n], lpSupply: 1000n, held: 10n });
    expect(f.ats).toEqual([H(7), H(7), H(7)]);
    expect(f.asked).toEqual(['asset:256008', 'account:256008:esME']);
  });
  test('no account: no holding read; no account entry: 0; no pool or token: said so', async () => {
    const f = poolApi({ held: null });
    const s = createChainSession(client(f.api), deps);
    expect(await s.poolState({ number: 7, hash: H(7) }, null)).toEqual({ reserves: [100n, 200n], lpSupply: 1000n, held: null });
    expect(await s.poolState({ number: 7, hash: H(7) }, 'esME')).toMatchObject({ held: 0n });
    expect(await createChainSession(client(poolApi({ reserves: null, supply: null }).api), deps).poolState({ number: 1, hash: H(1) }, 'esME'))
      .toEqual({ reserves: 'none', lpSupply: null, held: 10n });
  });
  test('no share token configured (mainnet today) or no USDT: nothing to read', async () => {
    const noLp = { ...TESTNET, pool: { lpTokenId: null, account: null } };
    expect(await createChainSession(client(poolApi().api, noLp), deps).poolState({ number: 1, hash: H(1) }, 'esME')).toEqual({ reserves: [100n, 200n], lpSupply: null, held: null });
    const noUsdt = { ...TESTNET, assets: { ...TESTNET.assets, USDT: null } };
    expect(await createChainSession(client(poolApi().api, noUsdt), deps).poolState({ number: 1, hash: H(1) }, 'esME')).toEqual({ reserves: 'none', lpSupply: null, held: null });
  });
  test('fee, description and the reviewed-call check work for pool plans too', async () => {
    const s = createChainSession(client(poolApi().api), deps);
    expect(await s.estimateFee(ADD, 'esME')).toBe(21_000_000_000n);
    expect(s.describe(ADD)).toEqual({ section: 'assetConversion', method: 'addLiquidity', callHex: '0x2e01ff', args: { amount1_desired: '11' } });
    expect(() => s.send(REMOVE, '0xdifferent', { address: 'esME', signer: {} }, { emit: () => {} })).toThrow('the call to approve differs from the one reviewed');
  });
});

describe('verify by hash carries the pool event', () => {
  test('found: LiquidityAdded of our extrinsic only', async () => {
    const TX = `0x${'cd'.repeat(32)}`;
    const src: BlockSource = {
      bestNumber: async () => 12, finalizedNumber: async () => 10,
      blockHash: async (n) => H(n),
      extrinsicHashes: async (h) => (h === H(11) ? ['0x00', TX] : ['0x00']),
      events: async () => [
        { index: 0, record: ev('assetConversion', 'LiquidityAdded', ['a', 'b', POOL_ID, c(1n), c(1n), c(256008), c(1n)]) },
        { index: 1, record: ev('assetConversion', 'LiquidityAdded', ['who', 'me', POOL_ID, c(5n), c(6n), c(256008), c(700n)]) },
        { index: 1, record: ev('system', 'ExtrinsicSuccess', [{}]) },
      ],
    };
    const r = await verifyByHash(src, TX, 10, 64, {});
    expect(r).toMatchObject({ found: true, blockNumber: 11, finalized: false, outcome: { ok: true }, swap: null, liquidity: { kind: 'added', amount1: 5n, shares: 700n } });
  });
});
