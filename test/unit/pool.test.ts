// Pool core (M3): deposit and withdrawal plans against the pallet's own
// arithmetic (27.0.0), the reference vectors from the testnet note and LLD 6.2
// E7/E8, ratio linking, protective rounding, the replay before the wallet,
// the ReserveLeftLessThanMinimal guard, the position and both pre-flights.

import { describe, expect, test } from 'vitest';
import {
  expectedOut, linkedAmount, maxRemove, planAdd, planRemove, poolIsEmpty, poolPresign, poolResult, shareAfterBps, sharesForPercent,
  simulateAdd, simulateRemove, smallestAdd, smallestRemove, MINT_MIN_LIQUIDITY, type PoolState,
} from '../../src/core/pool/plan.ts';
import { addLiquidityAmounts, maxBurnForReserveLeft, mulDivChecked } from '../../src/core/amm/liquidity.ts';
import { poolPrices, positionOf } from '../../src/core/pool/position.ts';
import { addRoom, maxAdd, preflightAdd, preflightRemove, sharesText, type AddContext, type RemoveContext } from '../../src/core/pool/preflight.ts';
import type { AssetKindJson } from '../../src/core/encoding/assetKind.ts';

const P = 10n ** 12n;
const R_PDEX = 2_227_222_222_222_222n;
const R_USDT = 399_110_075n;
const S = 942_809_041_582n; // isqrt(2,222,222,222,222,222 x 400,000,000): the seed's shares, 100 of them locked
const ST: PoolState = { reservePdex: R_PDEX, reserveUsdt: R_USDT, lpSupply: S };
const PAIR: [AssetKindJson, AssetKindJson] = ['Native', { WithId: '777001' }];
const MINS = { PDEX: P, USDT: 1n };
const FEE = 19_408_000_000n;
const FEE_BUF = 23_289_600_000n;
const ME = 'esME';

describe('reference vectors (LLD 6.2 E7, E8; testnet note)', () => {
  test('E7: add 10 tUSDT pairs with 55.804710573197 PDEX; the pallet takes 9.999999 tUSDT and gives 23,622,779,938 shares (2.44%)', () => {
    const r = planAdd(ST, 'USDT', 10_000_000n, 50, ME, PAIR);
    expect(r).toEqual({
      ok: true,
      plan: {
        kind: 'add', pair: PAIR, pdexDesired: 55_804_710_573_197n, usdtDesired: 10_000_000n,
        pdexMin: 55_525_687_020_332n, usdtMin: 9_950_000n, // ceil(x * 0.995) of what the pallet takes
        expectedPdex: 55_804_710_573_197n, expectedUsdt: 9_999_999n, expectedShares: 23_622_779_938n, mintTo: ME,
      },
    });
    expect(shareAfterBps(0n, 23_622_779_938n, S)).toBe(244);
  });
  test('typing the PDEX side gives the same deposit (the other side is the pallet quote, rounded down)', () => {
    const r = planAdd(ST, 'PDEX', 55_804_710_573_197n, 50, ME, PAIR);
    expect(r.ok && r.plan.usdtDesired).toBe(9_999_999n);
    expect(r.ok && r.plan.expectedShares).toBe(23_622_779_938n);
    expect(linkedAmount('PDEX', 55_804_710_573_197n, ST)).toBe(9_999_999n);
    expect(linkedAmount('USDT', 10_000_000n, ST)).toBe(55_804_710_573_197n);
  });
  test('E8: withdraw 1% of the supply: about 22.272222 PDEX and 3.991100 tUSDT; minimums rounded up', () => {
    const plan = planRemove(ST, S / 100n, 50, ME, PAIR);
    expect(plan).toEqual({
      kind: 'remove', pair: PAIR, shares: 9_428_090_415n, pdexMin: 22_160_861_109_184n, usdtMin: 3_971_145n,
      expectedPdex: 22_272_222_220_285n, expectedUsdt: 3_991_100n, withdrawTo: ME,
    });
  });
  test('the first deposit locked 100 base units, and the pallet refuses 100 shares or fewer', () => {
    expect(MINT_MIN_LIQUIDITY).toBe(100n);
    expect(smallestAdd(ST, 'USDT')).toBe(2n);
    expect(smallestAdd(ST, 'PDEX')).toBe(5_580_472n);
    expect(planAdd(ST, 'USDT', 1n, 50, ME, PAIR)).toEqual({ ok: false, error: 'tooSmall' });
    expect(planAdd(ST, 'PDEX', 5_580_471n, 50, ME, PAIR)).toEqual({ ok: false, error: 'tooSmall' });
    // A pool whose shares are worth a lot: the threshold is real.
    const big: PoolState = { reservePdex: 1_000n * P, reserveUsdt: 1_000_000_000n, lpSupply: 1_000n };
    const min = smallestAdd(big, 'PDEX') as bigint;
    expect(planAdd(big, 'PDEX', min, 0, ME, PAIR).ok).toBe(true);
    expect(planAdd(big, 'PDEX', min - 1n, 0, ME, PAIR).ok).toBe(false);
    const r = planAdd(big, 'PDEX', min, 0, ME, PAIR);
    expect(r.ok && r.plan.expectedShares).toBe(101n);
  });
});

describe('plans', () => {
  test('an empty pool or a zero amount is not planned', () => {
    expect(planAdd({ ...ST, lpSupply: 0n }, 'PDEX', P, 50, ME, PAIR)).toEqual({ ok: false, error: 'emptyPool' });
    expect(planAdd({ ...ST, reserveUsdt: 0n }, 'PDEX', P, 50, ME, PAIR)).toEqual({ ok: false, error: 'emptyPool' });
    expect(planAdd(ST, 'PDEX', 0n, 50, ME, PAIR)).toEqual({ ok: false, error: 'zero' });
    expect(smallestAdd({ ...ST, reservePdex: 0n }, 'PDEX')).toBeNull();
    expect(smallestRemove({ ...ST, lpSupply: 0n })).toBeNull();
    expect(poolIsEmpty(ST)).toBe(false);
  });
  test('0% protection: minimums equal what the pallet takes, so an unchanged pool accepts it', () => {
    const r = planAdd(ST, 'USDT', 10_000_000n, 0, ME, PAIR);
    expect(r.ok && [r.plan.pdexMin, r.plan.usdtMin]).toEqual([55_804_710_573_197n, 9_999_999n]);
    expect(r.ok && simulateAdd(r.plan, ST)).toEqual({ ok: true, pdex: 55_804_710_573_197n, usdt: 9_999_999n, shares: 23_622_779_938n });
  });
  test('percentages: floor of the holding; 100% is the holding exactly; bad input refused', () => {
    expect(sharesForPercent(1_000n, 25)).toBe(250n);
    expect(sharesForPercent(3n, 25)).toBe(0n);
    expect(sharesForPercent(999n, 100)).toBe(999n);
    expect(() => sharesForPercent(1n, 0)).toThrow(RangeError);
    expect(() => sharesForPercent(1n, 101)).toThrow(RangeError);
    expect(() => sharesForPercent(1n, 2.5)).toThrow(RangeError);
    expect(() => sharesForPercent(-1n, 50)).toThrow(RangeError);
  });
  test('expected amounts out are floor(shares x R / S); out of range refused', () => {
    expect(expectedOut(S, ST)).toEqual({ pdex: R_PDEX, usdt: R_USDT });
    expect(() => expectedOut(S + 1n, ST)).toThrow(RangeError);
    expect(() => expectedOut(-1n, ST)).toThrow(RangeError);
    expect(() => expectedOut(1n, { ...ST, lpSupply: 0n })).toThrow(RangeError);
  });
  test('smallest withdrawal returns at least one base unit of both: max(ceil(S / R))', () => {
    expect(smallestRemove(ST)).toBe(2_363n);
    expect(expectedOut(2_363n, ST).usdt).toBe(1n);
    expect(expectedOut(2_362n, ST).usdt).toBe(0n);
    expect(smallestRemove({ reservePdex: 10n, reserveUsdt: 1_000n, lpSupply: 100n })).toBe(10n); // the PDEX side binds
  });
});

describe('ReserveLeftLessThanMinimal: the pool is never emptied (pallet 27.0.0: reserve_left >= minimum_balance)', () => {
  test('testnet: the pool keeps 1 PDEX, so the last 423,311,618 shares cannot leave', () => {
    const max = maxRemove(ST, MINS);
    expect(max).toBe(942_385_729_964n);
    const at = expectedOut(max, ST);
    expect(R_PDEX - at.pdex).toBeGreaterThanOrEqual(P);
    const over = expectedOut(max + 1n, ST);
    expect(R_PDEX - over.pdex).toBeLessThan(P);
    expect(simulateRemove({ shares: max, pdexMin: 0n, usdtMin: 0n }, ST, MINS).ok).toBe(true);
    expect(simulateRemove({ shares: max + 1n, pdexMin: 0n, usdtMin: 0n }, ST, MINS)).toEqual({ ok: false, error: 'ReserveLeftLessThanMinimal' });
  });
  test('the formula is exact at both sides and for small numbers (exhaustive)', () => {
    for (let r1 = 1n; r1 <= 12n; r1++) for (let r2 = 1n; r2 <= 12n; r2++) for (let s = 1n; s <= 9n; s++) for (let m1 = 0n; m1 <= 3n; m1++) {
      const m2 = (m1 + 1n) % 3n;
      const max = maxBurnForReserveLeft(r1, r2, s, m1, m2);
      const fits = (b: bigint) => r1 - (b * r1) / s >= m1 && r2 - (b * r2) / s >= m2;
      let brute = 0n;
      for (let b = 0n; b <= s; b++) if (fits(b)) brute = b;
      if (r1 < m1 || r2 < m2) expect(max).toBe(0n);
      else expect(max).toBe(brute);
    }
  });
  test('refuses impossible inputs; an empty pool allows nothing', () => {
    expect(() => maxBurnForReserveLeft(0n, 1n, 1n, 0n, 0n)).toThrow(RangeError);
    expect(() => maxBurnForReserveLeft(1n, 1n, 0n, 0n, 0n)).toThrow(RangeError);
    expect(() => maxBurnForReserveLeft(1n, 1n, 1n, -1n, 0n)).toThrow(RangeError);
    expect(() => maxBurnForReserveLeft(1n, 0n, 1n, 0n, 0n)).toThrow(RangeError);
    expect(() => maxBurnForReserveLeft(1n, 1n, 1n, 0n, -1n)).toThrow(RangeError);
    expect(maxRemove({ ...ST, reserveUsdt: 0n }, MINS)).toBe(0n);
  });
});

describe('simulations: the pallet checks, in order', () => {
  const add = planAdd(ST, 'USDT', 10_000_000n, 50, ME, PAIR);
  if (!add.ok) throw new Error('setup');
  const plan = add.plan;
  test('deposit: price moved within protection still goes through, taking less of one side', () => {
    const cheaperUsdt: PoolState = { ...ST, reserveUsdt: R_USDT + R_USDT / 400n }; // USDT reserve +0.25%
    const s = simulateAdd(plan, cheaperUsdt);
    expect(s.ok).toBe(true);
    expect(s.ok && s.pdex).toBeLessThan(plan.pdexDesired); // branch two: USDT kept, PDEX optimal
  });
  test('deposit: beyond protection fails with the side that moved', () => {
    expect(simulateAdd(plan, { ...ST, reserveUsdt: R_USDT - R_USDT / 50n })).toEqual({ ok: false, error: 'AssetTwoDepositDidNotMeetMinimum' });
    expect(simulateAdd(plan, { ...ST, reserveUsdt: R_USDT + R_USDT / 50n })).toEqual({ ok: false, error: 'AssetOneDepositDidNotMeetMinimum' });
    expect(simulateAdd({ ...plan, pdexDesired: 0n }, ST)).toEqual({ ok: false, error: 'WrongDesiredAmount' });
    expect(simulateAdd({ ...plan, usdtDesired: 0n }, ST)).toEqual({ ok: false, error: 'WrongDesiredAmount' });
    expect(simulateAdd(plan, { ...ST, lpSupply: 0n })).toEqual({ ok: false, error: 'emptyPool' });
    expect(simulateAdd({ pdexDesired: 1n, usdtDesired: 1n, pdexMin: 0n, usdtMin: 0n }, ST)).toEqual({ ok: false, error: 'InsufficientLiquidityMinted' });
  });
  test('withdrawal: every refusal the pallet makes', () => {
    const rem = planRemove(ST, S / 100n, 50, ME, PAIR);
    expect(simulateRemove(rem, ST, MINS)).toEqual({ ok: true, pdex: 22_272_222_220_285n, usdt: 3_991_100n });
    expect(simulateRemove(rem, { ...ST, reservePdex: R_PDEX - R_PDEX / 50n }, MINS)).toEqual({ ok: false, error: 'AssetOneWithdrawalDidNotMeetMinimum' });
    expect(simulateRemove(rem, { ...ST, reserveUsdt: R_USDT - R_USDT / 50n }, MINS)).toEqual({ ok: false, error: 'AssetTwoWithdrawalDidNotMeetMinimum' });
    expect(simulateRemove({ ...rem, shares: 1n, pdexMin: 0n, usdtMin: 0n }, ST, MINS)).toEqual({ ok: false, error: 'AssetTwoWithdrawalDidNotMeetMinimum' }); // USDT side rounds to zero
    expect(simulateRemove({ ...rem, shares: 0n }, ST, MINS)).toEqual({ ok: false, error: 'ZeroLiquidity' });
    expect(simulateRemove({ ...rem, shares: S + 1n }, ST, MINS)).toEqual({ ok: false, error: 'BalanceLow' });
    expect(simulateRemove(rem, { ...ST, lpSupply: 0n }, MINS)).toEqual({ ok: false, error: 'emptyPool' });
    expect(simulateRemove({ shares: 1n, pdexMin: 0n, usdtMin: 0n }, { reservePdex: 10n, reserveUsdt: 10n, lpSupply: 10n }, { PDEX: 0n, USDT: 0n })).toEqual({ ok: true, pdex: 1n, usdt: 1n });
    expect(simulateRemove({ shares: 1n, pdexMin: 0n, usdtMin: 0n }, { reservePdex: 10n, reserveUsdt: 10n, lpSupply: 10n }, { PDEX: 0n, USDT: 10n })).toEqual({ ok: false, error: 'ReserveLeftLessThanMinimal' });
  });
});

describe('before the wallet: the reviewed call is replayed on the fresh pool', () => {
  const add = planAdd(ST, 'USDT', 10_000_000n, 50, ME, PAIR);
  if (!add.ok) throw new Error('setup');
  const rem = planRemove(ST, S / 100n, 50, ME, PAIR);
  test('unchanged: send', () => {
    expect(poolPresign(add.plan, ST, MINS, 10)).toEqual({ action: 'send' });
    expect(poolPresign(rem, ST, MINS, 10)).toEqual({ action: 'send' });
  });
  test('a small move inside the reconfirm line: send; more: review again; failing: review again', () => {
    const tiny: PoolState = { ...ST, reserveUsdt: R_USDT + R_USDT / 100_000n };
    expect(poolPresign(add.plan, tiny, MINS, 10)).toEqual({ action: 'send' });
    const moved: PoolState = { ...ST, reserveUsdt: R_USDT + R_USDT / 400n };
    expect(poolPresign(add.plan, moved, MINS, 10)).toEqual({ action: 'reReview', reason: 'changed' });
    expect(poolPresign(add.plan, { ...ST, reserveUsdt: R_USDT - R_USDT / 50n }, MINS, 10)).toEqual({ action: 'reReview', reason: 'wouldFail' });
    // Withdrawal: a better figure needs no second look; a worse one does.
    expect(poolPresign(rem, { ...ST, reservePdex: R_PDEX + R_PDEX / 100n }, MINS, 10)).toEqual({ action: 'send' });
    expect(poolPresign(rem, { ...ST, reservePdex: R_PDEX - R_PDEX / 400n }, MINS, 10)).toEqual({ action: 'reReview', reason: 'changed' });
    expect(poolPresign(rem, { ...ST, reserveUsdt: R_USDT - R_USDT / 400n }, MINS, 10)).toEqual({ action: 'reReview', reason: 'changed' });
    expect(poolPresign(rem, { ...ST, reservePdex: R_PDEX - R_PDEX / 50n }, MINS, 10)).toEqual({ action: 'reReview', reason: 'wouldFail' });
    // Supply grew (someone else added): fewer shares for the same deposit.
    expect(poolPresign(add.plan, { reservePdex: R_PDEX * 2n, reserveUsdt: R_USDT * 2n, lpSupply: S * 2n + S / 100n }, MINS, 10)).toEqual({ action: 'reReview', reason: 'changed' });
  });
});

describe('results come from the event, for this pool and share token only', () => {
  const ev = { kind: 'added' as const, amount1: 5n, amount2: 6n, shares: 7n, pool: ['Native', { WithId: '777001' }] as [AssetKindJson, AssetKindJson], lpToken: '256008' };
  const req = { kind: 'add' as const, pair: PAIR, lpTokenId: '256008' };
  test('amounts in call order (PDEX, USDT)', () => {
    expect(poolResult(req, ev)).toEqual({ kind: 'amounts', pdex: 5n, usdt: 6n, shares: 7n });
    expect(poolResult(req, { ...ev, pool: [{ WithId: '0777001' }, 'Native'] })).toEqual({ kind: 'unreadable' }); // the pool id has one order: Native first
    expect(poolResult(req, { ...ev, pool: ['Native', { WithId: '0777001' }] })).toEqual({ kind: 'amounts', pdex: 5n, usdt: 6n, shares: 7n }); // ids compare by value
    expect(poolResult({ ...req, kind: 'remove' }, { ...ev, kind: 'removed' })).toEqual({ kind: 'amounts', pdex: 5n, usdt: 6n, shares: 7n });
  });
  test('anything else is unreadable, never guessed', () => {
    expect(poolResult(req, null)).toEqual({ kind: 'unreadable' });
    expect(poolResult(req, { ...ev, kind: 'removed' })).toEqual({ kind: 'unreadable' });
    expect(poolResult(req, { ...ev, pool: [null, 'Native'] })).toEqual({ kind: 'unreadable' });
    expect(poolResult(req, { ...ev, pool: ['Native', null] })).toEqual({ kind: 'unreadable' });
    expect(poolResult(req, { ...ev, pool: ['Native', { WithId: '6' }] })).toEqual({ kind: 'unreadable' });
    expect(poolResult(req, { ...ev, pool: ['Native', 'Native'] })).toEqual({ kind: 'unreadable' });
    expect(poolResult(req, { ...ev, lpToken: '1' })).toEqual({ kind: 'unreadable' });
    expect(poolResult(req, { ...ev, lpToken: null })).toEqual({ kind: 'unreadable' });
    expect(poolResult({ ...req, lpTokenId: null }, ev)).toEqual({ kind: 'unreadable' });
  });
});

describe('position and pool card', () => {
  test('prices both ways, rounded down; none for an empty pool', () => {
    expect(poolPrices(ST, { PDEX: 12, USDT: 6 })).toEqual({ usdtPerPdex: 179_196n, pdexPerUsdt: 5_580_471_057_319n });
    expect(poolPrices({ ...ST, reserveUsdt: 0n }, { PDEX: 12, USDT: 6 })).toBeNull();
    expect(poolPrices({ ...ST, reservePdex: 0n }, { PDEX: 12, USDT: 6 })).toBeNull();
  });
  test('share, tiny share and value in both tokens', () => {
    expect(positionOf(S / 100n, ST)).toEqual({ shares: S / 100n, shareBps: 99, tiny: false, pdex: 22_272_222_220_285n, usdt: 3_991_100n });
    expect(positionOf(1_000n, ST)).toMatchObject({ shareBps: 0, tiny: true });
    expect(positionOf(0n, ST)).toMatchObject({ shareBps: 0, tiny: false, pdex: 0n, usdt: 0n });
    expect(positionOf(1n, { ...ST, lpSupply: 0n })).toBeNull();
    expect(() => positionOf(S + 1n, ST)).toThrow(RangeError);
    expect(() => positionOf(-1n, ST)).toThrow(RangeError);
  });
  test('share after a deposit counts what is already held', () => {
    expect(shareAfterBps(S, S, S)).toBe(10_000);
    expect(shareAfterBps(0n, 0n, 0n)).toBe(0);
  });
});

const OK_INTEGRITY = { block: null, review: false, singleSource: true, deviation: 'ok', shownDeviationBps: null } as const;

function base() {
  return {
    configOk: true, approvalsAllowed: true, signingIssue: null, poolCapability: true, connection: 'connected' as const, pool: 'ok' as const,
    state: ST, fresh: true, protection: { bps: 50, valid: true }, account: ME, recipientValid: true, integrity: OK_INTEGRITY,
    balances: { native: { free: 1_000n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 50_000_000n, status: 'Liquid' as const } },
    minBalances: MINS, fee: FEE as bigint | null | 'failed', feeBufferBps: 2000, pair: PAIR, maxConsumers: 16, trial: null,
  };
}
const addCtx = (o: Partial<AddContext> = {}): AddContext => ({ ...base(), statusAllows: true, held: 5n, side: 'USDT', amount: { ok: true, value: 10_000_000n }, typedDecimals: 6, ...o });
const firstAdd = (o: Partial<AddContext> = {}) => preflightAdd(addCtx(o)).issues[0] ?? null;

describe('deposit pre-flight', () => {
  test('happy path: no issue, the plan, and Max on each side', () => {
    const r = preflightAdd(addCtx());
    expect(r.issues).toEqual([]);
    expect(r.plan?.expectedShares).toBe(23_622_779_938n);
    // USDT room 49.999999 (keeps 1 base unit) binds both fields here: the PDEX
    // field's linked USDT must fit it too.
    expect(r.max.USDT).toBe(49_999_999n);
    expect(r.max.PDEX).toBe(279_023_552_865_988n);
    expect(linkedAmount('PDEX', 279_023_552_865_988n, ST)).toBe(49_999_999n);
    expect(linkedAmount('PDEX', 279_023_552_865_989n, ST)).toBe(50_000_000n);
    const viaMax = planAdd(ST, 'USDT', r.max.USDT as bigint, 50, ME, PAIR);
    expect(viaMax.ok && viaMax.plan.pdexDesired).toBeLessThanOrEqual(999n * P - FEE_BUF);
  });
  test('Max is bounded by the other side: little PDEX caps the USDT field, and the result fits exactly', () => {
    const balances = { native: { free: 2n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 50_000_000n, status: 'Liquid' as const } };
    const r = preflightAdd(addCtx({ balances }));
    const pdexRoom = P - FEE_BUF;
    const usdtMax = r.max.USDT as bigint;
    expect(linkedAmount('USDT', usdtMax, ST)).toBeLessThanOrEqual(pdexRoom);
    expect(linkedAmount('USDT', usdtMax + 1n, ST)).toBeGreaterThan(pdexRoom);
    const pdexMax = r.max.PDEX as bigint;
    expect(pdexMax).toBe(pdexRoom);
    expect(preflightAdd(addCtx({ balances, amount: { ok: true, value: usdtMax } })).issues).toEqual([]);
    expect(firstAdd({ balances, amount: { ok: true, value: usdtMax + 1n } })?.code).toBe('notEnough');
  });
  test('a paused deposit explains only the blocked Pool action', () => {
    expect(firstAdd({ statusAllows: false })).toMatchObject({
      code: 'status', severity: 'block', copyKey: 'status.paused.pool', secondKey: 'status.paused.second',
    });
  });
  test.each([
    [{ configOk: false }, 'config', 'block'],
    [{ approvalsAllowed: false }, 'approvalsOff', 'block'],
    [{ connection: 'connecting' as const }, 'connecting', 'idle'],
    [{ connection: 'offline' as const }, 'offline', 'idle'],
    [{ connection: 'reconnecting' as const }, 'offline', 'idle'],
    [{ connection: 'wrong-network' as const }, 'wrongNetwork', 'idle'],
    [{ poolCapability: false }, 'capability', 'block'],
    [{ statusAllows: false }, 'status', 'block'],
    [{ pool: 'unknown' as const }, 'poolUnknown', 'idle'],
    [{ pool: 'none' as const }, 'noPool', 'block'],
    [{ pool: 'empty' as const }, 'emptyPool', 'block'],
    [{ protection: { bps: 50, valid: false } }, 'protection', 'block'],
    [{ amount: { ok: false as const, reason: 'empty' as const } }, 'empty', 'idle'],
    [{ amount: { ok: false as const, reason: 'grammar' as const } }, 'grammar', 'block'],
    [{ amount: { ok: false as const, reason: 'negative' as const } }, 'grammar', 'block'],
    [{ amount: { ok: false as const, reason: 'tooManyDecimals' as const } }, 'tooManyDecimals', 'block'],
    [{ amount: { ok: false as const, reason: 'zero' as const } }, 'zero', 'block'],
    [{ amount: { ok: false as const, reason: 'tooLarge' as const } }, 'tooLarge', 'block'],
    [{ state: null }, 'reading', 'idle'],
    [{ account: null }, 'connect', 'idle'],
    [{ recipientValid: false }, 'badRecipient', 'block'],
    [{ fresh: false }, 'updating', 'idle'],
    [{ integrity: null }, 'updating', 'idle'],
    [{ integrity: { ...OK_INTEGRITY, block: 'mismatch' as const } }, 'mismatch', 'block'],
    [{ integrity: { ...OK_INTEGRITY, block: 'deviationRefuse' as const } }, 'deviationRefuse', 'block'],
    [{ integrity: { ...OK_INTEGRITY, block: 'referenceStale' as const } }, 'referenceStale', 'block'],
    [{ balances: null }, 'balances', 'idle'],
    [{ fee: null }, 'feeEstimating', 'idle'],
    [{ fee: 'failed' as const }, 'feeFailed', 'block'],
  ])('%o -> %s (%s)', (o, code, severity) => {
    expect(firstAdd(o as Partial<AddContext>)).toMatchObject({ code, severity });
  });
  describe('consumer limit: a first pool deposit gives the wallet a share token it must hold', () => {
    const at = (consumers: number | undefined, held: bigint | null, max = 16) => ({
      held, maxConsumers: max,
      balances: { native: { free: 1_000n * P, reserved: 0n, frozen: 0n, ...(consumers === undefined ? {} : { consumers }) }, usdt: { balance: 50_000_000n, status: 'Liquid' as const } },
    });
    test('first deposit at the limit is refused with plain copy, before the amount can matter', () => {
      expect(firstAdd(at(16, 0n))).toMatchObject({ code: 'consumerLimit', severity: 'block', copyKey: 'pool.consumerLimit' });
      expect(firstAdd(at(17, 0n))?.code).toBe('consumerLimit');
      expect(firstAdd(at(3, 0n, 3))?.code).toBe('consumerLimit'); // the limit comes from the chain when it says
    });
    test('below the limit, a deposit on top of shares already held, or an unknown count: allowed', () => {
      expect(firstAdd(at(15, 0n))).toBeNull();
      expect(firstAdd(at(16, 1n))).toBeNull(); // the share token is already held: nothing new is created
      expect(firstAdd(at(undefined, 0n))).toBeNull();
    });
    test('at the limit with the holding not read yet: waits, never guesses', () => {
      expect(firstAdd(at(16, null))).toMatchObject({ code: 'updating', severity: 'idle' });
    });
    test('a withdrawal creates no new holding and is never stopped by it', () => {
      const r = preflightRemove(remCtx({ balances: at(16, 0n).balances, held: S / 100n, maxConsumers: 16 }));
      expect(r.issues).toEqual([]);
    });
  });
  test('too small names the smallest deposit on the typed side', () => {
    expect(firstAdd({ amount: { ok: true, value: 1n } })).toMatchObject({ code: 'tooSmall', secondKey: 'pool.addAtLeast', vars: { min: { amount: 2n, asset: 'USDT', round: 'up' } } });
    expect(firstAdd({ side: 'PDEX', typedDecimals: 12, amount: { ok: true, value: 1n } })).toMatchObject({ code: 'tooSmall', secondKey: 'pool.addAtLeast', vars: { min: { amount: 5_580_472n, asset: 'PDEX' } } });
  });
  test('the plan is shown before the wallet is connected (the other field), not after a block', () => {
    expect(preflightAdd(addCtx({ account: null })).plan?.expectedShares).toBe(23_622_779_938n);
    expect(preflightAdd(addCtx({ pool: 'none' })).plan).toBeNull();
  });
  test('the network fee must leave 1 PDEX: names the whole gap', () => {
    const native = { free: P + FEE_BUF / 2n, reserved: 0n, frozen: 0n };
    expect(firstAdd({ balances: { native, usdt: { balance: 50_000_000n, status: 'Liquid' } } })).toMatchObject({
      code: 'feeShort', vars: { need: { amount: FEE_BUF - FEE_BUF / 2n, asset: 'PDEX' }, fee: { amount: FEE_BUF } },
    });
    const below = { free: P / 2n, reserved: 0n, frozen: 0n };
    expect(firstAdd({ balances: { native: below, usdt: { balance: 50_000_000n, status: 'Liquid' } } })).toMatchObject({ code: 'feeShort', vars: { need: { amount: FEE_BUF + P / 2n } } });
  });
  test('not enough of either token names the most the typed field can take', () => {
    const native = { free: 50n * P, reserved: 0n, frozen: 0n };
    const r = preflightAdd(addCtx({ balances: { native, usdt: { balance: 50_000_000n, status: 'Liquid' } } }));
    expect(r.issues[0]).toMatchObject({ code: 'notEnough', copyKey: 'pool.notEnough', secondKey: 'pool.addAtMost', vars: { asset: { text: 'PDEX' }, max: { amount: r.max.USDT, asset: 'USDT', round: 'down' } } });
    const r2 = preflightAdd(addCtx({
      minBalances: { ...MINS, USDT: 123n },
      balances: { native: { free: 1_000n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 5_000_000n, status: 'Liquid' } },
    }));
    expect(r2.issues[0]).toMatchObject({
      code: 'notEnough', copyKey: 'pool.notEnough', secondKey: 'pool.addAtMostPlain',
      vars: {
        asset: { text: 'USDT' }, max: { amount: 4_999_877n, asset: 'USDT', round: 'down' },
        tokenMin: { amount: 123n, asset: 'USDT', round: 'up' },
      },
    });
    expect(firstAdd({ balances: { native: { free: 1_000n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 50_000_000n, status: 'Frozen' } } })?.code).toBe('frozen');
    expect(firstAdd({ balances: { native: { free: 1_000n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 50_000_000n, status: 'Blocked' } } })?.code).toBe('frozen');
    // Staked PDEX (frozen) cannot be added.
    expect(firstAdd({ balances: { native: { free: 1_000n * P, reserved: 0n, frozen: 990n * P }, usdt: { balance: 50_000_000n, status: 'Liquid' } } })?.code).toBe('notEnough');
  });
  test('room and Max are unknown until balances and the fee are read', () => {
    expect(addRoom({ balances: null, fee: FEE, feeBufferBps: 2000, minBalances: MINS })).toBeNull();
    expect(addRoom({ balances: base().balances, fee: null, feeBufferBps: 2000, minBalances: MINS })).toBeNull();
    expect(addRoom({ balances: base().balances, fee: 'failed', feeBufferBps: 2000, minBalances: MINS })).toBeNull();
    expect(maxAdd(null, { pdex: 1n, usdt: 1n })).toEqual({ PDEX: null, USDT: null });
    expect(maxAdd(ST, null)).toEqual({ PDEX: null, USDT: null });
    expect(maxAdd({ ...ST, reserveUsdt: 0n }, { pdex: 1n, usdt: 1n })).toEqual({ PDEX: null, USDT: null });
  });
});

const remCtx = (o: Partial<RemoveContext> = {}): RemoveContext => ({ ...base(), held: S / 100n, request: { kind: 'percent', percent: 100 }, ...o });
const firstRem = (o: Partial<RemoveContext> = {}) => preflightRemove(remCtx(o)).issues[0] ?? null;

test.each([ME, null])('a fast price blocks both Pool tabs with Pool guidance (account %s)', account => {
  const patch = { account, integrity: { ...OK_INTEGRITY, block: 'deviationRefuse' as const } };
  for (const issue of [firstAdd(patch), firstRem(patch)]) {
    expect(issue).toMatchObject({
      code: 'deviationRefuse', severity: 'block',
      copyKey: 'pool.deviationRefuse', secondKey: 'quote.deviationRefuse.second',
    });
  }
});

test.each(['mismatch', 'referenceStale', 'deviationRefuse'] as const)('disconnected: %s prevents wallet access on both tabs', block => {
  const patch = { account: null, integrity: { ...OK_INTEGRITY, block } };
  expect(firstAdd(patch)?.code).toBe(block);
  expect(firstRem(patch)?.code).toBe(block);
});

test('check exact shares against the pool before asking for an account', () => {
  const check = (value: bigint) => firstRem({ account: null, held: null, request: { kind: 'exact', amount: { ok: true, value } } });
  expect(check(123n)?.code).toBe('removeTooSmall');
  expect(check(2363n)?.code).toBe('connect');
  expect(check(S)?.code).toBe('reserveLeft');
  expect(firstRem({ account: null, state: null })?.code).toBe('reading');
});

describe('withdrawal pre-flight', () => {
  test('happy path: 100% of a 1% holding', () => {
    const r = preflightRemove(remCtx());
    expect(r.issues).toEqual([]);
    expect(r.shares).toBe(S / 100n);
    expect(r.plan?.expectedUsdt).toBe(3_991_100n);
    expect(r.maxShares).toBe(S / 100n);
  });
  test('a paused service never stops a withdrawal (no status check at all)', () => {
    expect('statusAllows' in remCtx()).toBe(false);
  });
  test.each([
    [{ configOk: false }, 'config'],
    [{ pool: 'empty' as const }, 'emptyPool'],
    [{ account: null }, 'connect'],
    [{ recipientValid: false }, 'badRecipient'],
    [{ state: null }, 'reading'],
    [{ held: null }, 'reading'],
    [{ held: 0n }, 'noShares'],
    [{ request: { kind: 'exact' as const, amount: { ok: false as const, reason: 'empty' as const } } }, 'empty'],
    [{ request: { kind: 'exact' as const, amount: { ok: false as const, reason: 'grammar' as const } } }, 'grammar'],
    [{ request: { kind: 'exact' as const, amount: { ok: false as const, reason: 'negative' as const } } }, 'grammar'],
    [{ request: { kind: 'exact' as const, amount: { ok: false as const, reason: 'tooManyDecimals' as const } } }, 'grammar'],
    [{ request: { kind: 'exact' as const, amount: { ok: false as const, reason: 'zero' as const } } }, 'zero'],
    [{ request: { kind: 'exact' as const, amount: { ok: false as const, reason: 'tooLarge' as const } } }, 'moreThanHeld'],
    [{ request: { kind: 'exact' as const, amount: { ok: true as const, value: S / 100n + 1n } } }, 'moreThanHeld'],
    [{ held: 3n, request: { kind: 'percent' as const, percent: 25 } }, 'removeTooSmall'],
    [{ held: 3n }, 'removeTooSmall'], // 3 shares give 0 tUSDT
    [{ fresh: false }, 'updating'],
    [{ integrity: { ...OK_INTEGRITY, block: 'mismatch' as const } }, 'mismatch'],
    [{ balances: null }, 'balances'],
    [{ fee: 'failed' as const }, 'feeFailed'],
  ])('%o -> %s', (o, code) => {
    expect(firstRem(o as Partial<RemoveContext>)?.code).toBe(code);
  });
  test('the pool keeps its minimum: the sole holder is told the most that can leave', () => {
    const r = preflightRemove(remCtx({ held: S - 100n }));
    expect(r.issues[0]).toMatchObject({ code: 'reserveLeft', copyKey: 'err.reserveLeft.main', secondKey: 'pool.reserveLeft.second', vars: { max: sharesText(942_385_729_964n) } });
    expect(r.maxShares).toBe(942_385_729_964n);
    expect(preflightRemove(remCtx({ held: S - 100n, request: { kind: 'exact', amount: { ok: true, value: 942_385_729_964n } } })).issues).toEqual([]);
    expect(sharesText(942_385_729_964n)).toEqual({ text: '942,385,729,964' });
  });
  test('names the holding when asking for more, and the smallest that returns both tokens', () => {
    expect(firstRem({ request: { kind: 'exact', amount: { ok: true, value: S } } })).toMatchObject({ code: 'moreThanHeld', vars: { held: { text: '9,428,090,415' } } });
    expect(firstRem({ request: { kind: 'exact', amount: { ok: true, value: 10n } } })).toMatchObject({ code: 'removeTooSmall', vars: { min: { text: '2,363' } } });
  });
  test('fee, frozen USDT, and a wallet without USDT whose least received is below the token minimum', () => {
    expect(firstRem({ balances: { native: { free: P, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'none' } } })).toMatchObject({ code: 'feeShort' });
    expect(firstRem({ balances: { native: { free: 10n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 1n, status: 'Frozen' } } })?.code).toBe('frozen');
    expect(firstRem({ balances: { native: { free: 10n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 1n, status: 'Blocked' } } })?.code).toBe('frozen');
    const noUsdt = { native: { free: 10n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'none' as const } };
    expect(firstRem({ balances: noUsdt })).toBeNull(); // testnet minimum is 1 base unit
    expect(firstRem({ balances: noUsdt, minBalances: { PDEX: P, USDT: 5_000_000n } })).toMatchObject({ code: 'belowAssetMinimum', vars: { min: { amount: 5_000_000n, asset: 'USDT' } } });
  });
  test('maxShares is unknown until the pool and holding are read', () => {
    expect(preflightRemove(remCtx({ held: null })).maxShares).toBeNull();
    expect(preflightRemove(remCtx({ state: null })).maxShares).toBeNull();
    expect(preflightRemove(remCtx({ pool: 'none' })).maxShares).toBeNull();
  });
});

describe('the two ignored branches are unreachable (DECISIONS 252)', () => {
  // addLiquidityAmounts and simulateAdd both keep the pallet's ensure!(amount1_optimal <= amount1_desired).
  // Proof: amount2_optimal = floor(a1 r2 / r1) > a2 gives a1 r2 >= (a2 + 1) r1 > a2 r1, so
  // a2 r1 / r2 < a1 and its floor is below a1. The loop checks the claim on every small case.
  test('when the second side is the limit, the first side quoted from it never exceeds what was desired', () => {
    let reached = 0;
    for (let a1 = 1n; a1 <= 14n; a1++) for (let a2 = 1n; a2 <= 14n; a2++) for (let r1 = 1n; r1 <= 14n; r1++) for (let r2 = 1n; r2 <= 14n; r2++) {
      if ((a1 * r2) / r1 <= a2) continue;
      reached++;
      expect((a2 * r1) / r2).toBeLessThan(a1);
    }
    expect(reached).toBeGreaterThan(5000);
  });
});

describe('withdrawal maths overflows where the pallet does (Sprint 5 review, info; S6-4)', () => {
  // remove_liquidity computes mul_div(lp_token_burn, reserve, total_supply) in u128 too: a product
  // above 2^128 - 1 is the pallet's Overflow, so the local replay must refuse the same withdrawals.
  const MAX = 2n ** 128n - 1n, THIRD = MAX / 3n;
  const HUGE: PoolState = { reservePdex: 10n ** 30n, reserveUsdt: 10n ** 12n, lpSupply: 10n ** 20n };
  const NO_MIN = { PDEX: 0n, USDT: 0n };
  test('the disconnected form refuses an overflowing burn', () => {
    expect(firstRem({ account: null, state: HUGE, minBalances: NO_MIN,
      request: { kind: 'exact', amount: { ok: true, value: HUGE.lpSupply / 2n } } })?.code).toBe('tooLarge');
  });
  test('shares x reserve above u128 is Overflow on either side, never a smaller number', () => {
    expect(simulateRemove({ shares: 5n * 10n ** 19n, pdexMin: 0n, usdtMin: 0n }, HUGE, NO_MIN)).toEqual({ ok: false, error: 'Overflow' });
    expect(simulateRemove({ shares: 5n * 10n ** 19n, pdexMin: 0n, usdtMin: 0n }, { ...HUGE, reservePdex: 10n ** 12n, reserveUsdt: 10n ** 30n }, NO_MIN)).toEqual({ ok: false, error: 'Overflow' });
  });
  test('the exact boundary: a product of 2^128 - 1 is taken, 2^128 is Overflow', () => {
    expect(simulateRemove({ shares: 3n, pdexMin: 0n, usdtMin: 0n }, { reservePdex: THIRD, reserveUsdt: THIRD, lpSupply: 3n }, NO_MIN)).toEqual({ ok: true, pdex: THIRD, usdt: THIRD });
    expect(simulateRemove({ shares: 2n, pdexMin: 0n, usdtMin: 0n }, { reservePdex: 2n ** 127n, reserveUsdt: 1n, lpSupply: 2n }, NO_MIN)).toEqual({ ok: false, error: 'Overflow' });
  });
  test('the pre-flight refuses it before the wallet, as too large', () => {
    const r = preflightRemove(remCtx({ state: HUGE, held: HUGE.lpSupply, request: { kind: 'percent', percent: 50 }, minBalances: NO_MIN }));
    expect(r.issues[0]?.code).toBe('tooLarge');
    expect(r.plan).toBeNull();
  });
});

describe('deposit maths overflows where the pallet does (audit MON-21)', () => {
  // The pallet's mul_div works in u128 (HigherPrecisionBalance) and answers
  // Overflow past 2^128 - 1; the local replay must refuse the same deposits.
  const BIG: PoolState = { reservePdex: 10n ** 18n, reserveUsdt: 10n ** 12n, lpSupply: 10n ** 15n };
  test('shares: amount x supply above u128 is Overflow, not a share count', () => {
    // 1e24 x 1e15 = 1e39 > 2^128 (about 3.4e38); the other side's quote, 1e24 x 1e12, still fits.
    expect(simulateAdd({ pdexDesired: 10n ** 24n, usdtDesired: 10n ** 18n, pdexMin: 0n, usdtMin: 0n }, BIG)).toEqual({ ok: false, error: 'Overflow' });
    expect(addLiquidityAmounts(10n ** 24n, 10n ** 18n, BIG.reservePdex, BIG.reserveUsdt, BIG.lpSupply)).toEqual({ ok: false, error: 'Overflow' });
  });
  test('the other side: amount x reserve above u128 is Overflow', () => {
    expect(simulateAdd({ pdexDesired: 10n ** 27n, usdtDesired: 10n ** 30n, pdexMin: 0n, usdtMin: 0n }, BIG)).toEqual({ ok: false, error: 'Overflow' });
    expect(simulateAdd({ pdexDesired: 10n ** 30n, usdtDesired: 10n ** 27n, pdexMin: 0n, usdtMin: 0n }, { ...BIG, reservePdex: 10n ** 12n, reserveUsdt: 10n ** 18n })).toEqual({ ok: false, error: 'Overflow' });
    expect(addLiquidityAmounts(10n ** 27n, 10n ** 30n, BIG.reservePdex, BIG.reserveUsdt, BIG.lpSupply)).toEqual({ ok: false, error: 'Overflow' });
  });
  test('shares on the second side alone above u128 is Overflow too (the pallet computes both)', () => {
    // a1 x R2 fits, so the second side is the one desired; 1e29 x 1e10 = 1e39 overflows, 0 x 1e10 does not.
    expect(addLiquidityAmounts(1n, 10n ** 29n, 1n, 10n ** 30n, 10n ** 10n)).toEqual({ ok: false, error: 'Overflow' });
  });
  // Review S5 L1: the exact boundary. 2^128 - 1 = 3 x 113427455640312821154458202477256070485.
  const MAX = 2n ** 128n - 1n, THIRD = MAX / 3n;
  test('mulDivChecked: a product of exactly 2^128 - 1 is taken, exactly 2^128 is Overflow', () => {
    expect(3n * THIRD).toBe(MAX);
    expect(mulDivChecked(3n, THIRD, 1n)).toBe(MAX);
    expect(mulDivChecked(2n, 2n ** 127n, 1n)).toBeNull();
  });
  test('an existing pool: shares from a product of exactly 2^128 - 1 are minted, exactly 2^128 is Overflow', () => {
    expect(addLiquidityAmounts(3n, 3n, 1n, 1n, THIRD)).toEqual({ ok: true, amount1: 3n, amount2: 3n, lpMinted: MAX });
    expect(addLiquidityAmounts(2n, 2n, 1n, 1n, 2n ** 127n)).toEqual({ ok: false, error: 'Overflow' });
  });
  test('an empty pool: a1 x a2 of exactly 2^128 - 1 is taken, exactly 2^128 is Overflow', () => {
    expect(addLiquidityAmounts(3n, THIRD, 0n, 0n, 0n)).toMatchObject({ ok: true, amount1: 3n, amount2: THIRD });
    expect(addLiquidityAmounts(2n, 2n ** 127n, 0n, 0n, 0n)).toEqual({ ok: false, error: 'Overflow' });
  });
  test('an empty pool: a1 x a2 above u128 is Overflow', () => {
    expect(addLiquidityAmounts(10n ** 20n, 10n ** 19n, 0n, 0n, 0n)).toEqual({ ok: false, error: 'Overflow' });
  });
  test('the plan and the pre-flight refuse it before the wallet, as too large', () => {
    expect(planAdd(BIG, 'PDEX', 10n ** 24n, 50, ME, PAIR)).toEqual({ ok: false, error: 'overflow' });
    expect(planAdd(BIG, 'PDEX', 10n ** 27n, 50, ME, PAIR)).toEqual({ ok: false, error: 'overflow' });
    expect(firstAdd({ state: BIG, side: 'PDEX', amount: { ok: true, value: 10n ** 24n }, typedDecimals: 12 })).toMatchObject({ code: 'tooLarge', copyKey: 'pool.tooLarge' });
  });
  test('realistic deposits are unchanged', () => {
    expect(simulateAdd({ pdexDesired: 100n * P, usdtDesired: 20_000_000n, pdexMin: 0n, usdtMin: 0n }, ST).ok).toBe(true);
  });
});
