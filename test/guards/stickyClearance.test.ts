// Issue #346: at narrow widths the fixed Feedback tab sits over the page
// gutter: at the right edge's middle from 860 px down, and at the bottom right
// from 520 px down. Page-wide right padding narrowed the Swap card below the
// widths its 320 px layouts need (amount and token on one row), so only the
// rows that reach the gutter reserve the tab: the footer, the Swap mode
// buttons and the Buy PDEX and Sell PDEX choices. Activity's title row wraps so Export and Import never run past the
// card into the tab at doubled text. The rules share one root token with the
// tab, so a change to the tab's width moves the room too. (#331 is in #334.)
import { readFileSync } from 'node:fs';
import postcss, { type AtRule, type Rule } from 'postcss';
import { expect, test } from 'vitest';

const css = postcss.parse(readFileSync(new URL('../../src/ui/styles.css', import.meta.url), 'utf8'));
const media = (rule: Rule) => rule.parent?.type === 'atrule' && (rule.parent as AtRule).name === 'media' ? (rule.parent as AtRule).params : '';
function decls(selector: string, property: string | RegExp) {
  const out: { prop: string; value: string; media: string }[] = [];
  css.walkRules(rule => {
    if (rule.selectors.includes(selector)) rule.walkDecls(property as string, d => { out.push({ prop: d.prop, value: d.value, media: media(rule) }); });
  });
  return out;
}
const px = (value: string | undefined) => Number(/^(\d+(?:\.\d+)?)px$/.exec(value ?? '')?.[1] ?? NaN);

test('the Feedback tab width is a root token used by the tab (#346)', () => {
  const widths = decls(':root', '--feedback-tab-width');
  expect(widths.filter(d => d.media === '').map(d => px(d.value))).toEqual([40]);
  const narrow = widths.filter(d => d.media !== '');
  expect(narrow.map(d => [d.media, px(d.value)])).toEqual([['(max-width: 860px)', 28]]);
  // No literal width anywhere on the tab: the room reserved below would drift from it.
  expect(decls('.feedback-tab', 'width').map(d => [d.value, d.media])).toEqual([['var(--feedback-tab-width)', '']]);
});

test('the main content keeps its 16 px gutter, so 320 px card layouts keep their width (#346)', () => {
  const main = decls('.main', /^padding/);
  expect(main.map(d => [d.prop, d.value, d.media])).toEqual([
    ['padding', '40px 16px 48px', ''],
    ['padding', '16px 16px 32px', '(max-width: 960px)'],
  ]);
});

test('the footer and the Swap mode buttons reserve the tab width plus a focus ring at 860 px and below (#346)', () => {
  // The footer spans the page: tab width plus 4 px of right padding.
  expect(decls('.footer', 'padding-right').map(d => [d.value, d.media]))
    .toEqual([['calc(var(--feedback-tab-width) + 4px)', '(max-width: 860px)']]);
  // The mode buttons sit in the main content, already 16 px in: 16 px + (tab - 12 px) = tab + 4 px.
  expect(decls('.move-tabs', 'padding-right').map(d => [d.value, d.media]))
    .toEqual([['calc(var(--feedback-tab-width) - 12px)', '(max-width: 860px)']]);
  // The Buy PDEX and Sell PDEX choices reach the gutter too (#536).
  expect(decls('.guided-routes', 'padding-right').map(d => [d.value, d.media]))
    .toEqual([['calc(var(--feedback-tab-width) - 12px)', '(max-width: 860px)']]);
});

test('the footer padding comes after its other padding, so it wins (#346)', () => {
  const own: string[] = [];
  css.walkRules(rule => {
    if (rule.selectors.includes('.footer')) rule.walkDecls(/^padding(-right)?$/, d => { own.push(`${d.prop} ${d.value} @${media(rule)}`); });
  });
  expect(own.at(-1)).toBe('padding-right calc(var(--feedback-tab-width) + 4px) @(max-width: 860px)');
});

test('a card title row with a toolbar wraps, so Export and Import stay inside the Activity card (#346)', () => {
  expect(decls('.card-head:has(> .toolbar)', 'flex-wrap').map(d => [d.value, d.media])).toEqual([['wrap', '']]);
});
