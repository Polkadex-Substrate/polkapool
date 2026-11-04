// The pool's depth line (PRD FR-P3): "Selling X PDEX moves the price by 1%,
// 2%, 5%", from the reserves alone. Import-free apart from core. Four states
// (FR-G5): loading, unknown, none, value; a number is never shown for the
// first three.

import { sellSizeForImpactBps } from '../amm/impact.ts';
import type { PoolState } from './plan.ts';

export const DEPTH_BPS: readonly number[] = Object.freeze([100, 200, 500]);

export interface DepthRow { bps: number; amountPdex: bigint }
export type DepthView =
  | { kind: 'loading' }
  | { kind: 'unknown' }
  | { kind: 'none' }
  | { kind: 'value'; rows: DepthRow[] };

export interface DepthInput {
  pool: 'unknown' | 'none' | 'empty' | 'ok';
  state: PoolState | null;
  /** True once the app has seen a chain head, so "not read yet" can be told from "could not be read". */
  headKnown: boolean;
}

export function depthView(i: DepthInput): DepthView {
  if (i.pool === 'none' || i.pool === 'empty') return { kind: 'none' };
  if (i.pool === 'unknown' && !i.headKnown) return { kind: 'loading' };
  if (!i.state) return { kind: 'unknown' };
  return { kind: 'value', rows: DEPTH_BPS.map((bps) => ({ bps, amountPdex: sellSizeForImpactBps(i.state!.reservePdex, bps) })) };
}
