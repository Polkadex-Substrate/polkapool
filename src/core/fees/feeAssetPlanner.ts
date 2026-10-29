// Who pays the Polkadex network fee (LLD 3.10, PRD FR-S7). Import-free.
//
// PDEX first. USDT only when the feature is allowed (flag on, wallet on the
// allowlist, the runtime's asset-fee extension checked 'ok', pool present)
// AND the USDT needed for the fee fits next to what the swap itself spends.
// Otherwise 'none' with how much PDEX is missing (PRD J1 first-fee copy).
//
// The fee in PDEX must leave the wallet's 1 PDEX minimum in place (the
// runtime withdraws fees with "keep alive"), so callers pass the keep-alive
// spendable PDEX, minus any PDEX the swap itself spends. It may be NEGATIVE:
// that is how far the wallet is below its minimum, and it is added to what
// is missing (a wallet holding 0.5 PDEX needs 0.5 + the fee, not the fee).

export type FeePayer =
  | { asset: 'PDEX' }
  | { asset: 'USDT'; estUsdt: bigint }
  | { asset: 'none'; needPdex: bigint };

export interface FeePlanInput {
  feePdex: bigint; // the fee to cover, already buffered by the caller
  spendablePdex: bigint; // keep-alive spendable PDEX left for the fee; negative = below the minimum
  usdtSpendable: bigint;
  usdtLeavingInTx: bigint; // USDT the swap itself spends
  feeInUsdtAllowed: boolean;
  usdtForFee: bigint | null; // quote_price_tokens_for_exact_tokens(USDT, Native, fee x 1.2, true)
}

export function planFeePayer(i: FeePlanInput): FeePayer {
  if (i.feePdex < 0n) throw new RangeError('fee must not be negative');
  if (i.feePdex <= i.spendablePdex) return { asset: 'PDEX' };
  if (i.feeInUsdtAllowed && i.usdtForFee !== null && i.usdtForFee + i.usdtLeavingInTx <= i.usdtSpendable) {
    return { asset: 'USDT', estUsdt: i.usdtForFee };
  }
  return { asset: 'none', needPdex: i.feePdex - i.spendablePdex };
}
