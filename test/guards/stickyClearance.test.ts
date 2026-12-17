// Issue #346: at narrow widths the fixed Feedback tab sits over the page
// gutter, so the page reserves the tab's width on the right of the main
// content and the footer. Issue #331: the skip link and other focus scrolls
// must stop below the sticky top bar. Both rules share one root token with
// the element they clear, so a change to one size moves the other.
import { readFileSync } from 'node:fs';
import postcss, { type AtRule, type Rule } from 'postcss';
import { expect, test } from 'vitest';

const css = postcss.parse(readFileSync(new URL('../../src/ui/styles.css', import.meta.url), 'utf8'));
const media = (rule: Rule) => rule.parent?.type === 'atrule' && (rule.parent as AtRule).name === 'media' ? (rule.parent as AtRule).params : '';
function decls(selector: string, property: string) {
  const out: { value: string; media: string }[] = [];
  css.walkRules(rule => {
    if (rule.selectors.includes(selector)) rule.walkDecls(property, d => { out.push({ value: d.value, media: media(rule) }); });
  });
  return out;
}
const px = (value: string | undefined) => Number(/^(\d+(?:\.\d+)?)px$/.exec(value ?? '')?.[1] ?? NaN);

test('the html scroll padding clears the sticky top bar using its height token (#331)', () => {
  const height = decls(':root', '--topbar-height');
  expect(height.filter(d => d.media === '')).toHaveLength(1);
  // The single-row bar is about 69 px tall: 10 px padding twice, a 48 px connection badge and a 1 px border.
  expect(px(height[0]!.value)).toBeGreaterThanOrEqual(72);
  expect(decls('html', 'scroll-padding-top')).toEqual([{ value: 'var(--topbar-height)', media: '' }]);
  // The heading focus lands on (UI-12) uses the same clearance.
  expect(decls('.main h1', 'scroll-margin-top')).toEqual([{ value: 'var(--topbar-height)', media: '' }]);
});

test('the Feedback tab width is a root token and every narrow tab width is matched by content padding (#346)', () => {
  const widths = decls(':root', '--feedback-tab-width');
  expect(widths.filter(d => d.media === '').map(d => px(d.value))).toEqual([40]);
  const narrow = widths.filter(d => d.media !== '');
  expect(narrow.map(d => [d.media, px(d.value)])).toEqual([['(max-width: 860px)', 28]]);
  // No literal width anywhere on the tab: the padding below would drift from it.
  expect(decls('.feedback-tab', 'width')).toEqual([{ value: 'var(--feedback-tab-width)', media: '' }]);
  for (const selector of ['.main', '.footer']) {
    const padding = decls(selector, 'padding-right').filter(d => d.media === '(max-width: 860px)');
    expect(padding.map(d => d.value), selector).toEqual(['calc(var(--feedback-tab-width) + 4px)']);
  }
});

test('the narrow padding comes after every other padding on the main content and footer, so it wins', () => {
  const order: string[] = [];
  css.walkRules(rule => {
    for (const selector of ['.main', '.footer']) {
      if (!rule.selectors.includes(selector)) continue;
      rule.walkDecls(/^padding(-right)?$/, d => { order.push(`${selector} ${d.prop} ${d.value} @${media(rule)}`); });
    }
  });
  for (const selector of ['.main', '.footer']) {
    const own = order.filter(line => line.startsWith(selector + ' '));
    expect(own.at(-1), selector).toBe(`${selector} padding-right calc(var(--feedback-tab-width) + 4px) @(max-width: 860px)`);
  }
});
