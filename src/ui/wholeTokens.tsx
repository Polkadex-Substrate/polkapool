// With large text on a phone a figure such as "9,999.999999 tUSDT" can be wider than its line. amountText joins
// the number and the token name with a no-break space; each name after one goes in a span that never wraps
// (.token-symbol in styles.css), so such a line breaks inside the number and the token name stays whole.
// The pattern has no lookbehind: Safari before 16.4 cannot parse one, and the whole bundle would fail to load.
import type { ReactNode } from 'react';

export function wholeTokens(text: string): ReactNode[] {
  return text.split(/\u00a0(\S+)/).flatMap((part, i) => (i % 2 === 1 ? ['\u00a0', <span key={i} className="token-symbol">{part}</span>] : [part]));
}

// The user compares the digits on the last screen before signing. Leave the
// formatted text intact and let the unit move to a new line before splitting a
// number. Very long values (for example u128 shares) can scroll by keyboard.
export function reviewFigures(text: string): ReactNode[] {
  return text.split(/(\d+(?:,\d{3})*(?:\.\d+)?)/).map((part, i) =>
    i % 2 === 0 ? wholeTokens(part) : (
      <span key={i} className="review-number" data-size={Math.min(4, Math.ceil(part.length / 5))}
        tabIndex={part.length > 18 ? 0 : undefined}>{part}</span>
    ));
}
