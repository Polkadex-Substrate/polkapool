// The limited mainnet test (CEO, 23 Dec 2026): the first real-money run is open to listed wallets only, with a low
// limit on each swap. An empty list means nobody. Withdrawing from the pool is never stopped by it.
import { describe, expect, test } from 'vitest';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { MAINNET, TESTNET, type PolkadexNetworkConfig } from '../../src/config/networks.ts';
import { validateConfig } from '../../src/config/validate.ts';
import { checkSs58, encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { preflightSwap, type PreflightContext } from '../../src/core/swap/preflight.ts';
import { preflightAdd, preflightRemove, type AddContext, type RemoveContext } from '../../src/core/pool/preflight.ts';
import { COPY } from '../../src/copy/en.ts';

const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const wallet = (n: number) => encodeSs58(new Uint8Array(32).fill(n), hash);
const ALICE = wallet(7), BOB = wallet(8);
const P = 10n ** 12n;
const trial = (wallets: readonly string[], maxSwapUsdt = 10_000_000n) => ({ wallets, maxSwapUsdt });
const integrity = { block: null, review: false, singleSource: false, deviation: 'ok' as const, shownDeviationBps: null };
const balances = { native: { free: 1000n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 50_000_000n, status: 'Liquid' as const } };

/** 50 PDEX for 8.5 USDT; protection 0.5%. */
const swap = (o: Partial<PreflightContext> = {}) => preflightSwap({
  configOk: true, approvalsAllowed: true, signingIssue: null, swapCapability: true, connection: 'connected', statusAllows: true, pool: 'ok',
  reserves: { in: 2_227n * P, out: 399_110_075n }, kind: 'exactIn', from: 'PDEX', to: 'USDT', typedDecimals: 12,
  amount: { ok: true, value: 50n * P }, protection: { bps: 50, valid: true }, quote: { amountIn: 50n * P, amountOut: 8_500_000n }, quoteFresh: true,
  account: ALICE, recipientValid: true, balances, minBalances: { PDEX: P, USDT: 1n }, keepAlive: true, fee: 1n, feeBufferBps: 2000,
  feeInUsdt: { allowed: false, usdtForFee: null }, integrity, singleSourceCapUsdt: null, trial: trial([ALICE]), ...o,
}).issues[0] ?? null;
const buy = (amountIn: bigint, o: Partial<PreflightContext> = {}) => swap({
  from: 'USDT', to: 'PDEX', typedDecimals: 6, reserves: { in: 399_110_075n, out: 2_227n * P }, amount: { ok: true, value: amountIn }, quote: { amountIn, amountOut: 40n * P }, ...o,
});

describe('who may swap', () => {
  test('an empty list stops every wallet', () => {
    for (const account of [ALICE, BOB]) expect(swap({ account, trial: trial([]) })).toMatchObject({ code: 'trialWallet', severity: 'block', copyKey: 'trial.wallet' });
  });
  test('only a listed wallet passes, and the match is exact', () => {
    expect(swap()).toBeNull();
    expect(swap({ account: BOB })).toMatchObject({ code: 'trialWallet' });
    expect(swap({ trial: trial([ALICE.toLowerCase()]) })).toMatchObject({ code: 'trialWallet' });
    expect(swap({ trial: trial([`${ALICE} `]) })).toMatchObject({ code: 'trialWallet' });
  });
  test('it is said before an amount is typed, and after what stops everyone', () => {
    const empty = { account: BOB, amount: { ok: false as const, reason: 'empty' as const }, quote: null };
    expect(swap(empty)).toMatchObject({ code: 'trialWallet' });
    expect(swap({ ...empty, statusAllows: false })).toMatchObject({ code: 'status' });
    expect(swap({ ...empty, account: ALICE })).toMatchObject({ code: 'empty' });
  });
  test('without a wallet the next step is still to connect one', () => {
    expect(swap({ account: null, trial: trial([]) })).toMatchObject({ code: 'connect' });
  });
  test('no test running: every wallet and size passes, as on testnet', () => {
    expect(swap({ account: BOB, trial: null })).toBeNull();
    expect(buy(40_000_000n, { trial: null })).toBeNull();
    expect((TESTNET as unknown as { trial: unknown }).trial).toBeNull();
  });
});

describe('the limit of each swap', () => {
  const cap = { code: 'trialCap', severity: 'block', copyKey: 'trial.cap', vars: { cap: { amount: 10_000_000n, asset: 'USDT', round: 'down' } } };
  test('holds with two connections as well as one: exactly the limit passes, one unit more does not', () => {
    for (const singleSource of [false, true]) {
      const o = { integrity: { ...integrity, singleSource } };
      expect(buy(10_000_000n, o)).toBeNull();
      expect(buy(10_000_001n, o)).toMatchObject(cap);
    }
  });
  test('selling PDEX counts the USDT that arrives', () => {
    expect(swap({ quote: { amountIn: 50n * P, amountOut: 10_000_000n } })).toBeNull();
    expect(swap({ quote: { amountIn: 50n * P, amountOut: 10_000_001n } })).toMatchObject(cap);
  });
  test('an exact amount of PDEX counts the most USDT it can take, not the quoted price', () => {
    const o = { kind: 'exactOut' as const, typedDecimals: 12, amount: { ok: true as const, value: 40n * P } };
    expect(buy(9_900_000n, o)).toBeNull(); // at most 9.9495
    expect(buy(9_990_000n, o)).toMatchObject(cap); // at most 10.03995
  });
  test('selling PDEX for an exact amount counts that amount, never the PDEX', () => {
    const o = (out: bigint) => ({ kind: 'exactOut' as const, typedDecimals: 6, amount: { ok: true as const, value: out }, quote: { amountIn: 50n * P, amountOut: out } });
    expect(swap(o(10_000_000n))).toBeNull();
    expect(swap(o(10_000_001n))).toMatchObject(cap);
  });
  test('the limit is named before a balance that is too low, so nobody is told an amount the limit refuses', () => {
    expect(buy(60_000_000n)).toMatchObject(cap);
    expect(buy(60_000_000n, { balances: null, fee: null })).toMatchObject(cap);
  });
  test('the reviewed call counts too when the fresh price is lower', () => {
    expect(buy(9_000_000n, { signed: { spend: 10_000_001n, leastOut: P } })).toMatchObject(cap);
  });
});

describe('the pool', () => {
  const pool = {
    configOk: true, approvalsAllowed: true, signingIssue: null, poolCapability: true, connection: 'connected' as const, pool: 'ok' as const,
    state: { reservePdex: 2_227n * P, reserveUsdt: 399_110_075n, lpSupply: 29_000_000_000n }, fresh: true, protection: { bps: 50, valid: true }, recipientValid: true, integrity, balances,
    minBalances: { PDEX: P, USDT: 1n }, fee: 1n, feeBufferBps: 2000, pair: ['Native', { WithId: '777001' }], maxConsumers: 16,
  };
  const add = (account: string | null, t: unknown) => preflightAdd({ ...pool, account, trial: t, held: 0n, statusAllows: true, side: 'USDT', amount: { ok: true, value: 1_000_000n }, typedDecimals: 6 } as unknown as AddContext).issues[0] ?? null;
  test('a deposit needs a listed wallet', () => {
    expect(add(ALICE, trial([ALICE]))).toBeNull();
    expect(add(BOB, null)).toBeNull();
    expect(add(BOB, trial([ALICE]))).toMatchObject({ code: 'trialWallet', severity: 'block', copyKey: 'trial.wallet' });
    expect(add(ALICE, trial([]))).toMatchObject({ code: 'trialWallet' });
    expect(add(null, trial([]))).toMatchObject({ code: 'connect' });
  });
  test('a deposit says so before an amount is typed', () => {
    expect(preflightAdd({ ...pool, account: BOB, trial: trial([ALICE]), held: 0n, statusAllows: true, side: 'USDT', amount: { ok: false, reason: 'empty' }, typedDecimals: 6 } as unknown as AddContext).issues[0]).toMatchObject({ code: 'trialWallet' });
  });
  test('a withdrawal never does: anyone holding shares can leave', () => {
    expect(preflightRemove({ ...pool, account: BOB, trial: trial([]), held: 1_000_000_000n, request: { kind: 'percent', percent: 50 } } as unknown as RemoveContext).issues).toEqual([]);
  });
});

describe('the settings', () => {
  const at = (t: unknown, o: Partial<PolkadexNetworkConfig> = {}) => validateConfig({ ...MAINNET, ...o, trial: t } as PolkadexNetworkConfig);
  test('mainnet ships with the test on, 10 USDT a swap; only a decision in this file opens it to everyone', () => {
    const t = (MAINNET as unknown as { trial?: { wallets: string[]; maxSwapUsdt: bigint } | null }).trial;
    expect(t).toMatchObject({ maxSwapUsdt: 10_000_000n });
    expect(Object.isFrozen(t) && Object.isFrozen(t!.wallets)).toBe(true);
    for (const w of t!.wallets) expect(checkSs58(w, hash).ok, w).toBe(true);
    expect(validateConfig(MAINNET)).toEqual([]);
  });
  test('the shipped list is exactly the wallets the CEO approved', () => {
    expect(MAINNET.trial?.wallets).toEqual([
      'esoGuiQRmZqcKq4d1xyZZtbs9cBsdtTYmv1Fq7RZKtpbdJtrf',
      'esngZZgQPDT6X7L5pqDG91gbk5ce3trhzAdCtkJTx5BDVYAEq',
      'esoKC7Au3yTnJV1eXHjwnH8z474ibnYXtLkMHxiZs1fURw72d',
      'esnwg4V3arcDw7fwm1bJN9fwGZoJR811jJ7FByiDkrH4HrQ47',
    ]);
  });
  test('a listed address must be a Polkadex address, once', () => {
    expect(at(trial([ALICE, BOB]))).toEqual([]);
    for (const bad of ['', `${ALICE} `, '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', ALICE.slice(0, 30)]) expect(at(trial([bad]))).toEqual(['trial.wallets[0] is not a Polkadex address']);
    expect(at(trial([ALICE, ALICE]))).toEqual(['trial.wallets has a duplicate']);
  });
  test('the limit must be a positive amount', () => {
    for (const bad of [0n, -1n, 1n << 128n, 10, null]) expect(at(trial([], bad as bigint))).toEqual(['trial.maxSwapUsdt must be a positive u128']);
  });
  test('a bridge is refused while the test is on: transfers do not check the list', () => {
    const problem = 'trial is on with a bridge; transfers do not check the wallet list';
    expect(at(trial([]), { bridge: TESTNET.bridge })).toContain(problem);
    expect(at(null, { bridge: TESTNET.bridge })).not.toContain(problem);
  });
  test('the copy says it plainly', () => {
    const copy = COPY as Record<string, string>;
    expect(copy['trial.wallet']).toBe('Only approved wallets can trade for now.');
    expect(copy['trial.cap']).toBe('During this test each swap is limited to {cap}, with price protection counted.');
  });
});
