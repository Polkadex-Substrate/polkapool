import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const css = readFileSync(new URL('../../src/ui/styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (selector: string) => css.match(new RegExp(`^${selector.replaceAll('.', '\\.')} \\{([^}]+)\\}`, 'm'))![1]!;
const transition = (body: string) => body.match(/(?:^|;)\s*transition:\s*([^;]+)/)?.[1];
const token = (name: string) => css.match(new RegExp(`--${name}: (#[0-9a-f]{6});`))![1]!;
function luminance(hex: string) {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
}
function contrast(a: string, b: string) {
  const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

test('primary action colors change immediately when enabled, without interpolating through inaccessible text colors', () => {
  // PR #35 Chromium measured #fefefe on #e6007a at 4.48:1 during the
  // disabled-to-enabled color transition, despite compliant end colors.
  expect(contrast('#fefefe', token('accent'))).toBeLessThan(4.5);
  expect(transition(rule('.btn-cta')) ?? transition(rule('.btn'))).toBe('none');
});

test('primary action resting, hover and disabled text colors meet the normal-text AA threshold', () => {
  for (const [fg, bg] of [['on-accent', 'accent'], ['on-accent', 'accent-hover'], ['text-3', 'panel']]) {
    expect(contrast(token(fg!), token(bg!))).toBeGreaterThanOrEqual(4.5);
  }
});

test('the action behind wallet refresh uses a readable secondary surface', () => {
  const selector = 'body:has(.wallet-panel .wallet-refresh) main :is(.btn-cta:enabled:not(.btn-danger), .btn-accent:not(:disabled):not([aria-disabled="true"]))';
  const style = css.split(selector + ' {')[1]?.split('}')[0];
  expect(style).toContain('background: var(--surface-2)');
  expect(style).toContain('color: var(--text)');
  expect(contrast(token('text'), token('surface-2'))).toBeGreaterThanOrEqual(4.5);
});

test('amounts show focus on the card without the global glow around the number', () => {
  const field = rule('.amount-input:focus-visible');
  expect(field).toContain('outline: none');
  expect(field).toContain('box-shadow: none');
  expect(rule('.token-panel:focus-within')).toContain('border-color: var(--focus)');
  for (const background of ['panel', 'surface']) {
    expect(contrast(token('focus'), token(background))).toBeGreaterThanOrEqual(3);
  }
});

test('forced colors keep the focus ring on the existing card edge when shadows disappear', () => {
  expect(css).toMatch(/@media \(forced-colors: active\)\s*\{\s*\.token-panel:focus-within \{ outline: 2px solid currentColor; outline-offset: -2px; \}/);
});
