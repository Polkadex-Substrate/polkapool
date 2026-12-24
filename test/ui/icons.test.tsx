// @vitest-environment happy-dom
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, test } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { BrandMark, TokenIcon } from '../../src/ui/icons.tsx';

afterEach(cleanup);

describe('TokenIcon', () => {
  test.each([
    ['PDEX', 'pdex', '77310bcc17dd3b782a356dfafbe8ca87e93e5fe6de2531126f88b0efaf20039e'],
    ['USDT', 'usdt', 'b10af58e2cc7ff53b2ffecddc2053788ef0643a7990b3a80efcd8c50b509eebd'],
  ] as const)('%s uses the official local artwork without extra announcements', (asset, file, sha) => {
    const icon = render(<TokenIcon asset={asset} size={32} />).container.querySelector('img')!;
    expect(icon?.alt).toBe('');
    expect(icon.width).toBe(32);
    expect(icon.getAttribute('src')).toMatch(new RegExp('/' + file + '[.]svg'));
    const bytes = readFileSync(new URL('../../src/ui/tokens/' + file + '.svg', import.meta.url));
    // Compare the issuer's original path separately from the CSP-safe presentation attributes.
    const drawing = asset === 'PDEX' ? bytes : bytes.toString().match(/<path .*? d="([^"]+)"/)![1]!;
    expect(createHash('sha256').update(drawing).digest('hex')).toBe(sha);
  });
  test('both marks render and differ', () => {
    const a = render(<TokenIcon asset="PDEX" />).container.innerHTML;
    const b = render(<TokenIcon asset="USDT" />).container.innerHTML;
    expect(a).not.toBe(b);
  });
});

// Review of #260: marks use media kit colours, and the logo shows at least 32 px wide.
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
describe('brand colours and size', () => {
  test('the issuer artwork keeps at least 3:1 contrast', () => {
    const svg = readFileSync('src/ui/tokens/usdt.svg', 'utf8');
    expect(svg).not.toMatch(/<style|style=/);
    expect(svg).toContain('<circle fill="#009393" cx="400" cy="400" r="400"');
    expect(svg).toContain('<path fill="#fff" fill-rule="evenodd"');
    const disc = '#009393', glyph = '#ffffff';
    const [hi, lo] = [luminance(disc), luminance(glyph)].sort((a, b) => b - a);
    expect((hi! + 0.05) / (lo! + 0.05)).toBeGreaterThanOrEqual(3);
  });
  // #479: the CEO chose the open pool with a green token. Pink stays for actions, so the mark holds none.
  const RING = 'M21.42 4.63A12.6 12.6 0 1 0 27.6 11.08';
  test('the header mark is a white open ring around one green token', () => {
    const svg = render(<BrandMark />).container.querySelector('svg')!;
    expect([...svg.children].map(e => [e.tagName.toLowerCase(), e.getAttribute('class')])).toEqual([['path', 'mark-ring'], ['circle', 'mark-token']]);
    expect(svg.querySelector('path')!.getAttribute('d')).toBe(RING);
    const css = readFileSync('src/ui/styles.css', 'utf8');
    expect(css).toMatch(/\.mark-ring \{ stroke: var\(--text\); \}/); expect(css).toMatch(/\.mark-token \{ fill: var\(--success-figure\); \}/);
    expect(css).not.toMatch(/\.mark-(bg|fg)\b/);
  });
  test('the favicon draws the same mark on a dark tile, so it shows on light and dark tabs', () => {
    const svg = readFileSync('public/favicon.svg', 'utf8');
    expect(svg).toContain(`d="${RING}"`); expect(svg).toMatch(/<rect [^>]*fill="#191923"/); expect(svg).toMatch(/<circle [^>]*fill="#00E676"/);
    expect(svg.toLowerCase()).not.toContain('#e6007a');
    const contrast = (a: string, b: string) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi! + 0.05) / (lo! + 0.05); };
    for (const colour of ['#ffffff', '#00e676']) expect(contrast(colour, '#191923')).toBeGreaterThanOrEqual(3);
  });
  // #479: the CEO chose "Polka" in pink and "pool" in white, 24 Dec 2026.
  test('the name is pink and white, large enough for pink on the header, and still one word', () => {
    const css = readFileSync('src/ui/styles.css', 'utf8');
    expect(css).toMatch(/\.brand-first \{ color: var\(--accent\); \}/);
    const brand = /^\.brand \{[^}]*\}/m.exec(css)![0];
    expect(brand).toContain('color: var(--text)'); expect(brand).toContain('font-weight: 700');
    // Bold text from 14 pt (18.66 px) counts as large, so it needs 3:1. Pink on the page has 4.4:1.
    expect(Number(/font-size: (\d+)px/.exec(brand)![1])).toBeGreaterThanOrEqual(19);
    expect((luminance('#e6007a') + 0.05) / (luminance('#08080c') + 0.05)).toBeGreaterThanOrEqual(3);
  });
  test('the header logo mark renders 32 px wide and keeps its square proportion', () => {
    const svg = render(<BrandMark className="brand-mark" />).container.querySelector('svg')!;
    expect(svg.getAttribute('width')).toBe('32');
    expect(svg.getAttribute('height')).toBe('32');
    expect(svg.getAttribute('viewBox')).toBe('0 0 32 32');
  });
});
