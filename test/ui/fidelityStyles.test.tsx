// @vitest-environment happy-dom
// Sprint 4 fidelity O1, O2, N1: the secondary button is a real button, the page has one pink action, the upgrade note sits under the mode buttons.
import { afterEach, expect, test } from 'vitest';
import { cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { mountApp, settle } from '../helpers/mountApp.tsx';

afterEach(cleanup);
const css = readFileSync('src/ui/styles.css', 'utf8');
const rule = (selector: string): string | null => {
  const i = css.indexOf(`${selector} {`); if (i < 0) return null;
  return css.slice(i, css.indexOf('}', i) + 1).replace(/\s+/g, ' ');
};
test('O1: secondary controls and selection use violet, hover leaves disabled controls alone', () => {
  expect(rule('.btn-secondary')).toBe('.btn-secondary { background: var(--surface-2); border-color: var(--violet-border); color: var(--text); }');
  expect(rule('.btn-secondary:hover:not(:disabled):not([aria-disabled="true"])')).toBe('.btn-secondary:hover:not(:disabled):not([aria-disabled="true"]) { background: var(--violet-soft); color: var(--text); }');
  expect(css).toContain('.move-tabs [aria-pressed="true"] { border-color: var(--violet-border); background: var(--violet-soft); color: var(--text); box-shadow: inset 0 0 0 2px var(--violet); }');
});
test('N1: the upgrade note under the mode buttons takes a whole line', () => {
  expect(rule('.move-tabs > p')).toBe('.move-tabs > p { flex-basis: 100%; margin: 0; }');
});
test('O2: the top bar wallet button is outlined, so the card carries the one pink action', async () => {
  const m = mountApp(); await settle(m);
  const button = document.querySelector('.topbar button[aria-expanded]') as HTMLElement;
  expect(button.className).toContain('btn-ghost'); expect(button.className).not.toContain('btn-accent');
});
test('Sprint 5 N4: the Activity copy status line keeps one line of height, so rows below do not jump when "Copied." clears', () => {
  expect(rule('.activity-copy-status')).toBe('.activity-copy-status { min-height: 1.5em; }');
  // one line of the existing 1.5 body line height, no new token; the width rule stays with the field
  expect(css).toContain('.activity-copy-status, .activity-copy-field { flex-basis: 100%; }');
});
