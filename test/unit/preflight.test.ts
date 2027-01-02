// Swap pre-flight (PRD FR-S5, FR-S8; LLD 3.6, 6.2 E5/E6, 6.4): every check in
// order, each naming the binding constraint and the number that would work.

import { describe, expect, test } from 'vitest';
import { leastOutOf, maxInput, preflightSwap, spendOf, type PreflightContext } from '../../src/core/swap/preflight.ts';
import { getAmountIn, getAmountOut } from '../../src/core/amm/formula.ts';
import { swapOverflowLimit, exactOutOverflowLimit } from '../../src/core/amm/limits.ts';

const P = 10n ** 12n;
const R_PDEX = 2_227_222_222_222_222n;
const R_USDT = 399_110_075n;
const FEE = 19_408_000_000n; // 0.019408 PDEX (testnet swap)
const FEE_BUF = 23_289_600_000n; // x 1.2, rounded up

function ctx(o: Partial<PreflightContext> = {}): PreflightContext {
  return {
    configOk: true, approvalsAllowed: true, signingIssue: null, swapCapability: true, connection: 'connected', statusAllows: true, pool: 'ok',
    reserves: { in: R_PDEX, out: R_USDT }, kind: 'exactIn', from: 'PDEX', to: 'USDT', typedDecimals: 12,
    amount: { ok: true, value: 100n * P }, protection: { bps: 50, valid: true },
    quote: { amountIn: 100n * P, amountOut: 17_100_388n }, quoteFresh: true, account: 'esX', recipientValid: true,
    balances: { native: { free: 1000n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 50_000_000n, status: 'Liquid' } },
    minBalances: { PDEX: P, USDT: 1n }, keepAlive: true, fee: FEE, feeBufferBps: 2000,
    feeInUsdt: { allowed: false, usdtForFee: null },
    integrity: { block: null, review: false, singleSource: false, deviation: 'ok', shownDeviationBps: null },
    singleSourceCapUsdt: null, trial: null, ...o,
  };
}
const first = (c: PreflightContext) => preflightSwap(c).issues[0] ?? null;
const usdtIn = (o: Partial<PreflightContext> = {}) => ctx({
  from: 'USDT', to: 'PDEX', typedDecimals: 6, reserves: { in: R_USDT, out: R_PDEX },
  amount: { ok: true, value: 10_000_000n }, quote: { amountIn: 10_000_000n, amountOut: 54_281_317_797_146n }, ...o,
});

describe('the happy path', () => {
  test('E1 sell 100 PDEX: no issue, fee in PDEX, Max = spendable - fee x 1.2 (E6)', () => {
    const r = preflightSwap(ctx());
    expect(r.issues).toEqual([]);
    expect(r.feePayer).toEqual({ asset: 'PDEX' });
    expect(r.max).toBe(999n * P - FEE_BUF); // 998.9767104 PDEX
    expect(FEE_BUF).toBe(23_289_600_000n);
  });
  test('Max always passes its own check (one rule, one place)', () => {
    const max = preflightSwap(ctx()).max as bigint;
    const q = getAmountOut(max, R_PDEX, R_USDT);
    expect(q.ok).toBe(true);
    expect(first(ctx({ amount: { ok: true, value: max }, quote: { amountIn: max, amountOut: (q as { value: bigint }).value } }))).toBeNull();
    const over = max + 1n;
    expect(first(ctx({ amount: { ok: true, value: over }, quote: { amountIn: over, amountOut: 1n } }))?.code).toBe('keepMin');
  });
  test('USDT in, fee in PDEX', () => {
    const r = preflightSwap(usdtIn());
    expect(r.issues).toEqual([]);
    expect(r.max).toBe(50_000_000n - 1n); // keep-alive keeps the 1 base unit minimum
  });
});

describe('sell everything on a wallet the network cannot remove (audit MON-15)', () => {
  // Pool shares or reserves are consumers: the wallet cannot be reaped, so a sale
  // that would leave less than the minimum fails on chain and costs the fee.
  const ten = (consumers?: number) => ({ native: { free: 10n * P, reserved: 0n, frozen: 0n, ...(consumers === undefined ? {} : { consumers }) }, usdt: { balance: 0n, status: 'none' as const } });
  const v = 94n * P / 10n;
  const sell = (consumers?: number) => ctx({ keepAlive: false, balances: ten(consumers), amount: { ok: true, value: v }, quote: { amountIn: v, amountOut: 1_000_000n } });
  test('with consumers it is refused before the wallet, saying the wallet cannot be emptied and the most that can be sold', () => {
    expect(first(sell(1))).toMatchObject({ code: 'keepMin', copyKey: 'err.cannotEmpty.main', secondKey: 'err.cannotEmpty.second', vars: { max: { amount: 9n * P - FEE_BUF, asset: 'PDEX', round: 'down' } } });
  });
  test('Max on such a wallet keeps the minimum, so Max passes', () => {
    expect(preflightSwap(sell(2)).max).toBe(9n * P - FEE_BUF);
  });
  test('no consumers, or not read: selling everything stays allowed', () => {
    expect(first(sell(0))).toBeNull();
    expect(first(sell())).toBeNull();
    expect(preflightSwap(sell(0)).max).toBe(10n * P - FEE_BUF);
  });
});

describe('the limits the signed call keeps (audit MON-16)', () => {
  test('the balance is checked against the larger of the fresh spend and the signed one', () => {
    const v = 900n * P;
    const c = ctx({ amount: { ok: true, value: v }, quote: { amountIn: v, amountOut: 1_000_000n } });
    expect(first(c)).toBeNull();
    // The signed call may take 999.5 PDEX: with 1000 free and 1 PDEX kept, that no longer fits.
    expect(first({ ...c, signed: { spend: 9995n * P / 10n, leastOut: 1n } })?.code).toBe('keepMin');
    expect(first({ ...c, signed: { spend: 1n, leastOut: 1n } })).toBeNull();
  });
  test('the receiving minimum is checked against the smaller of the fresh least-out and the signed one', () => {
    const empty = { native: { free: 0n, reserved: 0n, frozen: 0n }, usdt: { balance: 50_000_000n, status: 'Liquid' as const } };
    const c = usdtIn({ balances: empty, feeInUsdt: { allowed: true, usdtForFee: 1_000_000n }, kind: 'exactOut', typedDecimals: 12, amount: { ok: true, value: 2n * P }, quote: { amountIn: 400_000n, amountOut: 2n * P } });
    const base = first(c);
    expect(base?.code).not.toBe('belowMinimum');
    expect(first({ ...c, signed: { spend: 1n, leastOut: P - 1n } })?.code).toBe('belowMinimum');
  });
});

describe('order: what the amount cannot fix comes first', () => {
  test.each(['none', 'empty'] as const)('pool %s uses the shared liquidity warning before wallet access', pool => {
    expect(first(ctx({ pool, account: null }))).toMatchObject({
      code: 'noPool', severity: 'block', copyKey: 'err.noPool.main', secondKey: 'err.noPool.second',
    });
  });

  test.each([
    [{ configOk: false }, 'config', 'block'],
    [{ approvalsAllowed: false }, 'approvalsOff', 'block'],
    [{ connection: 'connecting' as const }, 'connecting', 'idle'],
    [{ connection: 'offline' as const }, 'offline', 'idle'],
    [{ connection: 'reconnecting' as const }, 'offline', 'idle'],
    [{ connection: 'wrong-network' as const }, 'wrongNetwork', 'idle'],
    [{ swapCapability: false }, 'capability', 'block'],
    [{ statusAllows: false }, 'status', 'block'],
    [{ pool: 'unknown' as const }, 'poolUnknown', 'idle'],
    [{ pool: 'none' as const }, 'noPool', 'block'],
    [{ pool: 'empty' as const }, 'noPool', 'block'],
    [{ protection: { bps: 50, valid: false } }, 'protection', 'block'],
  ])('%o -> %s', (o, code, severity) => {
    expect(first(ctx(o as Partial<PreflightContext>))).toMatchObject({ code, severity });
  });
  test('settings beat everything else', () => {
    expect(first(ctx({ configOk: false, statusAllows: false, connection: 'offline' }))?.code).toBe('config');
  });
});

describe('the amount', () => {
  test.each([
    ['empty', 'empty', 'idle'], ['grammar', 'grammar', 'block'], ['negative', 'grammar', 'block'], ['zero', 'zero', 'block'],
  ] as const)('%s', (reason, code, severity) => {
    expect(first(ctx({ amount: { ok: false, reason } }))).toMatchObject({ code, severity });
  });
  test('too many decimals names the token and its decimals', () => {
    expect(first(ctx({ amount: { ok: false, reason: 'tooManyDecimals' } }))).toMatchObject({ code: 'tooManyDecimals', vars: { asset: { text: 'PDEX' }, n: { text: '12' } } });
    expect(first(usdtIn({ kind: 'exactOut', amount: { ok: false, reason: 'tooManyDecimals' } }))?.vars.asset).toEqual({ text: 'PDEX' });
  });
  test('too large for u128 and above the overflow bound both name the limit', () => {
    const limit = swapOverflowLimit(R_PDEX, R_USDT);
    expect(first(ctx({ amount: { ok: false, reason: 'tooLarge' } }))).toMatchObject({ code: 'overflow', vars: { limit: { amount: limit, asset: 'PDEX', round: 'down' } } });
    expect(first(ctx({ amount: { ok: true, value: limit + 1n } }))?.code).toBe('overflow');
  });
  test('no reserves yet: waiting for a price', () => {
    expect(first(ctx({ reserves: null }))).toMatchObject({ code: 'quoting', severity: 'idle' });
  });
  test('exact out: more than the pool holds, then the overflow bound', () => {
    const base = { kind: 'exactOut' as const, from: 'USDT' as const, to: 'PDEX' as const, reserves: { in: R_USDT, out: R_PDEX } };
    expect(first(ctx({ ...base, amount: { ok: true, value: R_PDEX } }))).toMatchObject({ code: 'amountOutTooHigh', vars: { asset: { text: 'PDEX' } } });
    expect(first(ctx({ ...base, amount: { ok: false, reason: 'tooLarge' } }))?.code).toBe('amountOutTooHigh');
    // A pool so deep that the overflow bound is below the reserve.
    const deep = { in: 10n ** 30n, out: 10n ** 30n };
    const limit = exactOutOverflowLimit(deep.in, deep.out);
    expect(limit < deep.out).toBe(true);
    expect(first(ctx({ ...base, reserves: deep, amount: { ok: true, value: limit + 1n } }))?.code).toBe('overflow');
  });
});

describe('the pool keeps the out token minimum (DECISIONS 256)', () => {
  // pallet-asset-conversion 27.0.0 (polkadot-sdk stable2512) pays the output out of the pool with
  // keep_alive (credit_swap: withdraw(pool, amount_out, true), Preservation::Preserve), so at most
  // the reserve less the out token minimum can leave it: 1 PDEX for PDEX, 1 base unit for tUSDT.
  // One base unit more fails on chain with token.NotExpendable, after the fee is paid.
  const MOST = R_PDEX - P; // 2,226.222222222222 PDEX of the 2,227.222222222222 in the pool
  const rich = { native: { free: 1000n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 10_000_000n * 1_000_000n, status: 'Liquid' as const } };
  const buy = (out: bigint) => usdtIn({ kind: 'exactOut', typedDecimals: 12, balances: rich, amount: { ok: true, value: out }, quote: { amountIn: (getAmountIn(out, R_USDT, R_PDEX) as { value: bigint }).value, amountOut: out } });
  const sell = (x: bigint) => usdtIn({ balances: rich, amount: { ok: true, value: x }, quote: { amountIn: x, amountOut: (getAmountOut(x, R_USDT, R_PDEX) as { value: bigint }).value } });
  test('exact out: 2,227 PDEX is refused, naming 2,226.222222222222 PDEX as the most the pool can pay', () => {
    expect(first(buy(2_227n * P))).toMatchObject({ code: 'amountOutTooHigh', copyKey: 'err.amountOutTooHigh.main', secondKey: 'err.amountOutTooHigh.second', vars: { asset: { text: 'PDEX' }, max: { amount: MOST, asset: 'PDEX', round: 'down' } } });
  });
  test('exact out: all but 1 PDEX of the pool passes, one base unit more does not', () => {
    expect(first(buy(MOST))).toBeNull();
    expect(first(buy(MOST + 1n))).toMatchObject({ code: 'amountOutTooHigh', vars: { max: { amount: MOST } } });
  });
  test('exact in: a quote that would leave the pool under 1 PDEX is refused, naming the most that can be sold', () => {
    expect(getAmountOut(891_181_261_864n, R_USDT, R_PDEX)).toEqual({ ok: true, value: MOST });
    expect(first(sell(1_000_000n * 1_000_000n))).toMatchObject({ code: 'amountOutTooHigh', copyKey: 'err.amountOutTooHigh.main', secondKey: 'swap.maxAtOnce', vars: { asset: { text: 'PDEX' }, limit: { amount: 891_181_261_864n, asset: 'USDT', round: 'down' } } });
    expect(first(sell(891_181_261_864n))).toBeNull();
    expect(first(sell(891_181_261_865n))?.code).toBe('amountOutTooHigh');
  });
  test('Max stops at the same input, so Max still passes its own check (one rule, one place)', () => {
    const max = preflightSwap(sell(1n)).max as bigint;
    expect(max).toBe(891_181_261_864n);
    expect(first(sell(max))).toBeNull();
  });
  test('the tUSDT side keeps 1 base unit, as before', () => {
    expect(first(ctx({ kind: 'exactOut', typedDecimals: 6, amount: { ok: true, value: R_USDT } }))).toMatchObject({ code: 'amountOutTooHigh', vars: { asset: { text: 'USDT' }, max: { amount: R_USDT - 1n, asset: 'USDT' } } });
  });
});

describe('who, price, balances, fee', () => {
  test.each([
    [{ account: null }, 'connect', 'idle'],
    [{ recipientValid: false }, 'badRecipient', 'block'],
    [{ quote: null }, 'quoting', 'idle'],
    [{ quoteFresh: false }, 'updating', 'idle'],
    [{ balances: null }, 'balances', 'idle'],
    [{ fee: null }, 'feeEstimating', 'idle'],
    [{ fee: 'failed' as const }, 'feeFailed', 'block'],
    [{ integrity: null }, 'updating', 'idle'],
  ])('%o -> %s', (o, code, severity) => {
    expect(first(ctx(o as Partial<PreflightContext>))).toMatchObject({ code, severity });
  });
});

describe('the binding constraint is named (UX rule 5.11)', () => {
  test('keep-alive bound: "Sell at most X; 1 PDEX must stay"', () => {
    const v = 999n * P;
    expect(first(ctx({ amount: { ok: true, value: v }, quote: { amountIn: v, amountOut: 1n } }))).toMatchObject({
      code: 'keepMin', copyKey: 'err.keepMin.main', secondKey: 'err.keepMin.second',
      vars: { max: { amount: 999n * P - FEE_BUF, asset: 'PDEX', round: 'down' }, min: { amount: P, asset: 'PDEX', round: 'up' } },
    });
  });
  test('balance bound: not enough even without the minimum', () => {
    const v = 1000n * P;
    expect(first(ctx({ amount: { ok: true, value: v }, quote: { amountIn: v, amountOut: 1n } }))).toMatchObject({ code: 'notEnough', vars: { asset: { text: 'PDEX' } } });
  });
  test('frozen PDEX is not spendable', () => {
    const b = { native: { free: 1000n * P, reserved: 0n, frozen: 900n * P }, usdt: { balance: 0n, status: 'none' as const } };
    expect(first(ctx({ balances: b }))?.code).toBe('notEnough');
  });
  test('selling below the minimum: allowed with the toggle, but the fee itself must still leave 1 PDEX', () => {
    const v = 999n * P;
    expect(first(ctx({ keepAlive: false, amount: { ok: true, value: v }, quote: { amountIn: v, amountOut: 1n } }))).toBeNull();
    const poor = { native: { free: P, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'none' as const } };
    const small = P / 2n;
    expect(first(ctx({ keepAlive: false, balances: poor, amount: { ok: true, value: small }, quote: { amountIn: small, amountOut: 1n } }))).toMatchObject({
      code: 'feeShort', vars: { need: { amount: FEE_BUF, asset: 'PDEX', round: 'up' }, fee: { amount: FEE_BUF, asset: 'PDEX', round: 'up' } },
    });
  });
  test('exact out spends the maximum sold, so the balance check uses it', () => {
    const q = getAmountIn(50n * P, R_USDT, R_PDEX) as { value: bigint };
    expect(q.value).toBe(9_193_160n); // E3
    const c = usdtIn({ kind: 'exactOut', amount: { ok: true, value: 50n * P }, quote: { amountIn: q.value, amountOut: 50n * P } });
    expect(spendOf('exactOut', c.quote!, 50)).toBe(9_239_125n);
    expect(first({ ...c, balances: { ...c.balances!, usdt: { balance: 9_239_125n, status: 'Liquid' } } })?.code).toBe('notEnough'); // minimum 1 must stay
    expect(first({ ...c, balances: { ...c.balances!, usdt: { balance: 9_239_126n, status: 'Liquid' } } })).toBeNull();
  });
  test('USDT not enough says "use at most", frozen USDT says frozen', () => {
    expect(first(usdtIn({ balances: { native: { free: 10n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 5_000_000n, status: 'Liquid' } } }))).toMatchObject({
      code: 'notEnough', secondKey: 'preflight.useAtMost', vars: { max: { amount: 4_999_999n, asset: 'USDT', round: 'down' } },
    });
    for (const status of ['Frozen', 'Blocked'] as const) {
      expect(first(usdtIn({ balances: { native: { free: 10n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 50_000_000n, status } } }))?.code).toBe('frozen');
    }
  });
  test('the fee is the binding constraint for a USDT seller with too little PDEX', () => {
    const b = { native: { free: P, reserved: 0n, frozen: 0n }, usdt: { balance: 50_000_000n, status: 'Liquid' as const } };
    const r = preflightSwap(usdtIn({ balances: b }));
    expect(r.issues[0]).toMatchObject({ code: 'feeShort', vars: { need: { amount: FEE_BUF } } });
    expect(r.feePayer).toEqual({ asset: 'none', needPdex: FEE_BUF });
  });
  test('a wallet below its 1 PDEX minimum is told to add the gap AND the fee (UX rule 5.11 case)', () => {
    const b = { native: { free: P / 2n, reserved: 0n, frozen: 0n }, usdt: { balance: 50_000_000n, status: 'Liquid' as const } };
    expect(first(usdtIn({ balances: b }))).toMatchObject({ code: 'feeShort', vars: { need: { amount: P / 2n + FEE_BUF }, fee: { amount: FEE_BUF } } });
    const frozen = { native: { free: 3n * P, reserved: 0n, frozen: 3n * P }, usdt: { balance: 50_000_000n, status: 'Liquid' as const } };
    expect(first(usdtIn({ balances: frozen }))).toMatchObject({ code: 'feeShort', vars: { need: { amount: FEE_BUF } } });
  });
  test('fee in USDT when allowed (flag path): the USDT for the fee is counted with the swap', () => {
    const b = { native: { free: 0n, reserved: 0n, frozen: 0n }, usdt: { balance: 50_000_000n, status: 'Liquid' as const } };
    const ok = preflightSwap(usdtIn({ balances: b, amount: { ok: true, value: 10_000_000n }, feeInUsdt: { allowed: true, usdtForFee: 5_000n } }));
    expect(ok.feePayer).toEqual({ asset: 'USDT', estUsdt: 5_000n });
    expect(ok.max).toBe(50_000_000n - 1n - 5_000n);
    // With the fee in USDT and the amount right at the edge, the fee no longer fits.
    const edge = 50_000_000n - 1n;
    const r = preflightSwap(usdtIn({ balances: b, amount: { ok: true, value: edge }, quote: { amountIn: edge, amountOut: 10n ** 13n }, feeInUsdt: { allowed: true, usdtForFee: 5_000n } }));
    expect(r.issues[0]?.code).toBe('feeShort'); // planner says none: swap + fee does not fit, and no PDEX
  });
});

describe('a swap that would bring nothing (#546)', () => {
  const dust = (value: bigint, amountOut: bigint) => ctx({ amount: { ok: true, value }, quote: { amountIn: value, amountOut } });
  test('it is refused before the review, naming the least that works', () => {
    const issue = first(dust(1_000_000n, 0n))!;
    expect(issue).toMatchObject({ code: 'tooSmall', severity: 'block', copyKey: 'swap.tooSmall', vars: { amount: { asset: 'PDEX', round: 'up' } } });
    const least = (issue.vars.amount as { amount: bigint }).amount;
    const out = (v: bigint) => (getAmountOut(v, R_PDEX, R_USDT) as { value: bigint }).value;
    expect(out(least)).toBe(1n);
    expect(out(least - 1n)).toBe(0n);
    expect(first(dust(least, 1n))).toBeNull();
  });
  test('a pool that cannot pay out even the smallest unit says so instead', () => {
    const c = { ...dust(1_000_000n, 0n), reserves: { in: R_PDEX, out: 1n } };
    expect(first(c)).toMatchObject({ code: 'amountOutTooHigh', severity: 'block', vars: { max: { amount: 0n, asset: 'USDT' } } });
  });
});

describe('the receiving wallet minimum (BelowMinimum before the wallet opens)', () => {
  const empty = { native: { free: 0n, reserved: 0n, frozen: 0n }, usdt: { balance: 50_000_000n, status: 'Liquid' as const } };
  const feeIn = { allowed: true, usdtForFee: 5_000n };
  test('E5: a new wallet must receive at least 1 PDEX: spend at least 0.180721 USDT', () => {
    const v = 100_000n;
    const q = getAmountOut(v, R_USDT, R_PDEX) as { value: bigint };
    const issue = first(usdtIn({ balances: empty, feeInUsdt: feeIn, amount: { ok: true, value: v }, quote: { amountIn: v, amountOut: q.value } }));
    expect(issue).toMatchObject({ code: 'belowMinimum', copyKey: 'swap.spendAtLeast', vars: { amount: { amount: 180_721n, asset: 'USDT', round: 'up' } } });
    const q2 = getAmountOut(180_721n, R_USDT, R_PDEX) as { value: bigint };
    expect(first(usdtIn({ balances: empty, feeInUsdt: feeIn, amount: { ok: true, value: 180_721n }, quote: { amountIn: 180_721n, amountOut: q2.value } }))).toBeNull();
  });
  test('exact out below 1 PDEX: "Buy at least 1 PDEX"', () => {
    const out = P / 2n;
    const q = getAmountIn(out, R_USDT, R_PDEX) as { value: bigint };
    expect(first(usdtIn({ kind: 'exactOut', balances: empty, feeInUsdt: feeIn, amount: { ok: true, value: out }, quote: { amountIn: q.value, amountOut: out } }))).toMatchObject({ code: 'belowMinimum', copyKey: 'err.belowMinimum.main' });
  });
  test('a pool too shallow to ever deliver 1 PDEX says the most it can pay out, keeping its own 1 PDEX (DECISIONS 256)', () => {
    const tiny = { in: 1_000_000n, out: P + 4n * P / 1000n };
    expect(first(usdtIn({ reserves: tiny, balances: empty, feeInUsdt: feeIn, amount: { ok: true, value: 1_000n }, quote: { amountIn: 1_000n, amountOut: 10n } }))).toMatchObject({ code: 'amountOutTooHigh', vars: { max: { amount: 4n * P / 1000n } } });
  });
  test('an account that already holds PDEX may receive less than 1 PDEX', () => {
    const v = 100_000n;
    const q = getAmountOut(v, R_USDT, R_PDEX) as { value: bigint };
    expect(first(usdtIn({ amount: { ok: true, value: v }, quote: { amountIn: v, amountOut: q.value } }))).toBeNull();
  });
  test('USDT with a minimum above 1: the same rule for a wallet with no USDT', () => {
    const noUsdt = { native: { free: 10n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'none' as const } };
    const v = P / 100n;
    const q = getAmountOut(v, R_PDEX, R_USDT) as { value: bigint };
    const c = ctx({ minBalances: { PDEX: P, USDT: 10_000n }, balances: noUsdt, amount: { ok: true, value: v }, quote: { amountIn: v, amountOut: q.value } });
    expect(first(c)).toMatchObject({ code: 'belowAssetMinimum', copyKey: 'preflight.spendAtLeastForUsdt', vars: { min: { amount: 10_000n, asset: 'USDT' } } });
    expect(first({ ...c, kind: 'exactOut', typedDecimals: 6, amount: { ok: true, value: 5_000n }, quote: { amountIn: v, amountOut: 5_000n } })).toMatchObject({ code: 'belowAssetMinimum', copyKey: 'preflight.receiveAtLeastUsdt' });
    expect(first({ ...c, reserves: { in: R_PDEX, out: 9_000n } })?.code).toBe('amountOutTooHigh');
  });
  test('a tUSDT minimum the pool can no longer pay while it keeps its own: the most it can pay, not an input it would refuse (DECISIONS 256)', () => {
    // 15,000 base units with a 10,000 minimum: the pool pays out at most 5,000. The formula alone
    // reaches the minimum at 4,535.542654900729 PDEX in (10,050 out), which would leave it 4,950.
    const noUsdt = { native: { free: 1000n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'none' as const } };
    const shallow = { in: R_PDEX, out: 15_000n };
    const v = 100n * P;
    const q = getAmountOut(v, shallow.in, shallow.out) as { value: bigint };
    expect(first(ctx({ minBalances: { PDEX: P, USDT: 10_000n }, reserves: shallow, balances: noUsdt, amount: { ok: true, value: v }, quote: { amountIn: v, amountOut: q.value } })))
      .toMatchObject({ code: 'amountOutTooHigh', copyKey: 'err.amountOutTooHigh.main', secondKey: 'err.amountOutTooHigh.second', vars: { asset: { text: 'USDT' }, max: { amount: 5_000n, asset: 'USDT', round: 'down' } } });
  });
  test('leastOutOf: minimum received for exact in, the exact amount for exact out', () => {
    expect(leastOutOf('exactIn', { amountOut: 17_100_388n }, 50)).toBe(17_014_887n);
    expect(leastOutOf('exactOut', { amountOut: 5n }, 50)).toBe(5n);
  });
});

describe('quote integrity and the single-source cap', () => {
  test('mismatch and deviation refuse block signing', () => {
    expect(first(ctx({ integrity: { block: 'mismatch', review: false, singleSource: false, deviation: 'ok', shownDeviationBps: null } }))?.code).toBe('mismatch');
    expect(first(ctx({ integrity: { block: 'deviationRefuse', review: false, singleSource: false, deviation: 'refuse', shownDeviationBps: 600 } }))?.code).toBe('deviationRefuse');
  });
  test('single-source mode caps the USDT side when a cap is set', () => {
    const single = { block: null, review: false, singleSource: true, deviation: 'ok' as const, shownDeviationBps: null };
    expect(first(ctx({ integrity: single, singleSourceCapUsdt: 10_000_000n }))).toMatchObject({ code: 'singleSourceCap', vars: { cap: { amount: 10_000_000n, asset: 'USDT' } } });
    expect(first(ctx({ integrity: single, singleSourceCapUsdt: 20_000_000n }))).toBeNull();
    expect(first(ctx({ integrity: single, singleSourceCapUsdt: null }))).toBeNull(); // testnet: labelled, no cap
    expect(first(usdtIn({ integrity: single, singleSourceCapUsdt: 9_999_999n }))?.code).toBe('singleSourceCap');
  });
});

describe('maxInput', () => {
  test('unknown until balances and fee are known; capped by the overflow bound', () => {
    expect(maxInput(ctx({ balances: null }), null)).toBeNull();
    expect(maxInput(ctx({ fee: null }), null)).toBeNull();
    expect(maxInput(ctx({ fee: 'failed' }), null)).toBeNull();
    const rich = ctx({ balances: { native: { free: 10n ** 30n, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'none' } }, reserves: { in: 10n, out: 10n ** 30n } });
    expect(maxInput(rich, null)).toBe(swapOverflowLimit(10n, 10n ** 30n));
    expect(maxInput(ctx({ reserves: null }), null)).toBe(999n * P - FEE_BUF);
  });
});

describe('keep-minimum on keeps the old keepMin wording (MON-15 copy split)', () => {
  test('keep-alive on and too much: err.keepMin, not err.cannotEmpty', () => {
    const v = 94n * P / 10n;
    const c = ctx({ keepAlive: true, balances: { native: { free: 10n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'none' as const } }, amount: { ok: true, value: v }, quote: { amountIn: v, amountOut: 1_000_000n } });
    expect(first(c)).toMatchObject({ copyKey: 'err.keepMin.main', secondKey: 'err.keepMin.second' });
  });
});

// Round 1 (25 Nov 2026), and the 19 Nov finding: typing the whole PDEX balance on a wallet with nothing
// staked or locked said "Staked or locked PDEX cannot be used". The real cause is the network fee plus the
// 1 PDEX that stays in the wallet; the staked or locked line is for a wallet that has PDEX locked.
describe('more than the balance allows: the second line names the real cause', () => {
  const all = (b?: PreflightContext['balances'], keepAlive = true) => first(ctx({ keepAlive, ...(b ? { balances: b } : {}), amount: { ok: true, value: 1000n * P }, quote: { amountIn: 1000n * P, amountOut: 1n } }));
  test('nothing staked or locked: the fee and the 1 PDEX that stays, with the most that fits', () => {
    expect(all()).toMatchObject({ code: 'notEnough', copyKey: 'err.notEnough.main', secondKey: 'err.notEnough.feeAndMinimum',
      vars: { max: { amount: 999n * P - FEE_BUF, asset: 'PDEX', round: 'down' }, min: { amount: P, asset: 'PDEX', round: 'up' } } });
  });
  test('keep minimum off and nothing locked: the fee only', () => {
    expect(all(undefined, false)).toMatchObject({ code: 'notEnough', secondKey: 'preflight.useAtMost', vars: { max: { amount: 1000n * P - FEE_BUF, asset: 'PDEX', round: 'down' } } });
  });
  test.each([
    { frozen: 2n * P, reserved: 3n * P / 2n, consumers: 0, keepAlive: true, floor: P, second: 'err.notEnough.feeAndMinimum' },
    { frozen: P, reserved: 0n, consumers: 0, keepAlive: true, floor: P, second: 'err.notEnough.feeAndMinimum' },
    { frozen: P / 2n, reserved: 0n, consumers: 1, keepAlive: false, floor: P, second: 'err.notEnough.feeAndMinimum' },
    { frozen: P / 2n, reserved: 0n, consumers: 0, keepAlive: false, floor: P / 2n, second: 'err.notEnough.second' },
  ])('explains the effective spending floor with frozen=$frozen, reserved=$reserved, consumers=$consumers, keepAlive=$keepAlive', ({ frozen, reserved, consumers, keepAlive, floor, second }) => {
    const balances = { native: { free: 1000n * P, frozen, reserved, consumers }, usdt: { balance: 0n, status: 'none' as const } };
    expect(all(balances, keepAlive)).toMatchObject({
      code: 'notEnough', secondKey: second, vars: { max: { amount: 1000n * P - floor - FEE_BUF } },
    });
  });
  test('PDEX locked or staked: still names the locked PDEX', () => {
    const locked = { native: { free: 1000n * P, reserved: 0n, frozen: 100n * P }, usdt: { balance: 0n, status: 'none' as const } };
    expect(all(locked)).toMatchObject({ code: 'notEnough', secondKey: 'err.notEnough.second', vars: { max: { amount: 900n * P - FEE_BUF, asset: 'PDEX', round: 'down' } } });
  });
});
