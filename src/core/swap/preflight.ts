// Swap pre-flight (PRD FR-S5, FR-S8, LLD 3.6, 6.4). Import-free.
//
// Runs before the review opens and again before the wallet opens. Returns
// the first thing that stops this swap, naming the constraint that actually
// bound and the number that would work (UX rule 5.11). An 'idle' result is
// not an error: it is the next step (enter an amount, connect a wallet, wait
// for a price). A 'block' result is a rule that refuses this swap.
//
// Order (LLD 3.6, with the checks that do not depend on the amount first so a
// user is never sent through the whole form to meet them at the end):
//   settings valid, approvals allowed on this address, swap capability, connection, status file, pool present,
//   price protection valid, amount parses, overflow bound / pool depth,
//   wallet connected and recipient valid, fresh quote, quote integrity
//   (a lying connection is named before anything that depends on its
//   figures), the pool's own minimum against an exact-in output,
//   balances read, fee estimated, input balance (with the fee when
//   paid in the same token), fee payable, the receiving wallet's minimum,
//   single-source cap. While a limited test runs (DECISIONS 309), a wallet
//   that is not listed stops before the amount, and its swap limit comes
//   before the balances.
//
// One rule, one place (UX rule 5.11, third rule): the Max button and the
// balance check use the same buffered fee, so Max always passes.

import { feeWithBuffer, maxSpend, spendableAsset, spendableNative, type AssetBalance, type NativeBalance } from '../amounts/balances.ts';
import type { ParseResult } from '../amounts/parse.ts';
import { maxBig, minBig } from '../amounts/rounding.ts';
import { exactOutOverflowLimit, largestInputForOut, poolOutLimit, smallestInputForMinReceived, swapOverflowLimit } from '../amm/limits.ts';
import { maxSold, minReceived } from '../amm/protection.ts';
import { planFeePayer, type FeePayer } from '../fees/feeAssetPlanner.ts';
import { usdtSideOf, type IntegrityVerdict } from '../quotes/integrity.ts';
import { countryKey, type CountryStop } from '../status/statusFile.ts';
import { trialRefusal, type Trial } from '../trial.ts';

export type SwapAsset = 'PDEX' | 'USDT';
export type SwapKind = 'exactIn' | 'exactOut';
export type Connection = 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'wrong-network';

export type IssueVar =
  | { amount: bigint; asset: SwapAsset; round: 'down' | 'up' }
  | { text: string };

export type PreflightCode =
  | 'signing' | 'config' | 'approvalsOff' | 'capability' | 'connecting' | 'offline' | 'wrongNetwork' | 'status'
  | 'poolUnknown' | 'noPool' | 'protection'
  | 'empty' | 'grammar' | 'tooManyDecimals' | 'zero' | 'overflow' | 'amountOutTooHigh'
  | 'connect' | 'badRecipient' | 'quoting' | 'noQuote' | 'updating' | 'balances'
  | 'feeEstimating' | 'feeFailed' | 'frozen' | 'keepMin' | 'notEnough' | 'feeShort'
  | 'tooSmall' | 'belowMinimum' | 'belowAssetMinimum' | 'mismatch' | 'deviationRefuse' | 'referenceStale' | 'singleSourceCap'
  | 'trialWallet' | 'trialCap';

export interface PreflightIssue {
  code: PreflightCode;
  severity: 'idle' | 'block';
  copyKey: string;
  secondKey?: string;
  vars: Record<string, IssueVar>;
}

export interface PreflightContext {
  configOk: boolean;
  /** The mainnet preview: configOk is false on purpose, so the reason says not open yet. */
  lookOnly?: boolean;
  /** False on a shared path gateway (LLD T16): prices yes, wallet never. */
  approvalsAllowed: boolean;
  signingIssue: string | null;
  swapCapability: boolean;
  connection: Connection;
  statusAllows: boolean;
  /** Set when the visitor's country is why (DECISIONS 315). */
  countryStop?: CountryStop | null;
  pool: 'unknown' | 'none' | 'empty' | 'ok';
  /** Live reserves in swap order (in, out); null until read. */
  reserves: { in: bigint; out: bigint } | null;
  kind: SwapKind;
  from: SwapAsset;
  to: SwapAsset;
  /** Decimals of the token in the field the user typed (from for exact-in, to for exact-out). */
  typedDecimals: number;
  amount: ParseResult;
  protection: { bps: number; valid: boolean };
  /** The quote for exactly this request, or null while none. */
  quote: { amountIn: bigint; amountOut: bigint } | null;
  quoteFresh: boolean;
  account: string | null;
  recipientValid: boolean;
  balances: { native: NativeBalance; usdt: AssetBalance } | null;
  minBalances: { PDEX: bigint; USDT: bigint };
  keepAlive: boolean;
  fee: bigint | null | 'failed';
  feeBufferBps: number;
  feeInUsdt: { allowed: boolean; usdtForFee: bigint | null };
  integrity: IntegrityVerdict | null;
  singleSourceCapUsdt: bigint | null;
  /** The limited mainnet test (DECISIONS 309); null when none runs. */
  trial: Trial | null;
  /**
   * Right before the wallet: the limits the reviewed call carries (audit MON-16).
   * The balance must cover the most it can take (amountIn, or amountInMax for
   * exact-out) and the receiving minimum must hold for the least it accepts,
   * whatever the fresh quote says. Absent while the form is being filled.
   */
  signed?: { spend: bigint; leastOut: bigint } | null;
}

const idle = (code: PreflightCode, copyKey: string, vars: Record<string, IssueVar> = {}): PreflightIssue => ({ code, severity: 'idle', copyKey, vars });
const block = (code: PreflightCode, copyKey: string, secondKey: string | null, vars: Record<string, IssueVar> = {}): PreflightIssue => ({
  code, severity: 'block', copyKey, ...(secondKey ? { secondKey } : {}), vars,
});
const amt = (amount: bigint, asset: SwapAsset, round: 'down' | 'up'): IssueVar => ({ amount, asset, round });

/** The least input whose least out reaches `min`, if the pool can pay that out and keep its own minimum (`poolOut`, DECISIONS 256). */
function inputForMinimum(min: bigint, bps: number, reserves: { in: bigint; out: bigint }, poolOut: bigint): bigint | null {
  const x = smallestInputForMinReceived(min, bps, reserves.in, reserves.out);
  return x !== null && x <= largestInputForOut(poolOut, reserves.in, reserves.out) ? x : null;
}

/** The figures the Max button needs (a subset of PreflightContext). */
export interface MaxInputContext {
  from: SwapAsset;
  balances: PreflightContext['balances'];
  minBalances: PreflightContext['minBalances'];
  keepAlive: boolean;
  fee: PreflightContext['fee'];
  feeBufferBps: number;
  reserves: PreflightContext['reserves'];
}

/**
 * Whether the PDEX minimum must stay: keep-alive on, or a wallet with consumers
 * (pool shares, reserves), which the network cannot remove, so a sale below the
 * minimum fails on chain and costs the fee (audit MON-15). Consumers not read: the
 * user's choice stands.
 */
export function keepsMinimum(keepAlive: boolean, native: NativeBalance): boolean {
  return keepAlive || (native.consumers ?? 0) > 0;
}

/** The most the user can put in for an exact-in swap; null while a needed figure is unknown. */
export function maxInput(c: MaxInputContext, feePayer: FeePayer | null): bigint | null {
  if (!c.balances || c.fee === null || c.fee === 'failed') return null;
  const feeBuf = feeWithBuffer(c.fee, c.feeBufferBps);
  let max: bigint;
  if (c.from === 'PDEX') {
    max = maxSpend(spendableNative(c.balances.native, c.minBalances.PDEX, keepsMinimum(c.keepAlive, c.balances.native)), feeBuf, 0n);
  } else {
    const feeInUsdt = feePayer && feePayer.asset === 'USDT' ? feePayer.estUsdt : 0n;
    max = maxSpend(spendableAsset(c.balances.usdt, c.minBalances.USDT, c.keepAlive), feeInUsdt, 0n);
  }
  // Within the overflow bound, and the output leaves the pool its out token minimum (DECISIONS 256).
  if (c.reserves) {
    const to: SwapAsset = c.from === 'PDEX' ? 'USDT' : 'PDEX';
    max = minBig(max, largestInputForOut(poolOutLimit(c.reserves.out, c.minBalances[to]), c.reserves.in, c.reserves.out));
  }
  return max;
}

/** What leaves the input token for this plan: the exact amount in, or the most that can be paid for exact-out. */
export function spendOf(kind: SwapKind, quote: { amountIn: bigint }, protectionBps: number): bigint {
  return kind === 'exactIn' ? quote.amountIn : maxSold(quote.amountIn, protectionBps);
}

/** The least that arrives: minimum received for exact-in, the exact amount for exact-out. */
export function leastOutOf(kind: SwapKind, quote: { amountOut: bigint }, protectionBps: number): bigint {
  return kind === 'exactIn' ? minReceived(quote.amountOut, protectionBps) : quote.amountOut;
}

export interface PreflightResult { issues: PreflightIssue[]; feePayer: FeePayer | null; max: bigint | null }

export function preflightSwap(c: PreflightContext): PreflightResult {
  const result = (issue: PreflightIssue | null, feePayer: FeePayer | null = null): PreflightResult => ({
    issues: issue ? [issue] : [], feePayer, max: maxInput(c, feePayer),
  });

  // 1. Settings, runtime, connection, status: nothing the amount can fix.
  if (!c.configOk) return result(block('config', c.lookOnly ? 'shell.previewClosed' : 'shell.configBlocked', null));
  if (!c.approvalsAllowed) return result(block('approvalsOff', 'shell.pathGateway', null));
  if (c.connection === 'connecting') return result(idle('connecting', 'conn.connecting'));
  if (c.connection === 'offline' || c.connection === 'reconnecting') return result(idle('offline', 'conn.offline'));
  if (c.connection === 'wrong-network') return result(idle('wrongNetwork', 'conn.wrongNetwork'));
  if (c.signingIssue) return result(block('signing', c.signingIssue, null));
  if (!c.swapCapability) return result(block('capability', 'swap.unavailable.main', 'swap.unavailable.second'));
  if (!c.statusAllows) return result(block('status', countryKey(c.countryStop, 'status.country.swap') ?? 'status.paused.main', c.countryStop ? 'status.country.second' : 'status.paused.second'));
  if (c.pool === 'unknown') return result(idle('poolUnknown', 'swap.quoting'));
  if (c.pool !== 'ok') return result(block('noPool', 'err.noPool.main', 'err.noPool.second'));
  if (!c.protection.valid) return result(block('protection', 'protection.invalid', null));
  // A wallet outside a limited test hears it before it types an amount.
  if (c.account && trialRefusal(c.trial, c.account, null)) return result(block('trialWallet', 'trial.wallet', null));

  // 2. The amount itself.
  const typedAsset = c.kind === 'exactIn' ? c.from : c.to;
  if (!c.amount.ok) {
    switch (c.amount.reason) {
      case 'empty': return result(idle('empty', 'swap.enterAmount'));
      case 'grammar': case 'negative': return result(block('grammar', 'amount.grammar', null));
      case 'tooManyDecimals': return result(block('tooManyDecimals', 'amount.tooManyDecimals', null, { asset: { text: typedAsset }, n: { text: String(c.typedDecimals) } }));
      case 'zero': return result(block('zero', 'err.zeroAmount.main', null));
      case 'tooLarge': break; // falls through to the overflow bound below, which names the limit
    }
  }
  if (!c.reserves) return result(idle('quoting', 'swap.quoting'));
  const typed = c.amount.ok ? c.amount.value : null;
  // The most the pool pays out: it keeps the out token minimum (DECISIONS 256).
  const poolOut = poolOutLimit(c.reserves.out, c.minBalances[c.to]);
  if (c.kind === 'exactIn') {
    const limit = swapOverflowLimit(c.reserves.in, c.reserves.out);
    if (typed === null || typed > limit) return result(block('overflow', 'err.overflow.main', 'swap.maxAtOnce', { limit: amt(limit, c.from, 'down') }));
  } else {
    const limit = minBig(exactOutOverflowLimit(c.reserves.in, c.reserves.out), poolOut);
    if (typed === null || typed > poolOut) return result(block('amountOutTooHigh', 'err.amountOutTooHigh.main', 'err.amountOutTooHigh.second', { asset: { text: c.to }, max: amt(limit, c.to, 'down') }));
    if (typed > limit) return result(block('overflow', 'err.overflow.main', 'swap.maxAtOnce', { limit: amt(limit, c.to, 'down') }));
  }

  // 3. Who and at what price.
  if (!c.account) return result(idle('connect', 'wallet.connectFirst'));
  if (!c.recipientValid) return result(block('badRecipient', 'preflight.badRecipient', null));
  if (!c.quote) return result(idle('quoting', 'swap.quoting'));
  if (!c.quoteFresh) return result(idle('updating', 'value.updating'));
  // Quote integrity (LLD 3.5a) right after the price: a lying connection must
  // be named as such, not hidden behind "estimating the fee" or a balance line.
  if (!c.integrity) return result(idle('updating', 'value.updating'));
  if (c.integrity.block === 'mismatch') return result(block('mismatch', 'quote.mismatch.main', 'quote.mismatch.second'));
  if (c.integrity.block === 'deviationRefuse') return result(block('deviationRefuse', 'quote.deviationRefuse.main', 'quote.deviationRefuse.second'));
  if (c.integrity.block === 'referenceStale') return result(block('referenceStale', 'quote.referenceStale.main', 'quote.referenceStale.second'));
  // An exact-in output past the pool's own minimum fails on chain (token.NotExpendable, DECISIONS 256).
  if (c.kind === 'exactIn' && c.quote.amountOut > poolOut) {
    return result(block('amountOutTooHigh', 'err.amountOutTooHigh.main', 'swap.maxAtOnce', { asset: { text: c.to }, limit: amt(largestInputForOut(poolOut, c.reserves.in, c.reserves.out), c.from, 'down') }));
  }
  // Too little goes in for the smallest unit to come out: the chain refuses it and keeps the fee (#546).
  if (c.kind === 'exactIn' && c.quote.amountOut <= 0n) {
    const least = inputForMinimum(1n, c.protection.bps, c.reserves, poolOut);
    if (least === null) return result(block('amountOutTooHigh', 'err.amountOutTooHigh.main', 'err.amountOutTooHigh.second', { asset: { text: c.to }, max: amt(poolOut, c.to, 'down') }));
    return result(block('tooSmall', 'swap.tooSmall', null, { amount: amt(least, c.from, 'up') }));
  }
  const spend = maxBig(spendOf(c.kind, c.quote, c.protection.bps), c.signed?.spend ?? 0n);
  // The limited test's limit, before the balances: "use at most 15" must not lead to an amount the limit refuses.
  // Buying counts the most USDT the call can take. A sale counts the USDT quoted: the chain has no maximum for it.
  if (c.trial && trialRefusal(c.trial, c.account, c.from === 'USDT' ? spend : c.quote.amountOut)) {
    return result(block('trialCap', 'trial.cap', null, { cap: amt(c.trial.maxSwapUsdt, 'USDT', 'down') }));
  }
  if (!c.balances) return result(idle('balances', 'swap.readingBalances'));
  if (c.fee === null) return result(idle('feeEstimating', 'swap.estimatingFee'));
  if (c.fee === 'failed') return result(block('feeFailed', 'preflight.feeFailed', null));

  // 4. Balances: the input token (fee included when it is PDEX), then the fee.
  const { native, usdt } = c.balances;
  const ed = c.minBalances.PDEX;
  const feeBuf = feeWithBuffer(c.fee, c.feeBufferBps);
  const feeSpendable = spendableNative(native, ed, true); // fees always leave the 1 PDEX minimum
  // Unclamped: negative when the wallet is below its minimum, so "add at least"
  // names everything missing (UX rule 5.11), not just the fee.
  const feeRoom = native.free - maxBig(native.frozen - native.reserved, ed);
  let feePayer: FeePayer;
  if (c.from === 'PDEX') {
    const keep = keepsMinimum(c.keepAlive, native);
    const spendable = spendableNative(native, ed, keep);
    if (spend + feeBuf > spendable) {
      const max = maxSpend(spendable, feeBuf, 0n);
      const fitsWithoutMinimum = spend + feeBuf <= spendableNative(native, ed, false);
      if (keep && fitsWithoutMinimum) {
        // Keep-minimum was turned off but the wallet holds consumers (pool shares, tokens, staking): it cannot be emptied.
        if (!c.keepAlive) return result(block('keepMin', 'err.cannotEmpty.main', 'err.cannotEmpty.second', { max: amt(max, 'PDEX', 'down') }));
        return result(block('keepMin', 'err.keepMin.main', 'err.keepMin.second', { max: amt(max, 'PDEX', 'down'), asset: { text: 'PDEX' }, min: amt(ed, 'PDEX', 'up') }));
      }
      // A freeze already covered by the wallet minimum does not reduce the maximum sale.
      const lockLimitsSpend = native.frozen - native.reserved > (keep ? ed : 0n);
      const second = lockLimitsSpend ? 'err.notEnough.second' : keep ? 'err.notEnough.feeAndMinimum' : 'preflight.useAtMost';
      return result(block('notEnough', 'err.notEnough.main', second, { asset: { text: 'PDEX' }, max: amt(max, 'PDEX', 'down'), min: amt(ed, 'PDEX', 'up') }));
    }
    if (feeBuf > feeSpendable) {
      // Selling below the minimum: the fee itself must still leave 1 PDEX when it is taken.
      return result(block('feeShort', 'preflight.feeShort', null, { need: amt(feeBuf - feeRoom, 'PDEX', 'up'), fee: amt(feeBuf, 'PDEX', 'up') }));
    }
    feePayer = { asset: 'PDEX' };
  } else {
    if (usdt.status === 'Frozen' || usdt.status === 'Blocked') return result(block('frozen', 'err.frozen.main', null));
    const spendable = spendableAsset(usdt, c.minBalances.USDT, c.keepAlive);
    feePayer = planFeePayer({
      feePdex: feeBuf, spendablePdex: feeRoom, usdtSpendable: spendable, usdtLeavingInTx: spend,
      feeInUsdtAllowed: c.feeInUsdt.allowed, usdtForFee: c.feeInUsdt.usdtForFee,
    });
    const feeInUsdt = feePayer.asset === 'USDT' ? feePayer.estUsdt : 0n;
    if (spend + feeInUsdt > spendable) {
      return result(block('notEnough', 'err.notEnough.main', 'preflight.useAtMost', { asset: { text: 'USDT' }, max: amt(maxSpend(spendable, feeInUsdt, 0n), 'USDT', 'down') }), feePayer);
    }
    if (feePayer.asset === 'none') {
      return result(block('feeShort', 'preflight.feeShort', null, { need: amt(feePayer.needPdex, 'PDEX', 'up'), fee: amt(feeBuf, 'PDEX', 'up') }), feePayer);
    }
  }

  // 5. The receiving wallet's minimum (BelowMinimum before the wallet opens).
  const fresh = leastOutOf(c.kind, c.quote, c.protection.bps);
  const leastOut = c.signed ? minBig(fresh, c.signed.leastOut) : fresh;
  if (c.to === 'PDEX' && native.free === 0n && leastOut < ed) {
    if (c.kind === 'exactIn') {
      const x = inputForMinimum(ed, c.protection.bps, c.reserves, poolOut);
      if (x === null) return result(block('amountOutTooHigh', 'err.amountOutTooHigh.main', 'err.amountOutTooHigh.second', { asset: { text: 'PDEX' }, max: amt(poolOut, 'PDEX', 'down') }), feePayer);
      return result(block('belowMinimum', 'swap.spendAtLeast', null, { amount: amt(x, c.from, 'up'), asset: { text: c.from } }), feePayer);
    }
    return result(block('belowMinimum', 'err.belowMinimum.main', 'err.belowMinimum.second'), feePayer);
  }
  const usdtMin = c.minBalances.USDT;
  if (c.to === 'USDT' && usdt.status === 'none' && usdtMin > 1n && leastOut < usdtMin) {
    if (c.kind === 'exactIn') {
      const x = inputForMinimum(usdtMin, c.protection.bps, c.reserves, poolOut);
      if (x === null) return result(block('amountOutTooHigh', 'err.amountOutTooHigh.main', 'err.amountOutTooHigh.second', { asset: { text: 'USDT' }, max: amt(poolOut, 'USDT', 'down') }), feePayer);
      return result(block('belowAssetMinimum', 'preflight.spendAtLeastForUsdt', null, { amount: amt(x, c.from, 'up'), asset: { text: c.from }, min: amt(usdtMin, 'USDT', 'up') }), feePayer);
    }
    return result(block('belowAssetMinimum', 'preflight.receiveAtLeastUsdt', null, { min: amt(usdtMin, 'USDT', 'up') }), feePayer);
  }

  // 6. The single-source cap (LLD 3.5a).
  if (c.integrity.singleSource && c.singleSourceCapUsdt !== null) {
    const size = usdtSideOf(c.from === 'PDEX', c.quote.amountIn, c.quote.amountOut);
    if (size > c.singleSourceCapUsdt) {
      return result(block('singleSourceCap', 'quote.singleSource.main', 'quote.singleSource.second', { cap: amt(c.singleSourceCapUsdt, 'USDT', 'down') }), feePayer);
    }
  }
  return result(null, feePayer);
}
