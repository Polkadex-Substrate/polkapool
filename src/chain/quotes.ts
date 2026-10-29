// Quotes from the runtime API, recomputed locally at the same block (LLD 3.5).
// A mismatch between the two blocks signing; the cross-check against
// validator-run endpoints and the deviation guard (3.5a) arrive in M2.

import type { AssetKindJson } from '../core/encoding/assetKind.ts';
import { lpFee } from '../core/amm/formula.ts';
import { priceImpactBps } from '../core/amm/impact.ts';
import { checkConsistency, localQuote, type Consistency, type QuoteKind } from '../core/quotes/quotes.ts';
import { atBlock, readReserves, type OptionLike, type CodecLike } from './queries.ts';

export interface QuoteRequest { kind: QuoteKind; from: AssetKindJson; to: AssetKindJson; amount: bigint }

export interface Quote extends QuoteRequest {
  amountIn: bigint;
  amountOut: bigint;
  reserveIn: bigint;
  reserveOut: bigint;
  impactBps: number;
  lpFee: bigint; // in the input token, display only
  at: { number: number; hash: string };
  fetchedAtMs: number;
  endpoint: string;
  consistency: Consistency;
}

export type QuoteOutcome = Quote | 'no-pool' | 'no-liquidity' | 'no-quote';

async function runtimeQuote(view: any, r: QuoteRequest): Promise<bigint | null> {
  const name = r.kind === 'exactIn' ? 'quotePriceExactTokensForTokens' : 'quotePriceTokensForExactTokens';
  // include_fee = true (TSI): the quote is what the swap would execute at.
  const opt: OptionLike<CodecLike> = await view.call.assetConversionApi[name](r.from, r.to, r.amount, true);
  return opt.isNone ? null : BigInt(opt.unwrap().toString());
}

/**
 * Reads reserves and the runtime quote at ONE block hash and checks them
 * against the pallet formula. For exact-out the runtime API takes
 * (asset_in, asset_out, amount_out) and returns the amount_in to pay.
 */
export async function fetchQuote(
  api: any, r: QuoteRequest, at: { number: number; hash: string }, ctx: { endpoint: string; nowMs: number },
): Promise<QuoteOutcome> {
  const reserves = await readReserves(api, r.from, r.to, at.hash);
  if (reserves === null) return 'no-pool';
  const [reserveIn, reserveOut] = reserves;
  if (reserveIn === 0n || reserveOut === 0n) return 'no-liquidity';
  const view = await atBlock(api, at.hash);
  const fromRuntime = await runtimeQuote(view, r);
  const local = localQuote(r.kind, r.amount, reserveIn, reserveOut);
  const consistency = checkConsistency(fromRuntime, local);
  if (fromRuntime === null && !local.ok) return 'no-quote';
  const value = fromRuntime ?? (local.ok ? local.value : 0n);
  const amountIn = r.kind === 'exactIn' ? r.amount : value;
  const amountOut = r.kind === 'exactIn' ? value : r.amount;
  return {
    ...r,
    amountIn,
    amountOut,
    reserveIn,
    reserveOut,
    impactBps: amountIn > 0n ? priceImpactBps(amountIn, amountOut, reserveIn, reserveOut) : 0,
    lpFee: lpFee(amountIn),
    at,
    fetchedAtMs: ctx.nowMs,
    endpoint: ctx.endpoint,
    consistency,
  };
}
