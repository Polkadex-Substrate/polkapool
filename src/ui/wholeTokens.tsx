// With large text on a phone a figure such as "9,999.999999 tUSDT" can be wider than its line. amountText joins
// the number and the token name with a no-break space; each name after one goes in a span that never wraps
// (.token-symbol in styles.css), so such a line breaks inside the number and the token name stays whole.
// The pattern has no lookbehind: Safari before 16.4 cannot parse one, and the whole bundle would fail to load.
import { useLayoutEffect, useRef, type ReactNode } from 'react';

export function wholeTokens(text: string): ReactNode[] {
  return text.split(/\u00a0(\S+)/).flatMap((part, i) => (i % 2 === 1 ? ['\u00a0', <span key={i} className="token-symbol">{part}</span>] : [part]));
}

// Limit keyboard stops to actual overflow. The same decimal may fit after
// rotation, or need scrolling when a font, text zoom or container changes.
function ReviewNumber({ digits }: { digits: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const measure = () => {
      if (el.scrollWidth > el.clientWidth) el.tabIndex = 0;
      else el.removeAttribute('tabindex');
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [digits]);
  return <span ref={ref} className="review-number" data-size={Math.min(4, Math.ceil(digits.length / 5))}>{digits}</span>;
}

// Split formatted English text without parsing, rounding or losing leading zeros.
export function reviewFigures(text: string): ReactNode[] {
  return text.split(/(\d+(?:,\d{3})*(?:\.\d+)?)/).map((part, i) =>
    i % 2 === 0 ? wholeTokens(part) : <ReviewNumber key={i} digits={part} />);
}
