// Launch design review for #98: readable small text, a touch area of 44 px for Max, and amber for a caution.
import { readFileSync } from 'node:fs';
import postcss, { type Rule } from 'postcss';
import { expect, test } from 'vitest';

const sheet = postcss.parse(readFileSync(new URL('../../src/ui/styles.css', import.meta.url), 'utf8'));
const decls = (selector: string) => {
  const found: Record<string, string> = {};
  sheet.walkRules((r: Rule) => { if (r.selectors.includes(selector) && r.parent?.type === 'root') r.walkDecls(d => { found[d.prop] = d.value; }); });
  return found;
};

test('no text is set below 12 px', () => {
  const small: string[] = [];
  sheet.walkDecls('font-size', d => { const px = /^([\d.]+)px$/.exec(d.value); if (px && Number(px[1]) < 12) small.push(`${(d.parent as Rule).selector}: ${d.value}`); });
  expect(small).toEqual([]);
});

test('Max can be touched over 44 px without making its row taller', () => {
  expect(decls('.panel-bottom .pill-button').position).toBe('relative');
  const area = decls('.panel-bottom .pill-button::after'), [top = 0, , bottom = 0] = (area.inset ?? '').split(' ').map(v => -Number.parseFloat(v));
  expect(area.position).toBe('absolute');
  expect(Number.parseFloat(decls('.pill-button')['min-height']!) + top + bottom).toBeGreaterThanOrEqual(44);
  // Copy buttons share the pill style in rows that wrap: a larger area there would cover the line below them.
  expect(decls('.pill-button::after')).toEqual({});
});

test('a fixed token chip can wrap inside its panel at large text', () => {
  expect(decls('.token-chip')).toMatchObject({ 'max-width': '100%', 'white-space': 'normal' });
  expect(decls('.token-chip .token-identity')['min-width']).toBe('0');
});

test('the pool risk keeps the caution colour in the review', () => {
  const review = readFileSync(new URL('../../src/features/pool/PoolReviewSheet.tsx', import.meta.url), 'utf8');
  const line = review.split('\n').find(l => l.includes("t('pool.review.risk')"))!;
  expect(line).toContain('info-chip caution');
  expect(decls('.info-chip.caution')).toMatchObject({ background: 'var(--warning-soft)', color: 'var(--warning)' });
});

// CI run 922: at 320 px with 200% text the taller status made the sticky header reach the Feedback tab and cover a
// warning. The two status lines were 11 px at 1.35 before; at 12 px they must take no more height on a phone.
test('the network status on a phone is no taller than before at 12 px', () => {
  let size = 0, line = 0;
  sheet.walkAtRules('media', m => {
    if (m.params !== '(max-width: 420px)') return;
    m.walkRules('.network-connection', r => r.walkDecls(d => {
      if (d.prop === 'font-size') size = Number.parseFloat(d.value);
      if (d.prop === 'line-height') line = Number.parseFloat(d.value);
    }));
  });
  expect(size).toBe(12);
  expect(line).toBeGreaterThanOrEqual(1.2);
  expect(size * line).toBeLessThanOrEqual(11 * 1.35);
});
