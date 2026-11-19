// Pool deposit and withdrawal plans (LLD 3.7, 4.3, 4.4, 6.1). Import-free
// apart from core. The plan is what the review shows and what the wallet is
// asked to approve; `simulate*` replays the pallet's own checks (27.0.0) for a
// plan against a pool state, so the app can tell before the wallet opens
// whether the reviewed call would still go through at the current head.
//
// Order: asset1 is PDEX (Native), asset2 is USDT, the pool's own order and the
// order of the reserves the runtime API returns. The pallet reports amounts in
// the order of the call's arguments, so results read back the same way.
//
// Rounding, always against the user's exposure (LLD 6.1):
// - the other side of a deposit is floor(a * R_other / R_this), the pallet's
//   own quote, so the pallet never needs more than the review showed;
// - expected withdrawal amounts are floor(burn * R_i / S), the pallet's own;
// - every minimum is ceil(expected * (10000 - p) / 10000) of what the pallet
//   would take or pay at the reviewed state, never of the typed amount (at 0%
//   protection a minimum of the typed amount would refuse an unchanged pool).

import type { AssetKindJson } from '../encoding/assetKind.ts';
import { addLiquidityAmounts, maxBurnForReserveLeft, mulDivChecked, quoteOtherSide, MINT_MIN_LIQUIDITY } from '../amm/liquidity.ts';
import { minReceived } from '../amm/protection.ts';
import { BPS_DENOMINATOR } from '../amounts/rounding.ts';

export type PoolSide = 'PDEX' | 'USDT';

/** Reserves and total pool shares, read at one block. */
export interface PoolState { reservePdex: bigint; reserveUsdt: bigint; lpSupply: bigint }

export interface AddPlan {
  kind: 'add';
  /** [PDEX kind, USDT kind]: the call's asset1 and asset2. */
  pair: [AssetKindJson, AssetKindJson];
  pdexDesired: bigint;
  usdtDesired: bigint;
  pdexMin: bigint;
  usdtMin: bigint;
  /** What the pallet takes and gives at the reviewed state. */
  expectedPdex: bigint;
  expectedUsdt: bigint;
  expectedShares: bigint;
  mintTo: string;
}

export interface RemovePlan {
  kind: 'remove';
  pair: [AssetKindJson, AssetKindJson];
  shares: bigint;
  pdexMin: bigint;
  usdtMin: bigint;
  expectedPdex: bigint;
  expectedUsdt: bigint;
  withdrawTo: string;
}

export type LiquidityPlan = AddPlan | RemovePlan;

export function poolIsEmpty(p: PoolState): boolean {
  return p.reservePdex === 0n || p.reserveUsdt === 0n || p.lpSupply === 0n;
}

/** The other side of a deposit at the pool ratio (the pallet's quote, rounded down). */
export function linkedAmount(side: PoolSide, amount: bigint, p: PoolState): bigint {
  return side === 'PDEX' ? quoteOtherSide(amount, p.reservePdex, p.reserveUsdt) : quoteOtherSide(amount, p.reserveUsdt, p.reservePdex);
}

export type AddPlanResult =
  | { ok: true; plan: AddPlan }
  | { ok: false; error: 'emptyPool' | 'zero' | 'tooSmall' | 'overflow' };

/** A deposit of `amount` on `side`, the other side linked to the pool ratio. */
export function planAdd(
  p: PoolState, side: PoolSide, amount: bigint, protectionBps: number, mintTo: string, pair: [AssetKindJson, AssetKindJson],
): AddPlanResult {
  if (poolIsEmpty(p)) return { ok: false, error: 'emptyPool' };
  if (amount <= 0n) return { ok: false, error: 'zero' };
  const other = linkedAmount(side, amount, p);
  const pdexDesired = side === 'PDEX' ? amount : other;
  const usdtDesired = side === 'PDEX' ? other : amount;
  const r = addLiquidityAmounts(pdexDesired, usdtDesired, p.reservePdex, p.reserveUsdt, p.lpSupply);
  // The pallet's u128 maths overflows (audit MON-21); else the other side is 0 (WrongDesiredAmount) or 100 shares or fewer.
  if (!r.ok) return { ok: false, error: r.error === 'Overflow' ? 'overflow' : 'tooSmall' };
  return {
    ok: true,
    plan: {
      kind: 'add', pair, pdexDesired, usdtDesired,
      pdexMin: minReceived(r.amount1, protectionBps), usdtMin: minReceived(r.amount2, protectionBps),
      expectedPdex: r.amount1, expectedUsdt: r.amount2, expectedShares: r.lpMinted, mintTo,
    },
  };
}

/**
 * The smallest amount on `side` that gives more than 100 pool shares (the
 * pallet's InsufficientLiquidityMinted line), found by bisection: the shares a
 * deposit gives never fall as the deposit grows. null for an empty pool.
 */
export function smallestAdd(p: PoolState, side: PoolSide): bigint | null {
  if (poolIsEmpty(p)) return null;
  const valid = (x: bigint): boolean => planAdd(p, side, x, 0, '', ['Native', 'Native']).ok;
  // An amount that is always enough: 101 * R_this gives at least 101 * R on
  // each side the pallet takes, so at least 101 * S >= 101 shares.
  let hi = (MINT_MIN_LIQUIDITY + 1n) * (side === 'PDEX' ? p.reservePdex : p.reserveUsdt);
  let lo = 0n; // invalid (zero)
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    if (valid(mid)) hi = mid; else lo = mid;
  }
  return hi;
}

/** Pool share percentage after a deposit, in basis points, rounded down. */
export function shareAfterBps(held: bigint, minted: bigint, lpSupply: bigint): number {
  const total = lpSupply + minted;
  if (total <= 0n) return 0;
  return Number(((held + minted) * BPS_DENOMINATOR) / total);
}

export type AddFailure =
  | 'emptyPool' | 'WrongDesiredAmount' | 'OptimalAmountLessThanDesired'
  | 'AssetOneDepositDidNotMeetMinimum' | 'AssetTwoDepositDidNotMeetMinimum' | 'InsufficientLiquidityMinted' | 'Overflow';

export type AddSimulation = { ok: true; pdex: bigint; usdt: bigint; shares: bigint } | { ok: false; error: AddFailure };

/** What add_liquidity would do with this plan's arguments at pool state `p` (pallet 27.0.0, existing pool). */
export function simulateAdd(plan: Pick<AddPlan, 'pdexDesired' | 'usdtDesired' | 'pdexMin' | 'usdtMin'>, p: PoolState): AddSimulation {
  if (poolIsEmpty(p)) return { ok: false, error: 'emptyPool' };
  if (plan.pdexDesired <= 0n || plan.usdtDesired <= 0n) return { ok: false, error: 'WrongDesiredAmount' };
  const usdtOptimal = mulDivChecked(plan.pdexDesired, p.reserveUsdt, p.reservePdex);
  if (usdtOptimal === null) return { ok: false, error: 'Overflow' };
  if (usdtOptimal <= plan.usdtDesired) {
    if (usdtOptimal < plan.usdtMin) return { ok: false, error: 'AssetTwoDepositDidNotMeetMinimum' };
  } else {
    // Fits u128: usdtDesired * reservePdex < pdexDesired * reserveUsdt, which fitted above.
    const pdexOptimal = quoteOtherSide(plan.usdtDesired, p.reserveUsdt, p.reservePdex);
    // Kept as the pallet keeps it; unreachable when usdtOptimal > usdtDesired (DECISIONS 252).
    /* v8 ignore if -- @preserve */
    if (pdexOptimal > plan.pdexDesired) return { ok: false, error: 'OptimalAmountLessThanDesired' };
    if (pdexOptimal < plan.pdexMin) return { ok: false, error: 'AssetOneDepositDidNotMeetMinimum' };
  }
  const r = addLiquidityAmounts(plan.pdexDesired, plan.usdtDesired, p.reservePdex, p.reserveUsdt, p.lpSupply);
  if (!r.ok) return { ok: false, error: r.error === 'Overflow' ? 'Overflow' : 'InsufficientLiquidityMinted' };
  return { ok: true, pdex: r.amount1, usdt: r.amount2, shares: r.lpMinted };
}

/** Pool shares for a percentage of the holding; 100% is the whole holding, exactly. */
export function sharesForPercent(held: bigint, percent: number): bigint {
  if (!Number.isInteger(percent) || percent <= 0 || percent > 100) throw new RangeError('percent must be an integer in (0, 100]');
  if (held < 0n) throw new RangeError('held must not be negative');
  return percent === 100 ? held : (held * BigInt(percent)) / 100n;
}

/** Expected amounts out for burning `shares`: floor(shares * R_i / S) (0% withdrawal fee on Polkadex). */
export function expectedOut(shares: bigint, p: PoolState): { pdex: bigint; usdt: bigint } {
  if (p.lpSupply <= 0n || shares < 0n || shares > p.lpSupply) throw new RangeError('invalid shares or supply');
  return { pdex: (shares * p.reservePdex) / p.lpSupply, usdt: (shares * p.reserveUsdt) / p.lpSupply };
}

/** A withdrawal of `shares`, minimums from price protection. */
export function planRemove(p: PoolState, shares: bigint, protectionBps: number, withdrawTo: string, pair: [AssetKindJson, AssetKindJson]): RemovePlan {
  const out = expectedOut(shares, p);
  return {
    kind: 'remove', pair, shares,
    pdexMin: minReceived(out.pdex, protectionBps), usdtMin: minReceived(out.usdt, protectionBps),
    expectedPdex: out.pdex, expectedUsdt: out.usdt, withdrawTo,
  };
}

/** The smallest burn that returns at least one base unit of both tokens: max(ceil(S / R_i)). */
export function smallestRemove(p: PoolState): bigint | null {
  if (poolIsEmpty(p)) return null;
  const c = (r: bigint): bigint => (p.lpSupply + r - 1n) / r;
  const a = c(p.reservePdex);
  const b = c(p.reserveUsdt);
  return a > b ? a : b;
}

/** The most that can be withdrawn so the pool keeps each token's minimum (ReserveLeftLessThanMinimal). */
export function maxRemove(p: PoolState, minBalances: { PDEX: bigint; USDT: bigint }): bigint {
  if (poolIsEmpty(p)) return 0n;
  return maxBurnForReserveLeft(p.reservePdex, p.reserveUsdt, p.lpSupply, minBalances.PDEX, minBalances.USDT);
}

export type RemoveFailure =
  | 'emptyPool' | 'ZeroLiquidity' | 'BalanceLow' | 'Overflow'
  | 'AssetOneWithdrawalDidNotMeetMinimum' | 'AssetTwoWithdrawalDidNotMeetMinimum' | 'ReserveLeftLessThanMinimal';

export type RemoveSimulation = { ok: true; pdex: bigint; usdt: bigint } | { ok: false; error: RemoveFailure };

/**
 * The pallet computes each side of a withdrawal as mul_div(lp_token_burn, reserve, total_supply)
 * in u128, so a product above 2^128 - 1 is its Overflow (as for deposits, DECISIONS 232).
 * Not reachable with real balances; mirrored so the replay and the pre-flight agree with the chain.
 */
export function removeOverflows(shares: bigint, p: PoolState): boolean {
  return mulDivChecked(shares, p.reservePdex, p.lpSupply) === null || mulDivChecked(shares, p.reserveUsdt, p.lpSupply) === null;
}

/** What remove_liquidity would do with this plan's arguments at pool state `p` (pallet 27.0.0). */
export function simulateRemove(
  plan: Pick<RemovePlan, 'shares' | 'pdexMin' | 'usdtMin'>, p: PoolState, minBalances: { PDEX: bigint; USDT: bigint },
): RemoveSimulation {
  if (poolIsEmpty(p)) return { ok: false, error: 'emptyPool' };
  if (plan.shares <= 0n) return { ok: false, error: 'ZeroLiquidity' };
  if (plan.shares > p.lpSupply) return { ok: false, error: 'BalanceLow' };
  if (removeOverflows(plan.shares, p)) return { ok: false, error: 'Overflow' };
  const out = expectedOut(plan.shares, p);
  if (out.pdex === 0n || out.pdex < plan.pdexMin) return { ok: false, error: 'AssetOneWithdrawalDidNotMeetMinimum' };
  if (out.usdt === 0n || out.usdt < plan.usdtMin) return { ok: false, error: 'AssetTwoWithdrawalDidNotMeetMinimum' };
  if (p.reservePdex - out.pdex < minBalances.PDEX || p.reserveUsdt - out.usdt < minBalances.USDT) return { ok: false, error: 'ReserveLeftLessThanMinimal' };
  return { ok: true, pdex: out.pdex, usdt: out.usdt };
}

/** True when `fresh` is lower than `reviewed` by more than `bps` basis points. */
function worseBy(reviewed: bigint, fresh: bigint, bps: number): boolean {
  return fresh * BPS_DENOMINATOR < reviewed * (BPS_DENOMINATOR - BigInt(bps));
}

/** True when `fresh` differs from `reviewed` by more than `bps` basis points, either way. */
function movedBy(reviewed: bigint, fresh: bigint, bps: number): boolean {
  const d = fresh > reviewed ? fresh - reviewed : reviewed - fresh;
  return d * BPS_DENOMINATOR > reviewed * BigInt(bps);
}

export type PoolPresign = { action: 'send' } | { action: 'reReview'; reason: 'wouldFail' | 'changed' };

/**
 * Before the wallet opens: replay the REVIEWED call at the current state. It
 * is sent unchanged only if the pallet would accept it and what the user
 * reviewed has not moved by more than `bps` (the swap's reconfirm line):
 * for a deposit, what is taken from each side and the shares received (either
 * way, since less taken is also a different deal); for a withdrawal, each
 * amount received (a better figure needs no second look).
 */
export function poolPresign(
  plan: LiquidityPlan, p: PoolState, minBalances: { PDEX: bigint; USDT: bigint }, bps: number,
): PoolPresign {
  if (plan.kind === 'add') {
    const s = simulateAdd(plan, p);
    if (!s.ok) return { action: 'reReview', reason: 'wouldFail' };
    if (movedBy(plan.expectedPdex, s.pdex, bps) || movedBy(plan.expectedUsdt, s.usdt, bps) || movedBy(plan.expectedShares, s.shares, bps)) {
      return { action: 'reReview', reason: 'changed' };
    }
    return { action: 'send' };
  }
  const s = simulateRemove(plan, p, minBalances);
  if (!s.ok) return { action: 'reReview', reason: 'wouldFail' };
  if (worseBy(plan.expectedPdex, s.pdex, bps) || worseBy(plan.expectedUsdt, s.usdt, bps)) return { action: 'reReview', reason: 'changed' };
  return { action: 'send' };
}

export { MINT_MIN_LIQUIDITY };

export interface PoolEventInput {
  kind: 'added' | 'removed';
  amount1: bigint;
  amount2: bigint;
  shares: bigint;
  pool: [AssetKindJson | null, AssetKindJson | null];
  lpToken: string | null;
}

const sameKind = (a: AssetKindJson, b: AssetKindJson): boolean =>
  a === 'Native' || b === 'Native' ? a === b : BigInt(a.WithId) === BigInt(b.WithId);

/**
 * The result shown is the event's amounts (FR-P2, J4 step 5). The event must
 * be the one asked for, name this pool (both tokens, in the pool id's one
 * order: Native first, so the amounts keep the call's order) and this pool's
 * share token; anything else is 'unreadable' and the screen says the
 * change went through without inventing numbers.
 */
export function poolResult(
  requested: { kind: 'add' | 'remove'; pair: [AssetKindJson, AssetKindJson]; lpTokenId: string | null },
  e: PoolEventInput | null,
): { kind: 'amounts'; pdex: bigint; usdt: bigint; shares: bigint } | { kind: 'unreadable' } {
  if (!e || e.kind !== (requested.kind === 'add' ? 'added' : 'removed')) return { kind: 'unreadable' };
  const [x, y] = e.pool;
  const [p, u] = requested.pair;
  if (x === null || y === null) return { kind: 'unreadable' };
  const samePool = sameKind(x, p) && sameKind(y, u);
  if (!samePool || requested.lpTokenId === null || e.lpToken !== requested.lpTokenId) return { kind: 'unreadable' };
  return { kind: 'amounts', pdex: e.amount1, usdt: e.amount2, shares: e.shares };
}
