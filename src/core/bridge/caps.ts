// Per-transfer advisory caps (PRD FR-B8). App limits during the soft launch,
// stated honestly as such: the chain does not enforce them. Amounts are in
// Polkadex base units of the token, per direction; null means no cap.

export interface AssetCaps { PDEX: bigint | null; USDT: bigint | null }
export interface AdvisoryCaps { in: AssetCaps; out: AssetCaps }
export type CapVerdict = 'none' | 'within' | 'over';

export function capVerdict(amount: bigint, cap: bigint | null): CapVerdict {
  if (cap === null) return 'none';
  return amount > cap ? 'over' : 'within';
}

/** The caps that are neither null nor a positive u128, by path. */
export function capProblems(caps: AdvisoryCaps): string[] {
  const out: string[] = [];
  for (const direction of ['in', 'out'] as const) {
    for (const asset of ['PDEX', 'USDT'] as const) {
      const v = caps[direction][asset];
      if (v !== null && (v <= 0n || v >= 1n << 128n)) out.push(`advisoryCaps.${direction}.${asset}`);
    }
  }
  return out;
}
