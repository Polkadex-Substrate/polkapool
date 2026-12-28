// Pool pre-flight (PRD J4, J5; LLD 3.7, 6.4). Import-free apart from core.
//
// Runs before the review opens and again before the wallet opens. Like the
// swap's, it returns the first thing that stops the operation and names the
// number that would work (UX rule 5.11); 'idle' is the next step, 'block' is
// a rule that refuses it.
//
// Deposit order: settings, approvals on this address, connection, pool
// capability, status file, pool present and not empty, price protection, a
// listed wallet while a limited test runs (DECISIONS 309), the amount, the pool
// read, the deposit size (more than 100 pool shares), wallet and recipient, fresh read, price integrity, balances, fee, the network fee,
// the consumer limit (first deposit only), PDEX (the wallet keeps 1 PDEX: the
// pallet moves both tokens with Preservation::Preserve), USDT (keeps its minimum).
//
// Withdrawal order: the same environment checks WITHOUT the status file (a
// paused service never stops anyone leaving the pool, PRD Appendix A), then
// wallet, the position, the amount, the pool's own minimum (ReserveLeftLessThanMinimal:
// each reserve must keep its token's minimum balance, pallet 27.0.0), both
// amounts above zero, fresh read, integrity, balances, fee, the USDT minimum
// for a wallet that holds no USDT yet.

import { feeWithBuffer, maxSpend, spendableAsset, spendableNative, type AssetBalance, type NativeBalance } from '../amounts/balances.ts';
import { formatAmount } from '../amounts/format.ts';
import type { ParseResult } from '../amounts/parse.ts';
import { maxBig, minBig } from '../amounts/rounding.ts';
import type { AssetKindJson } from '../encoding/assetKind.ts';
import type { IntegrityVerdict } from '../quotes/integrity.ts';
import type { Connection, IssueVar } from '../swap/preflight.ts';
import { countryKey, type CountryStop } from '../status/statusFile.ts';
import { trialRefusal, type Trial } from '../trial.ts';
import {
  maxRemove, planAdd, planRemove, removeOverflows, sharesForPercent, smallestAdd, smallestRemove,
  type AddPlan, type PoolSide, type PoolState, type RemovePlan,
} from './plan.ts';

export type PoolCode =
  | 'signing' | 'config' | 'approvalsOff' | 'connecting' | 'offline' | 'wrongNetwork' | 'capability' | 'status'
  | 'poolUnknown' | 'noPool' | 'emptyPool' | 'protection'
  | 'empty' | 'grammar' | 'tooManyDecimals' | 'zero' | 'tooLarge' | 'reading' | 'tooSmall'
  | 'connect' | 'badRecipient' | 'updating' | 'mismatch' | 'deviationRefuse' | 'referenceStale'
  | 'balances' | 'feeEstimating' | 'feeFailed' | 'feeShort' | 'frozen' | 'notEnough'
  | 'consumerLimit' | 'noShares' | 'moreThanHeld' | 'reserveLeft' | 'removeTooSmall' | 'belowAssetMinimum'
  | 'trialWallet';

export interface PoolIssue {
  code: PoolCode;
  severity: 'idle' | 'block';
  copyKey: string;
  secondKey?: string;
  vars: Record<string, IssueVar>;
}

const idle = (code: PoolCode, copyKey: string, vars: Record<string, IssueVar> = {}): PoolIssue => ({ code, severity: 'idle', copyKey, vars });
const block = (code: PoolCode, copyKey: string, secondKey: string | null, vars: Record<string, IssueVar> = {}): PoolIssue => ({
  code, severity: 'block', copyKey, ...(secondKey ? { secondKey } : {}), vars,
});
const amt = (amount: bigint, asset: PoolSide, round: 'down' | 'up'): IssueVar => ({ amount, asset, round });
/** Pool shares have no decimals; shown grouped. */
export const sharesText = (v: bigint): IssueVar => ({ text: formatAmount(v, 0, { maxFrac: 0, round: 'down' }) });

export interface PoolContext {
  configOk: boolean;
  /** The mainnet preview: configOk is false on purpose, so the reason says not open yet. */
  lookOnly?: boolean;
  approvalsAllowed: boolean;
  signingIssue: string | null;
  poolCapability: boolean;
  connection: Connection;
  pool: 'unknown' | 'none' | 'empty' | 'ok';
  /** Reserves and supply read together at one block; null until read. */
  state: PoolState | null;
  /** The state was read at the current head. */
  fresh: boolean;
  protection: { bps: number; valid: boolean };
  account: string | null;
  recipientValid: boolean;
  integrity: IntegrityVerdict | null;
  balances: { native: NativeBalance; usdt: AssetBalance } | null;
  minBalances: { PDEX: bigint; USDT: bigint };
  fee: bigint | null | 'failed';
  feeBufferBps: number;
  pair: [AssetKindJson, AssetKindJson];
  /** The runtime's per-account consumer limit (frame_system MaxConsumers). */
  maxConsumers: number;
  /** The limited mainnet test (DECISIONS 309); null when none runs. Deposits only: withdrawing never asks. */
  trial: Trial | null;
}

export interface AddContext extends PoolContext {
  /** The account's pool shares at the same block as `state`; null until read. A first deposit creates the holding. */
  held: bigint | null;
  statusAllows: boolean;
  /** Set when the visitor's country is why (DECISIONS 315). */
  countryStop?: CountryStop | null;
  side: PoolSide;
  amount: ParseResult;
  typedDecimals: number;
}

export interface AddPreflight {
  issues: PoolIssue[];
  /** The plan for the typed amount at the read state, whenever it can be built (the other field shows it). */
  plan: AddPlan | null;
  /** The largest amount each field can take with the wallet's balances; null while unknown. */
  max: { PDEX: bigint | null; USDT: bigint | null };
}

type Env = { issue: PoolIssue | null };

function environment(c: PoolContext, statusAllows: boolean | null, stop: CountryStop | null = null): Env {
  if (!c.configOk) return { issue: block('config', c.lookOnly ? 'shell.previewClosed' : 'shell.configBlocked', null) };
  if (!c.approvalsAllowed) return { issue: block('approvalsOff', 'shell.pathGateway', null) };
  if (c.connection === 'connecting') return { issue: idle('connecting', 'conn.connecting') };
  if (c.connection === 'offline' || c.connection === 'reconnecting') return { issue: idle('offline', 'conn.offline') };
  if (c.connection === 'wrong-network') return { issue: idle('wrongNetwork', 'conn.wrongNetwork') };
  if (c.signingIssue) return { issue: block('signing', c.signingIssue, null) };
  if (!c.poolCapability) return { issue: block('capability', 'pool.unavailable.main', 'pool.unavailable.second') };
  if (statusAllows === false) return { issue: block('status', countryKey(stop, 'status.country.pool') ?? 'status.paused.pool', stop ? 'status.country.second' : 'status.paused.second') };
  if (c.pool === 'unknown') return { issue: idle('poolUnknown', 'pool.reading') };
  if (c.pool === 'none') return { issue: block('noPool', 'pool.none.main', 'pool.none.second') };
  if (c.pool === 'empty') return { issue: block('emptyPool', 'pool.empty.main', 'pool.empty.second') };
  if (!c.protection.valid) return { issue: block('protection', 'protection.invalid', null) };
  return { issue: null };
}

/** Price checks apply even before asking a wallet to share its accounts. */
function priceIssue(c: PoolContext): PoolIssue | null {
  if (!c.fresh) return idle('updating', 'value.updating');
  if (!c.integrity) return idle('updating', 'value.updating');
  if (c.integrity.block === 'mismatch') return block('mismatch', 'quote.mismatch.main', 'quote.mismatch.second');
  if (c.integrity.block === 'deviationRefuse') return block('deviationRefuse', 'pool.deviationRefuse', 'quote.deviationRefuse.second');
  if (c.integrity.block === 'referenceStale') return block('referenceStale', 'quote.referenceStale.main', 'quote.referenceStale.second');
  return null;
}

function readiness(c: PoolContext): PoolIssue | null {
  const price = priceIssue(c);
  if (price) return price;
  if (!c.balances) return idle('balances', 'swap.readingBalances');
  if (c.fee === null) return idle('feeEstimating', 'swap.estimatingFee');
  if (c.fee === 'failed') return block('feeFailed', 'preflight.feeFailed', null);
  return null;
}

/**
 * The network fee must leave 1 PDEX in the wallet. "Add at least" names
 * everything missing, so a wallet already below its minimum is told the whole
 * gap (unclamped room, as the swap does).
 */
function feeShortIssue(native: NativeBalance, fee: bigint, c: Pick<PoolContext, 'feeBufferBps' | 'minBalances'>): PoolIssue | null {
  const feeBuf = feeWithBuffer(fee, c.feeBufferBps);
  const room = native.free - maxBig(native.frozen - native.reserved, c.minBalances.PDEX);
  if (feeBuf <= room) return null;
  return block('feeShort', 'preflight.feeShort', null, { need: amt(feeBuf - room, 'PDEX', 'up'), fee: amt(feeBuf, 'PDEX', 'up') });
}

/** Room in PDEX for the deposit after the buffered fee, keeping 1 PDEX (Preserve); and the USDT room keeping its minimum. */
export function addRoom(c: Pick<PoolContext, 'balances' | 'fee' | 'feeBufferBps' | 'minBalances'>): { pdex: bigint; usdt: bigint } | null {
  if (!c.balances || c.fee === null || c.fee === 'failed') return null;
  const feeBuf = feeWithBuffer(c.fee, c.feeBufferBps);
  return {
    pdex: maxSpend(spendableNative(c.balances.native, c.minBalances.PDEX, true), feeBuf, 0n),
    usdt: spendableAsset(c.balances.usdt, c.minBalances.USDT, true),
  };
}

/**
 * The largest deposit typed on each side that both balances cover: the typed
 * side fits its own room, and its linked other side, floor(x * R_o / R_t),
 * fits the other room, i.e. x <= floor(((room_o + 1) * R_t - 1) / R_o).
 */
export function maxAdd(state: PoolState | null, room: { pdex: bigint; usdt: bigint } | null): { PDEX: bigint | null; USDT: bigint | null } {
  if (!state || !room || state.reservePdex <= 0n || state.reserveUsdt <= 0n) return { PDEX: null, USDT: null };
  const fit = (roomOther: bigint, rThis: bigint, rOther: bigint): bigint => ((roomOther + 1n) * rThis - 1n) / rOther;
  return {
    PDEX: minBig(room.pdex, fit(room.usdt, state.reservePdex, state.reserveUsdt)),
    USDT: minBig(room.usdt, fit(room.pdex, state.reserveUsdt, state.reservePdex)),
  };
}

export function preflightAdd(c: AddContext): AddPreflight {
  const max = maxAdd(c.state, addRoom(c));
  let plan: AddPlan | null = null;
  const result = (issue: PoolIssue | null): AddPreflight => ({ issues: issue ? [issue] : [], plan, max });

  const env = environment(c, c.statusAllows, c.countryStop);
  if (env.issue) return result(env.issue);
  if (c.account && trialRefusal(c.trial, c.account, null)) return result(block('trialWallet', 'trial.wallet', null));

  if (!c.amount.ok) {
    switch (c.amount.reason) {
      case 'empty': return result(idle('empty', 'pool.enterAmount'));
      case 'grammar': case 'negative': return result(block('grammar', 'amount.grammar', null));
      case 'tooManyDecimals': return result(block('tooManyDecimals', 'amount.tooManyDecimals', null, { asset: { text: c.side }, n: { text: String(c.typedDecimals) } }));
      case 'zero': return result(block('zero', 'err.zeroAmount.main', null));
      case 'tooLarge': return result(block('tooLarge', 'pool.tooLarge', null));
    }
  }
  if (!c.state) return result(idle('reading', 'pool.reading'));
  const built = planAdd(c.state, c.side, c.amount.value, c.protection.bps, c.account ?? '', c.pair);
  if (!built.ok) {
    // Past the pallet's u128 maths (audit MON-21): no deposit this size can go through.
    if (built.error === 'overflow') return result(block('tooLarge', 'pool.tooLarge', null));
    // The pool is not empty here (environment), and the amount is above zero, so only 'tooSmall' remains.
    const min = smallestAdd(c.state, c.side) as bigint;
    return result(block('tooSmall', 'pool.addTooSmall', 'pool.addAtLeast', { min: amt(min, c.side, 'up') }));
  }
  plan = built.plan;

  if (!c.account) return result(priceIssue(c) ?? idle('connect', 'pool.connectFirst'));
  if (!c.recipientValid) return result(block('badRecipient', 'preflight.badRecipient', null));
  const r = readiness(c);
  if (r) return result(r);

  const balances = c.balances as NonNullable<PoolContext['balances']>;
  // A first deposit gives the wallet a pool share holding. Share tokens are not
  // self-sufficient, so the holding is a consumer of the account, and the
  // runtime refuses it (TooManyConsumers) once the account is at its limit.
  // Withdrawals and swaps create no such holding (USDT is sufficient: checked
  // at start), so only this action is stopped here. Refused before the wallet.
  const consumers = balances.native.consumers;
  if (consumers !== undefined && consumers >= c.maxConsumers) {
    if (c.held === null) return result(idle('updating', 'value.updating'));
    if (c.held === 0n) return result(block('consumerLimit', 'pool.consumerLimit', null));
  }
  const short = feeShortIssue(balances.native, c.fee as bigint, c);
  if (short) return result(short);
  const room = addRoom(c) as { pdex: bigint; usdt: bigint };
  const sideMax = max[c.side] as bigint;
  if (plan.pdexDesired > room.pdex) {
    return result(block('notEnough', 'pool.notEnough', 'pool.addAtMost', { asset: { text: 'PDEX' }, max: amt(sideMax, c.side, 'down') }));
  }
  if (balances.usdt.status === 'Frozen' || balances.usdt.status === 'Blocked') return result(block('frozen', 'err.frozen.main', null));
  if (plan.usdtDesired > room.usdt) {
    return result(block('notEnough', 'pool.notEnough', 'pool.addAtMostPlain', {
      asset: { text: 'USDT' }, max: amt(sideMax, c.side, 'down'), tokenMin: amt(c.minBalances.USDT, 'USDT', 'up'),
    }));
  }
  return result(null);
}

export type RemoveRequest = { kind: 'percent'; percent: number } | { kind: 'exact'; amount: ParseResult };

export interface RemoveContext extends PoolContext {
  /** The account's pool shares at the same block as `state`; null until read. */
  held: bigint | null;
  request: RemoveRequest;
}

export interface RemovePreflight {
  issues: PoolIssue[];
  plan: RemovePlan | null;
  /** The shares this request asks to withdraw; null while it cannot be stated. */
  shares: bigint | null;
  /** The most that can be withdrawn now: the holding, capped by the pool's own minimum. */
  maxShares: bigint | null;
}

// A percentage depends on holdings. Exact shares can already be checked
// against the pool itself, without assuming what the wallet holds.
function beforeWithdrawalWallet(c: RemoveContext): PoolIssue {
  if (!c.state) return idle('reading', 'pool.reading');
  if (c.request.kind === 'exact') {
    const a = c.request.amount;
    if (!a.ok) {
      if (a.reason === 'empty') return idle('empty', 'pool.enterShares');
      if (a.reason === 'zero') return block('zero', 'err.zeroAmount.main', null);
      if (a.reason === 'tooLarge') return block('tooLarge', 'pool.tooLarge', null);
      return block('grammar', 'pool.sharesGrammar', null);
    }
    const min = smallestRemove(c.state) as bigint;
    if (a.value < min) return block('removeTooSmall', 'pool.removeTooSmall', null, { min: sharesText(min) });
    const cap = maxRemove(c.state, c.minBalances);
    if (a.value > cap) return block('reserveLeft', 'err.reserveLeft.main', 'pool.reserveLeft.second', { max: sharesText(cap) });
    if (removeOverflows(a.value, c.state)) return block('tooLarge', 'pool.tooLarge', null);
  }
  return priceIssue(c) ?? idle('connect', 'pool.connectFirstWithdraw');
}

export function preflightRemove(c: RemoveContext): RemovePreflight {
  let plan: RemovePlan | null = null;
  let shares: bigint | null = null;
  const maxShares = c.state && c.held !== null && c.pool === 'ok' ? minBig(c.held, maxRemove(c.state, c.minBalances)) : null;
  const result = (issue: PoolIssue | null): RemovePreflight => ({ issues: issue ? [issue] : [], plan, shares, maxShares });

  const env = environment(c, null);
  if (env.issue) return result(env.issue);
  if (!c.account) return result(beforeWithdrawalWallet(c));
  if (!c.recipientValid) return result(block('badRecipient', 'preflight.badRecipient', null));
  if (!c.state || c.held === null) return result(idle('reading', 'pool.reading'));
  const state = c.state;
  if (c.held === 0n) return result(block('noShares', 'pool.noShares', null));

  if (c.request.kind === 'percent') {
    shares = sharesForPercent(c.held, c.request.percent);
  } else {
    const a = c.request.amount;
    if (!a.ok) {
      switch (a.reason) {
        case 'empty': return result(idle('empty', 'pool.enterShares'));
        case 'grammar': case 'negative': case 'tooManyDecimals': return result(block('grammar', 'pool.sharesGrammar', null));
        case 'zero': return result(block('zero', 'err.zeroAmount.main', null));
        case 'tooLarge': return result(block('moreThanHeld', 'pool.moreThanHeld', null, { held: sharesText(c.held) }));
      }
    }
    shares = a.value;
  }
  if (shares > c.held) return result(block('moreThanHeld', 'pool.moreThanHeld', null, { held: sharesText(c.held) }));
  const min = smallestRemove(state) as bigint;
  if (shares === 0n) return result(block('removeTooSmall', 'pool.removeTooSmall', null, { min: sharesText(min) }));
  const cap = maxRemove(state, c.minBalances);
  if (shares > cap) return result(block('reserveLeft', 'err.reserveLeft.main', 'pool.reserveLeft.second', { max: sharesText(minBig(cap, c.held)) }));
  if (removeOverflows(shares, state)) return result(block('tooLarge', 'pool.tooLarge', null));
  const p = planRemove(state, shares, c.protection.bps, c.account, c.pair);
  if (p.expectedPdex === 0n || p.expectedUsdt === 0n) return result(block('removeTooSmall', 'pool.removeTooSmall', null, { min: sharesText(min) }));
  plan = p;

  const r = readiness(c);
  if (r) return result(r);
  const balances = c.balances as NonNullable<PoolContext['balances']>;
  const short = feeShortIssue(balances.native, c.fee as bigint, c);
  if (short) return result(short);
  if (balances.usdt.status === 'Frozen' || balances.usdt.status === 'Blocked') return result(block('frozen', 'err.frozen.main', null));
  if (balances.usdt.status === 'none' && p.usdtMin < c.minBalances.USDT) {
    return result(block('belowAssetMinimum', 'preflight.receiveAtLeastUsdt', null, { min: amt(c.minBalances.USDT, 'USDT', 'up') }));
  }
  return result(null);
}
