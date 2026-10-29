// Price protection setting (PRD FR-S2, LLD 6.1). Import-free.
//
// The user sees percent; the app works in basis points. Presets come from
// config (0.1 / 0.5 / 1%); a custom value is typed as a percent with at most
// two decimals and must be inside [0, cap] (cap 5%, adopted LLD C2). Anything
// else is refused with a reason, never rounded into range.

export type ProtectionParse =
  | { ok: true; bps: number }
  | { ok: false; reason: 'empty' | 'grammar' | 'tooManyDecimals' | 'tooHigh' };

const GRAMMAR = /^(\d{1,3})(?:\.(\d+))?$/;

/** "0.5" -> 50 bps. At most two decimals (1 bp resolution). */
export function parseProtectionPercent(text: string, maxBps: number): ProtectionParse {
  const s = String(text ?? '').trim();
  if (s === '') return { ok: false, reason: 'empty' };
  const m = GRAMMAR.exec(s);
  if (!m) return { ok: false, reason: 'grammar' };
  const frac = m[2] ?? '';
  if (frac.length > 2) return { ok: false, reason: 'tooManyDecimals' };
  const bps = Number(m[1]) * 100 + Number(frac.padEnd(2, '0'));
  if (bps > maxBps) return { ok: false, reason: 'tooHigh' };
  return { ok: true, bps };
}

/** 50 -> "0.5", 100 -> "1", 5 -> "0.05". */
export function bpsToPercentText(bps: number): string {
  if (!Number.isInteger(bps) || bps < 0) throw new RangeError('bps must be a non-negative integer');
  const whole = Math.floor(bps / 100);
  const frac = String(bps % 100).padStart(2, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}

/** The value actually used: a valid custom value, else the chosen preset, else the default. */
export function effectiveProtection(
  choice: { preset: number | null; custom: string },
  l: { protectionDefaultBps: number; protectionPresetsBps: readonly number[]; protectionMaxBps: number },
): { bps: number; customError: Exclude<ProtectionParse, { ok: true }>['reason'] | null } {
  if (choice.preset === null) {
    const p = parseProtectionPercent(choice.custom, l.protectionMaxBps);
    if (p.ok) return { bps: p.bps, customError: null };
    return { bps: l.protectionDefaultBps, customError: p.reason };
  }
  const preset = l.protectionPresetsBps.includes(choice.preset) ? choice.preset : l.protectionDefaultBps;
  return { bps: preset, customError: null };
}
