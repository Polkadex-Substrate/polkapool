// Fifty rows at a time on the Activity page (UI-18). Import-free so it is unit tested directly.

/** Rows added by each "Show more", and shown first. */
export const PAGE_SIZE = 50;

/**
 * The first `limit` rows, plus any row kept in view by a hand check that falls past the cut
 * (a checked row never leaves the screen under the person's hands). Order is unchanged.
 */
export function cutRows<T extends { id: string }>(rows: readonly T[], limit: number, kept: ReadonlySet<string> = new Set()): T[] {
  if (rows.length <= limit) return [...rows];
  return rows.filter((r, i) => i < limit || kept.has(r.id));
}

/** The number on the button: the smaller of one page and the rows still hidden. */
export const moreCount = (total: number, shown: number): number => Math.min(PAGE_SIZE, total - shown);

/** True when a list holds 90% of the cap or more (the "near the limit" note, UI-18 4.4). */
export const nearCap = (n: number, cap: number): boolean => n * 10 >= cap * 9;
