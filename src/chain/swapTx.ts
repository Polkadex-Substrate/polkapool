// Swap plans and extrinsic builders (LLD 3.6). The plan is pure; the builder
// is a single api.tx call. Direct pair only (FR-S9). keep_alive defaults to
// true (FR-S4). Price protection is passed as amount_out_min (exact in) or
// amount_in_max (exact out), rounded against the user's exposure.

import type { AssetKindJson } from '../core/encoding/assetKind.ts';
import { directPath } from '../core/encoding/assetKind.ts';
import { maxSold, minReceived } from '../core/amm/protection.ts';
import { isAllowedProtection, type Limits } from '../config/limits.ts';
import type { Quote } from './quotes.ts';

export interface SwapPlan {
  kind: 'exactIn' | 'exactOut';
  path: [AssetKindJson, AssetKindJson];
  amountIn: bigint; // exactIn: exact; exactOut: the quote
  amountOutMin: bigint; // exactIn only (0 for exactOut)
  amountOut: bigint; // exactOut: exact; exactIn: the quote
  amountInMax: bigint; // exactOut only (0 for exactIn)
  sendTo: string;
  keepAlive: boolean;
}

export class PlanError extends Error {
  readonly code: 'protection' | 'consistency' | 'zero';
  constructor(code: 'protection' | 'consistency' | 'zero', message: string) {
    super(message);
    this.name = 'PlanError';
    this.code = code;
  }
}

export function planSwap(
  q: Pick<Quote, 'kind' | 'from' | 'to' | 'amountIn' | 'amountOut' | 'consistency'>,
  o: { protectionBps: number; sendTo: string; keepAlive?: boolean },
  limits: Pick<Limits, 'protectionMaxBps'>,
): SwapPlan {
  if (!isAllowedProtection(o.protectionBps, limits)) throw new PlanError('protection', `price protection ${o.protectionBps} bps is outside [0, ${limits.protectionMaxBps}]`);
  if (q.consistency !== 'match') throw new PlanError('consistency', 'quote does not match the local recompute; signing is blocked');
  if (q.amountIn <= 0n || q.amountOut <= 0n) throw new PlanError('zero', 'amounts must be above zero');
  const path = directPath(q.from, q.to);
  const keepAlive = o.keepAlive ?? true;
  if (q.kind === 'exactIn') {
    return { kind: 'exactIn', path, amountIn: q.amountIn, amountOutMin: minReceived(q.amountOut, o.protectionBps), amountOut: q.amountOut, amountInMax: 0n, sendTo: o.sendTo, keepAlive };
  }
  return { kind: 'exactOut', path, amountIn: q.amountIn, amountOutMin: 0n, amountOut: q.amountOut, amountInMax: maxSold(q.amountIn, o.protectionBps), sendTo: o.sendTo, keepAlive };
}

/** The one api.tx call for a plan. Ids stay decimal strings; polkadot.js encodes them as u128. */
export function buildSwapTx(api: any, p: SwapPlan): any {
  if (p.kind === 'exactIn') {
    return api.tx.assetConversion.swapExactTokensForTokens(p.path, p.amountIn, p.amountOutMin, p.sendTo, p.keepAlive);
  }
  return api.tx.assetConversion.swapTokensForExactTokens(p.path, p.amountOut, p.amountInMax, p.sendTo, p.keepAlive);
}
