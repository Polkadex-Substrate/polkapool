// One tracker for a guided route (PRD FR-R1): the legs of Buy and Sell in
// order, each with its state. Pure, so every combination is unit tested.
import type { MoveRecord } from './controller.ts';

export type RouteKind = 'buy' | 'sell';
export type LegKey = 'moveIn' | 'swapIn' | 'swapOut' | 'moveOut' | 'sellOne' | 'delivery';
export type LegState = 'todo' | 'active' | 'done' | 'failed';
/** The route's swap on Polkadex: not started, waiting for its outcome, done, or did not complete. */
export type SwapLeg = 'none' | 'pending' | 'done' | 'failed';
export interface RouteInput { route: RouteKind; oneApproval: boolean; move: MoveRecord['state'] | null; swap: SwapLeg }
export interface Leg { key: LegKey; state: LegState }

const moveLeg = (m: RouteInput['move']): LegState => m === 'delivered' ? 'done' : m === 'failed' ? 'failed' : 'active';
const swapLeg = (s: SwapLeg): LegState => s === 'done' ? 'done' : s === 'failed' ? 'failed' : 'active';

export function routeLegs(i: RouteInput): Leg[] {
  if (i.route === 'buy') {
    return [{ key: 'moveIn', state: moveLeg(i.move) }, { key: 'swapIn', state: i.move === 'delivered' ? swapLeg(i.swap) : 'todo' }];
  }
  if (i.oneApproval) {
    const sent = i.move === 'delivery' || i.move === 'delivered';
    return [{ key: 'sellOne', state: sent ? 'done' : i.move === 'failed' ? 'failed' : 'active' },
      { key: 'delivery', state: i.move === 'delivered' ? 'done' : i.move === 'delivery' ? 'active' : 'todo' }];
  }
  // A move out in this journey exists only after its swap completed.
  const swapped = i.move !== null || i.swap === 'done';
  return [{ key: 'swapOut', state: i.move !== null ? 'done' : swapLeg(i.swap) }, { key: 'moveOut', state: swapped ? moveLeg(i.move) : 'todo' }];
}

const ENDED = ['failed', 'rejected', 'invalid', 'dropped'];
/** A swap that surely exchanged nothing: a new one can be offered. Not "invalid" or "dropped": it may have been sent, so it is checked first. */
export const swapNeverHappened = (txState: string): boolean => txState === 'rejected' || txState === 'failed';
/**
 * The route's swap from the saved checkpoint: the live transaction when it is
 * the checkpoint's, else what the read-only check of the saved swap found.
 */
export function swapLegOf(i: { checkpointId: string | null; txId: string | null; txState: string | null; checkpointFailed: boolean; recovered: boolean }): SwapLeg {
  if (i.checkpointId === null) return 'none';
  if (i.txId === i.checkpointId) return i.txState === 'finalized' ? 'done' : ENDED.includes(i.txState!) ? 'failed' : 'pending';
  return i.checkpointFailed ? 'failed' : i.recovered ? 'done' : 'pending';
}

/** The move of this route: the latest record in the route's direction, if in flight or started since the route was opened. */
export function routeMoveOf(route: RouteKind, r: MoveRecord | null, pending: boolean, since: number): MoveRecord['state'] | null {
  if (!r || r.form.direction !== (route === 'buy' ? 'in' : 'out')) return null;
  return pending || r.created >= since ? r.state : null;
}
