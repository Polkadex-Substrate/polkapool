// N5: amounts are written with U+00A0 between the number and the symbol. Tests that compare strings go through these.
/** An expected string as the app writes it: a space before a token symbol becomes U+00A0. */
export const nb = (s: string): string => s.replace(/ (PDEX|tUSDT|USDT)\b/g, '\u00a0$1');
/** What a text matcher or a regex sees: every U+00A0 read as an ordinary space. */
export const plain = (s: string): string => s.replace(/\u00a0/g, ' ');
/** A text matcher for a figure whose token name sits in its own span (src/ui/wholeTokens.tsx): the element's own
 * text with its number and token name spans, excluding notes, is s, or with exact false contains s, with whitespace read as getByText reads it
 * (U+00A0 as a space, runs as one, the ends trimmed). getByText alone reads only the element's own text. */
export const figure = (s: string, exact = true) => (_: string, e: Element | null): boolean => {
  const norm = (x: string) => plain(x).replace(/\s+/g, ' ').trim();
  if (e === null || !Array.from(e.children).some((c) => c.classList.contains('token-symbol'))) return false;
  const text = norm(Array.from(e.childNodes).map((n) => (n.nodeType === 3 || (n.nodeType === 1 && (n as Element).matches('.token-symbol, .review-number')) ? n.textContent : '')).join(''));
  return exact ? text === norm(s) : text.includes(norm(s));
};
