// Amount grammar: what a person typed, to base units. Import-free.
//
// Grammar after trim: ^\d+(\.\d+)?$. No thousands separators, no exponent, no
// sign, no leading or trailing dot (explorer audit F-011, F-194). More
// fractional digits than the token has is an error, never silent rounding:
// the user must see the number that is actually used.

import { U128_MAX, pow10 } from './rounding.ts';

export type ParseFailure = 'empty' | 'grammar' | 'tooManyDecimals' | 'negative' | 'zero' | 'tooLarge';
export type ParseResult = { ok: true; value: bigint } | { ok: false; reason: ParseFailure };

const GRAMMAR = /^(\d+)(?:\.(\d+))?$/;

export function parseAmount(input: string, decimals: number): ParseResult {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 38) throw new RangeError('decimals out of range');
  const text = String(input ?? '').trim();
  if (text === '') return { ok: false, reason: 'empty' };
  if (text.startsWith('-')) return { ok: false, reason: 'negative' };
  const m = GRAMMAR.exec(text);
  if (!m) return { ok: false, reason: 'grammar' };
  const whole = m[1] as string; // group 1 always matches
  const frac = m[2] === undefined ? '' : m[2];
  if (frac.length > decimals) return { ok: false, reason: 'tooManyDecimals' };
  const value = BigInt(whole) * pow10(decimals) + BigInt(frac.padEnd(decimals, '0') || '0');
  if (value === 0n) return { ok: false, reason: 'zero' };
  if (value > U128_MAX) return { ok: false, reason: 'tooLarge' };
  return { ok: true, value };
}
