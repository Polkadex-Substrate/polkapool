// #333: focus that moves up the page lands below the sticky top bar. That was first done with scroll-padding-top
// on the root, but with root scroll padding Chrome scrolls the page by about 400 px whenever a control inside the
// sticky bar is brought into view (focusing it, or the pointer scroll before a click): measured on Pool at
// 1280x800, scroll 414 went to 13.5 (#352, CI run 617). So the root keeps no scroll padding, and src/ui/stickyTop.ts
// moves a focused control out from under the bar instead. A fixed heading margin (80 px) cleared the one-row bar
// (69 px) but not the two-row bar (127 px), so none remains.
import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { expect, test } from 'vitest';

const sheet = postcss.parse(readFileSync(new URL('../../src/ui/styles.css', import.meta.url), 'utf8'));

test('the root keeps no scroll padding, so a control inside the sticky bar never scrolls the page', () => {
  const padding: string[] = [];
  sheet.walkDecls(/^scroll-padding(-top|-block|-block-start)?$/, d => {
    const rule = d.parent as postcss.Rule;
    if (/(^|,)\s*(html|:root)\s*($|,)/.test(rule.selector ?? '')) padding.push(`${rule.selector} { ${d.prop}: ${d.value} }`);
  });
  expect(padding).toEqual([]);
});

test('no heading keeps a fixed scroll margin for the top bar', () => {
  const margins: string[] = [];
  sheet.walkDecls(/^scroll-margin(-top|-block)?$/, d => {
    const rule = d.parent as postcss.Rule;
    if (/\bh[1-6]\b/.test(rule.selector ?? '')) margins.push(`${rule.selector} { ${d.prop}: ${d.value} }`);
  });
  expect(margins).toEqual([]);
});

// #225. A phone action pinned to the bottom can hide an amount or its error.
// The browser cases also check the actual panel and warning bounds.
test('the Swap action scrolls with the amounts on phones', () => {
  const pinned: string[] = [];
  sheet.walkRules(rule => {
    if (!rule.selectors.some(selector => selector.endsWith('.cta-bar'))) return;
    rule.walkDecls('position', d => {
      if (['sticky', 'fixed', 'absolute'].includes(d.value)) pinned.push(rule.selector);
    });
  });
  expect(pinned).toEqual([]);
});
