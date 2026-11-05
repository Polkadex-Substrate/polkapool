// Field text to and from base units, for the flow specs and their DOM
// rehearsal (test/e2eSupport/flowsDom.test.tsx). No Playwright import.
import { formatAmount } from '../../src/core/amounts/format.ts';

/** Decimal text as typed or shown in an amount field, back to base units (refuses anything else). */
export function units(text: string, decimals: number): bigint {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!m || (m[2] ?? '').length > decimals) throw new Error(`not an amount with at most ${decimals} decimals: "${text}"`);
  return BigInt(m[1]!) * 10n ** BigInt(decimals) + BigInt(((m[2] ?? '') + '0'.repeat(decimals)).slice(0, decimals));
}

/** What a computed amount field shows: at most 6 decimals, ungrouped, rounded the way the app rounds that field. */
export function fieldText(v: bigint, decimals: number, round: 'down' | 'up'): string {
  return formatAmount(v, decimals, { maxFrac: 6, round, group: false });
}
