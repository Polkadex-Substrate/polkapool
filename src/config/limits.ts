// Trading limits and warning thresholds (PRD FR-S2, FR-S3, FR-S8, NFR-22; LLD 3.2).

export interface Limits {
  /** Price protection: default 0.5%, presets 0.1 / 0.5 / 1%, hard cap 5% (PRD FR-S2, C2). */
  protectionDefaultBps: number;
  protectionPresetsBps: readonly number[];
  protectionMaxBps: number;
  /** Price change from the trade: inline warning at 5%, acknowledgement and exact amount re-entry at 15% (FR-S3). */
  impactWarnBps: number;
  impactConfirmBps: number;
  /** Fee estimate x 1.2 for the Max button (FR-S8). */
  feeBufferBps: number;
  quoteMaxAgeBlocks: number;
  quoteMaxAgeMs: number;
  requoteDebounceMs: number;
  /** Re-review if the pre-sign quote is worse than the reviewed one by more than 0.1%. */
  reconfirmIfWorseBps: number;
  /** Quote vs cross-checked finalized price (LLD 3.5a). */
  deviationReviewBps: number;
  deviationRefuseBps: number;
  /** A finalized reference this many blocks behind the quote is "behind", not a fast price (LLD 3.5a). */
  referenceMaxAgeBlocks: number;
  /** Per-swap cap in USDT base units when no independent endpoint answers; null = not set for this network. */
  singleSourceSwapCapUsdt: bigint | null;
  /** About 12.8 minutes at 12 s blocks. */
  mortalityBlocks: number;
  /** Block time when the runtime does not report one (readBlockTimeMs); Polkadex makes a block every 12 s. */
  blockTimeMs: number;
  /**
   * The runtime's per-account consumer limit (frame_system MaxConsumers, 16 on
   * Polkadex). Spec 393 does not expose it as a constant, so it is configured;
   * a runtime that does expose it wins (readConsumerLimit).
   */
  maxConsumers: number;
}

export const DEFAULT_LIMITS: Readonly<Limits> = Object.freeze({
  protectionDefaultBps: 50,
  protectionPresetsBps: Object.freeze([10, 50, 100]),
  protectionMaxBps: 500,
  impactWarnBps: 500,
  impactConfirmBps: 1500,
  feeBufferBps: 2000,
  quoteMaxAgeBlocks: 1,
  quoteMaxAgeMs: 15_000,
  requoteDebounceMs: 300,
  reconfirmIfWorseBps: 10,
  deviationReviewBps: 200,
  deviationRefuseBps: 500,
  referenceMaxAgeBlocks: 20,
  singleSourceSwapCapUsdt: null,
  mortalityBlocks: 64,
  blockTimeMs: 12_000,
  maxConsumers: 16,
});

/** Accepts a user's custom protection only inside [0, cap]. */
export function isAllowedProtection(bps: number, l: Pick<Limits, 'protectionMaxBps'> = DEFAULT_LIMITS): boolean {
  return Number.isInteger(bps) && bps >= 0 && bps <= l.protectionMaxBps;
}

export type ImpactLevel = 'none' | 'warn' | 'confirm';

export function impactLevel(bps: number, l: Pick<Limits, 'impactWarnBps' | 'impactConfirmBps'> = DEFAULT_LIMITS): ImpactLevel {
  if (bps >= l.impactConfirmBps) return 'confirm';
  if (bps >= l.impactWarnBps) return 'warn';
  return 'none';
}
