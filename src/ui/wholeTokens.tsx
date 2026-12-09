// With large text on a phone a figure such as "9,999.999999 tUSDT" can be wider than its line. amountText joins
// the number and the token name with a no-break space; each name after one goes in a span that never wraps
// (.token-symbol in styles.css), so such a line breaks inside the number and the token name stays whole.
// The pattern has no lookbehind: Safari before 16.4 cannot parse one, and the whole bundle would fail to load.
import type { ReactNode } from 'react';

export function wholeTokens(text: string): ReactNode[] {
  return text.split(/\u00a0(\S+)/).flatMap((part, i) => (i % 2 === 1 ? ['\u00a0', <span key={i} className="token-symbol">{part}</span>] : [part]));
}
