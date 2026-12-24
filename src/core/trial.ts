// The limited mainnet test (DECISIONS 309).
//
// While a network has a trial, only the listed wallets may swap or add to the
// pool, and one swap may spend, or be quoted to bring in, at most maxSwapUsdt. An empty list means nobody.
// Withdrawing from the pool never asks. This is a rule of the app, not of the
// chain: anyone can still use the pool with another tool.

import type { AssetKindJson } from './encoding/assetKind.ts';

interface ReviewedSwap { kind: 'exactIn' | 'exactOut'; path: readonly AssetKindJson[]; amountIn: bigint; amountOut: bigint; amountInMax: bigint }

export interface Trial {
  /** Polkadex addresses (prefix 88), written exactly as the app shows them. */
  wallets: readonly string[];
  /** The most USDT (base units) one swap may spend, or be quoted to bring in. */
  maxSwapUsdt: bigint;
}

/** Why the trial refuses this wallet or this swap size, or null. `usdt` is null where the limit does not apply (pool deposits). */
export function trialRefusal(trial: Trial | null, account: string, usdt: bigint | null): 'wallet' | 'cap' | null {
  if (trial === null) return null;
  if (!trial.wallets.includes(account)) return 'wallet';
  return usdt !== null && usdt > trial.maxSwapUsdt ? 'cap' : null;
}

/**
 * The USDT side of a reviewed swap: the quoted amount that arrives for PDEX
 * ('Native'), or the most that can leave. A sale can bring in a little more
 * than quoted when the price improves; the call has no maximum for it.
 */
export function planUsdt(p: ReviewedSwap): bigint {
  if (p.path[0] === 'Native') return p.amountOut;
  return p.kind === 'exactIn' ? p.amountIn : p.amountInMax;
}
