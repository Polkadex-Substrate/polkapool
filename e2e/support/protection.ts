// The price protection limits the flows expect, written from the rule in LLD
// 6.1 and NOT imported from src/core/amm/protection.ts (M10 review M1): a
// check that reused the app's function would agree with any mistake in it.
// The rule: every rounding goes against the person's exposure. With p basis
// points of protection on a quote q,
//   the least accepted is q less p/10000 of q, the share taken off rounded
//   DOWN (so the minimum itself rounds up);
//   the most paid is q plus p/10000 of q, the share added rounded DOWN.

const WHOLE = 10_000n;

function share(quote: bigint, bps: number): bigint {
  if (!Number.isInteger(bps) || bps < 0 || bps >= 10_000) throw new RangeError(`protection ${bps} bps is outside [0, 10000)`);
  if (quote < 0n) throw new RangeError('a quote is never negative');
  return (quote * BigInt(bps)) / WHOLE;
}

/** The minimum the chain must be told to accept for a quote of `quote`. */
export const atLeast = (quote: bigint, bps: number): bigint => quote - share(quote, bps);

/** The maximum the chain may take for a quote of `quote`. */
export const atMost = (quote: bigint, bps: number): bigint => quote + share(quote, bps);
