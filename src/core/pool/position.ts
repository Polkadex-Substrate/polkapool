// What the pool card and the position show (PRD FR-P1, FR-P2, J4 step 1).
// Import-free apart from core. Numbers only; the screen formats them in the
// rounding direction given here.

import { pow10, BPS_DENOMINATOR } from '../amounts/rounding.ts';
import type { PoolState } from './plan.ts';

/** Pool price both ways, in base units of the quoted token for one whole token, rounded down. */
export function poolPrices(p: PoolState, decimals: { PDEX: number; USDT: number }): { usdtPerPdex: bigint; pdexPerUsdt: bigint } | null {
  if (p.reservePdex <= 0n || p.reserveUsdt <= 0n) return null;
  return {
    usdtPerPdex: (p.reserveUsdt * pow10(decimals.PDEX)) / p.reservePdex,
    pdexPerUsdt: (p.reservePdex * pow10(decimals.USDT)) / p.reserveUsdt,
  };
}

export interface Position {
  shares: bigint;
  /** Share of the pool in basis points, rounded down; `tiny` when above zero but below 0.01%. */
  shareBps: number;
  tiny: boolean;
  /** What these shares would return now (floor(shares * R / S)), the same figure a withdrawal shows. */
  pdex: bigint;
  usdt: bigint;
}

/** The connected account's position; null when the pool has no shares at all. */
export function positionOf(shares: bigint, p: PoolState): Position | null {
  if (p.lpSupply <= 0n) return null;
  if (shares < 0n || shares > p.lpSupply) throw new RangeError('shares must be within the pool supply');
  const shareBps = Number((shares * BPS_DENOMINATOR) / p.lpSupply);
  return {
    shares,
    shareBps,
    tiny: shares > 0n && shareBps === 0,
    pdex: (shares * p.reservePdex) / p.lpSupply,
    usdt: (shares * p.reserveUsdt) / p.lpSupply,
  };
}
