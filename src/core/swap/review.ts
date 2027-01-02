// What the review sheet and the result say (PRD J3, FR-S3, FR-S6, FR-S8,
// Appendix B; LLD 6.1, 6.3). Import-free. Numbers only; the words are in the
// copy file and the UI formats each amount in the rounding direction given
// here (what the user receives rounds down, what the user pays rounds up).

import { leftAfter, type AssetBalance, type NativeBalance } from '../amounts/balances.ts';
import { lpFee } from '../amm/formula.ts';
import { priceImpactBps } from '../amm/impact.ts';
import { maxSold, minReceived } from '../amm/protection.ts';
import type { SwapAsset, SwapKind } from './preflight.ts';

export interface Amount { amount: bigint; asset: SwapAsset; round: 'down' | 'up' }

export type ImpactLevel = 'none' | 'warn' | 'confirm';

export interface ReviewModel {
  kind: SwapKind;
  /** exact-in: you pay exactly; exact-out: you pay about (the most is maxPay). */
  pay: Amount;
  /** exact-in: you receive about (the least is minReceive); exact-out: exactly. */
  receive: Amount;
  minReceive: Amount | null; // exact-in only
  maxPay: Amount | null; // exact-out only
  protectionBps: number;
  impactBps: number;
  impactLevel: ImpactLevel;
  poolFee: Amount; // in the input token, stays in the pool
  networkFee: Amount | null; // PDEX, "about"; null while unknown
  /**
   * Balance minus what leaves (UX rule 7.7); null when it would not fit or is unknown.
   * `removed`: with keep-alive off, a PDEX remainder below the minimum goes with the
   * wallet (the network removes it); `amount` is then 0 (audit MON-15).
   */
  leftAfter: Array<{ asset: SwapAsset; amount: bigint | null; removed?: bigint }>;
  keepAlive: boolean;
}

export interface ReviewInput {
  kind: SwapKind;
  from: SwapAsset;
  to: SwapAsset;
  quote: { amountIn: bigint; amountOut: bigint; reserveIn: bigint; reserveOut: bigint };
  protectionBps: number;
  fee: bigint | null;
  balances: { native: NativeBalance; usdt: AssetBalance } | null;
  keepAlive: boolean;
  /** The PDEX existential deposit: a wallet that ends below it is removed with what is left in it. */
  minBalancePdex: bigint;
  limits: { impactWarnBps: number; impactConfirmBps: number };
}

export function impactLevelOf(bps: number, l: { impactWarnBps: number; impactConfirmBps: number }): ImpactLevel {
  if (bps >= l.impactConfirmBps) return 'confirm';
  if (bps >= l.impactWarnBps) return 'warn';
  return 'none';
}

export function buildReview(i: ReviewInput): ReviewModel {
  const q = i.quote;
  const impactBps = q.amountIn > 0n ? priceImpactBps(q.amountIn, q.amountOut, q.reserveIn, q.reserveOut) : 0;
  const exactIn = i.kind === 'exactIn';
  const minOut = exactIn ? minReceived(q.amountOut, i.protectionBps) : null;
  const maxIn = exactIn ? null : maxSold(q.amountIn, i.protectionBps);
  const left: ReviewModel['leftAfter'] = [];
  if (i.balances) {
    const feeLeaves = i.fee ?? 0n;
    if (i.from === 'PDEX') {
      const v = leftAfter(i.balances.native.free, [q.amountIn, feeLeaves]);
      if (v > 0n && v < i.minBalancePdex && !i.keepAlive && i.fee !== null) left.push({ asset: 'PDEX', amount: 0n, removed: v });
      else left.push({ asset: 'PDEX', amount: v >= 0n && i.fee !== null ? v : null });
    } else {
      const v = leftAfter(i.balances.usdt.balance, [q.amountIn]);
      left.push({ asset: 'USDT', amount: v >= 0n ? v : null });
      // The bought PDEX arrives in the same transaction. Count the least that can arrive (#550).
      const p = leftAfter(i.balances.native.free, [feeLeaves]) + (minOut ?? q.amountOut);
      left.push({ asset: 'PDEX', amount: i.fee !== null && i.balances.native.free >= feeLeaves ? p : null });
    }
  }
  return {
    kind: i.kind,
    pay: { amount: q.amountIn, asset: i.from, round: 'up' },
    receive: { amount: q.amountOut, asset: i.to, round: 'down' },
    minReceive: minOut === null ? null : { amount: minOut, asset: i.to, round: 'down' },
    maxPay: maxIn === null ? null : { amount: maxIn, asset: i.from, round: 'up' },
    protectionBps: i.protectionBps,
    impactBps,
    impactLevel: impactLevelOf(impactBps, i.limits),
    poolFee: { amount: lpFee(q.amountIn), asset: i.from, round: 'up' },
    networkFee: i.fee === null ? null : { amount: i.fee, asset: 'PDEX', round: 'up' },
    leftAfter: left,
    keepAlive: i.keepAlive,
  };
}

/**
 * May the user press the final button? A price change at the warning line
 * must be acknowledged. At the confirm line the user must also type the
 * exact amount again (PRD J3, FR-S3).
 */
export function confirmAllowed(level: ImpactLevel, acknowledged: boolean, retyped: string, typedOriginal: string): boolean {
  if (level === 'none') return true;
  if (level === 'warn') return acknowledged;
  return acknowledged && retyped.trim() !== '' && retyped.trim() === typedOriginal.trim();
}

export interface SwapResultInput {
  requested: { from: 'Native' | { WithId: string }; to: 'Native' | { WithId: string } };
  executed: { amountIn: bigint; amountOut: bigint; pathFirst: 'Native' | { WithId: string } | null; pathLast: 'Native' | { WithId: string } | null } | null;
}

const sameKind = (a: 'Native' | { WithId: string }, b: 'Native' | { WithId: string }): boolean =>
  a === 'Native' || b === 'Native' ? a === b : BigInt(a.WithId) === BigInt(b.WithId);

/**
 * The result shown is the event's amounts, never the estimate (FR-S6). The
 * event must name the requested pair at both ends (LLD 5.3); anything else is
 * 'unreadable' and the UI says the swap went through without inventing numbers.
 */
export function swapResult(i: SwapResultInput): { kind: 'amounts'; paid: bigint; received: bigint } | { kind: 'unreadable' } {
  const e = i.executed;
  if (!e || e.pathFirst === null || e.pathLast === null) return { kind: 'unreadable' };
  if (!sameKind(e.pathFirst, i.requested.from) || !sameKind(e.pathLast, i.requested.to)) return { kind: 'unreadable' };
  return { kind: 'amounts', paid: e.amountIn, received: e.amountOut };
}
