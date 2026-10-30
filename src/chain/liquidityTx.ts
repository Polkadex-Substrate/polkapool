// Pool deposit and withdrawal builders (LLD 3.7). The plans are pure (core/pool);
// each builder is a single api.tx call with the arguments in the runtime's
// order (spec 393 metadata, checked against the committed snapshot in
// test/unit/encoding.test.ts):
//   add_liquidity(asset1, asset2, amount1_desired, amount2_desired, amount1_min, amount2_min, mint_to)
//   remove_liquidity(asset1, asset2, lp_token_burn, amount1_min_receive, amount2_min_receive, withdraw_to)
// asset1 is PDEX (Native) and asset2 USDT, so amount1 is always the PDEX side.

import type { LiquidityPlan } from '../core/pool/plan.ts';
import { buildSwapTx, type SwapPlan } from './swapTx.ts';

export function buildLiquidityTx(api: any, p: LiquidityPlan): any {
  const [a1, a2] = p.pair;
  if (p.kind === 'add') {
    return api.tx.assetConversion.addLiquidity(a1, a2, p.pdexDesired, p.usdtDesired, p.pdexMin, p.usdtMin, p.mintTo);
  }
  return api.tx.assetConversion.removeLiquidity(a1, a2, p.shares, p.pdexMin, p.usdtMin, p.withdrawTo);
}

/** Any plan this app sends: a swap or a pool change. */
export type AnyPlan = SwapPlan | LiquidityPlan;

export function isLiquidityPlan(p: AnyPlan): p is LiquidityPlan {
  return p.kind === 'add' || p.kind === 'remove';
}

/** The one api.tx call for any plan. */
export function buildPlanTx(api: any, p: AnyPlan): any {
  return isLiquidityPlan(p) ? buildLiquidityTx(api, p) : buildSwapTx(api, p);
}
