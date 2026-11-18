// N5: amounts are written with U+00A0 between the number and the symbol. Tests that compare strings go through these two.
/** An expected string as the app writes it: a space before a token symbol becomes U+00A0. */
export const nb = (s: string): string => s.replace(/ (PDEX|tUSDT|USDT)\b/g, '\u00a0$1');
/** What a text matcher or a regex sees: every U+00A0 read as an ordinary space. */
export const plain = (s: string): string => s.replace(/\u00a0/g, ' ');
