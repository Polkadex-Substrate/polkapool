// Base units to text. Import-free.
//
// The caller always says which way to round: amounts the user receives round
// down, amounts the user pays round up (LLD 6.1), so a shown figure never
// flatters the user's side of a trade.

import { pow10 } from './rounding.ts';

export type RoundDir = 'down' | 'up';

export interface FormatOptions {
  maxFrac: number;
  round: RoundDir;
  group?: boolean; // thousands separators, default true
}

function groupThousands(s: string): string {
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Formats a non-negative base-unit amount. Trims trailing zeros; never '-0'. */
export function formatAmount(v: bigint, decimals: number, o: FormatOptions): string {
  if (v < 0n) throw new RangeError('formatAmount takes non-negative amounts');
  if (!Number.isInteger(o.maxFrac) || o.maxFrac < 0) throw new RangeError('maxFrac must be a non-negative integer');
  const maxFrac = Math.min(o.maxFrac, decimals);
  const scale = pow10(decimals - maxFrac);
  let q = v / scale;
  if (o.round === 'up' && v % scale !== 0n) q += 1n;
  const unit = pow10(maxFrac);
  const whole = (q / unit).toString();
  const fracRaw = maxFrac > 0 ? (q % unit).toString().padStart(maxFrac, '0') : '';
  const frac = fracRaw.replace(/0+$/, '');
  const head = o.group === false ? whole : groupThousands(whole);
  return frac ? `${head}.${frac}` : head;
}

/** Plain decimal string with every digit, no grouping, for inputs and exports. */
export function toDecimalString(v: bigint, decimals: number): string {
  return formatAmount(v, decimals, { maxFrac: decimals, round: 'down', group: false });
}
