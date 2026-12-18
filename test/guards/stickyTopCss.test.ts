// #333: the browser's own focus scroll (Tab, Shift+Tab, focus(), scrollIntoView) leaves room for the sticky
// top bar through scroll-padding-top on the root, from the measured --sticky-top. A fixed heading margin
// (80 px) cleared the one-row bar (69 px) but not the two-row bar (127 px), so none remains.
import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { expect, test } from 'vitest';

const sheet = postcss.parse(readFileSync(new URL('../../src/ui/styles.css', import.meta.url), 'utf8'));

test('the root scroll padding follows the measured top bar', () => {
  const padding: string[] = [];
  sheet.walkRules(rule => {
    if (rule.selectors.includes('html')) rule.walkDecls('scroll-padding-top', d => { padding.push(d.value); });
  });
  expect(padding).toHaveLength(1);
  expect(padding[0]).toMatch(/var\(--sticky-top,\s*0(px)?\)/);
});

test('no heading keeps a fixed scroll margin for the top bar', () => {
  const margins: string[] = [];
  sheet.walkDecls(/^scroll-margin(-top|-block)?$/, d => {
    const rule = d.parent as postcss.Rule;
    if (/\bh[1-6]\b/.test(rule.selector ?? '')) margins.push(`${rule.selector} { ${d.prop}: ${d.value} }`);
  });
  expect(margins).toEqual([]);
});
