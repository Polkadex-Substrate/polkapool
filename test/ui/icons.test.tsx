// @vitest-environment happy-dom
// The token marks are neutral initials: no lookalike of a third-party logo.

import { afterEach, describe, expect, test } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { BrandMark, TokenIcon } from '../../src/ui/icons.tsx';

afterEach(cleanup);

describe('TokenIcon', () => {
  test('the USDT mark is a plain "T": two straight strokes, no curves, not the issuer\'s colour', () => {
    const { container } = render(<TokenIcon asset="USDT" />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    const paths = Array.from(svg.querySelectorAll('path'));
    expect(paths).toHaveLength(1);
    expect(paths[0]!.getAttribute('d')).toMatch(/^M[\d. ]+h[\d. -]+M[\d. ]+v[\d. ]+$/); // moves and straight lines only
    expect(svg.innerHTML.toLowerCase()).not.toContain('#139a72');
  });
  test('both marks render and differ', () => {
    const a = render(<TokenIcon asset="PDEX" />).container.innerHTML;
    const b = render(<TokenIcon asset="USDT" />).container.innerHTML;
    expect(a).not.toBe(b);
  });
});

// Review of #260: marks use media kit colours, and the logo shows at least 32 px wide.
const KIT = ['#e6007a', '#6745d2', '#0ca564', '#00e676', '#ffa500', '#77777d', '#ff4d4d', '#0d0d10', '#2f3340', '#2e303c', '#ffffff', '#a8adb7'];
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
describe('brand colours and size', () => {
  test('the tUSDT disc and glyph use media kit colours with at least 3:1 between them', () => {
    const svg = render(<TokenIcon asset="USDT" />).container.querySelector('svg')!;
    const disc = svg.querySelector('circle')!.getAttribute('fill')!.toLowerCase();
    const glyph = svg.querySelector('path')!.getAttribute('stroke')!.toLowerCase();
    expect(svg.innerHTML.toLowerCase()).not.toContain('#475569');
    expect(KIT).toContain(disc);
    expect(KIT).toContain(glyph);
    expect(disc).not.toBe('#148fe8'); // blue means links and info
    const [hi, lo] = [luminance(disc), luminance(glyph)].sort((a, b) => b - a);
    expect((hi! + 0.05) / (lo! + 0.05)).toBeGreaterThanOrEqual(3);
  });
  test('the header logo mark renders 32 px wide and keeps its square proportion', () => {
    const svg = render(<BrandMark className="brand-mark" />).container.querySelector('svg')!;
    expect(svg.getAttribute('width')).toBe('32');
    expect(svg.getAttribute('height')).toBe('32');
    expect(svg.getAttribute('viewBox')).toBe('0 0 32 32');
  });
});
