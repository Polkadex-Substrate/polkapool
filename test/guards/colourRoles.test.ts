import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { expect, test } from 'vitest';

const css = readFileSync(new URL('../../src/ui/styles.css', import.meta.url), 'utf8');
const tokens = {
  accent: '#e6007a', 'accent-text': '#ff5cad', focus: '#ff5cad',
  violet: '#6745d2', 'violet-text': '#a48fe4', 'violet-soft': 'rgba(103,69,210,0.18)', 'violet-border': 'rgba(103,69,210,0.5)',
  success: '#14f195', 'success-figure': '#00e676', 'success-soft': 'rgba(20,241,149,0.12)',
  warning: '#ffa500', 'warning-soft': 'rgba(255,165,0,0.12)', 'warning-border': 'rgba(255,165,0,0.4)',
  blue: '#148fe8', 'blue-text': '#4fabee', 'blue-soft': 'rgba(20,143,232,0.16)', 'blue-border': 'rgba(20,143,232,0.45)',
  danger: '#ff4d4d', 'danger-soft': 'rgba(255,77,77,0.12)', 'danger-border': 'rgba(255,77,77,0.45)',
};
const neutrals = ['#08080c', '#12121a', '#1b1b26', '#191923', '#23232f', '#a1a8b5', '#8a92a0', '#ffffff', '#040408', '#000000'];
const palette = new Set([...neutrals, ...Object.values(tokens).filter(v => v.startsWith('#'))]);
const clean = (value: string) => value.toLowerCase().replace(/\s/g, '');
function rootTokens(text: string) {
  const map = new Map<string, string>();
  postcss.parse(text).walkRules(':root', rule => {
    rule.walkDecls(/^--/, d => { map.set(d.prop, d.value.toLowerCase()); });
  });
  return map;
}
const root = rootTokens(css);
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

// Keep literal paints in the palette, including those inside shadows.
// CSS colour functions outside our hex and rgba notation require review.
function violations(text: string) {
  const values = rootTokens(text), bad: string[] = [];
  postcss.parse(text).walkDecls(d => {
    let value = d.value.toLowerCase();
    for (let depth = 0; depth < values.size && value.includes('var('); depth++) {
      const next = value.replace(/var\((--[\w-]+)\)/g, (_, key: string) => values.get(key) ?? '');
      if (next === value) break;
      value = next;
    }
    const paints: string[] = [];
    const rest = value.replace(/#[\da-f]+|rgba?\([^)]+\)/g, literal => {
      const parts = literal.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*[.\d]+)?\s*\)$/);
      const hex = parts ? '#' + parts.slice(1).map(n => Number(n).toString(16).padStart(2, '0')).join('') : literal;
      paints.push(hex);
      if (!palette.has(hex)) bad.push(literal);
      return '';
    });
    if (/\b(?:hsla?|hwb|oklch|oklab|lab|lch|color|color-mix)\(/.test(value)) bad.push(value);
    if (/^(?:color|background(?:-color)?|fill|stroke|(?:border|outline)(?:-[\w-]+)?|(?:box|text)-shadow)$/.test(d.prop)) {
      const unknown = rest.replace(/-?\b[.\d]+(?:px|rem|em|%|vh|vw)?|\b(?:none|inherit|inset|solid|dashed|dotted|transparent|currentcolor|auto|initial|unset|calc|var)\b/g, '');
      if (/[a-z]/.test(unknown)) bad.push(d.toString());
    }
    if (/(?:linear|radial)-gradient\(/.test(value) && paints.some(c => c === tokens.accent || c === tokens['accent-text'])
      && paints.some(c => c === tokens.violet || c === tokens['violet-text'])) bad.push('brand gradient');
    if (['color', '-webkit-text-fill-color'].includes(d.prop) && paints.some(c => c === tokens.violet || c === tokens.blue)) bad.push('raw text');
  });
  return bad;
}

test('all six colour roles and their text, washes and borders are exact root tokens', () => {
  for (const [key, value] of Object.entries(tokens)) expect(clean(root.get('--' + key) ?? ''), key).toBe(value);
});

test('every text token meets 4.5:1 against the surface', () => {
  for (const name of ['text', 'text-2', 'text-3', 'accent-text', 'violet-text', 'success', 'success-figure', 'warning', 'blue-text', 'danger']) {
    const ratio = (luminance(root.get('--' + name) ?? '') + 0.05) / (luminance(root.get('--surface')!) + 0.05);
    expect(ratio, name).toBeGreaterThanOrEqual(4.5);
  }
});

test('all paints use the palette without brand gradients or raw violet and blue text', () => {
  expect(violations(css)).toEqual([]);
});

test.each(['color:#6745d2', 'color:var(--blue)', 'color:var(--alias)', 'background:tomato', 'color:hsl(10 40% 70%)',
  'box-shadow:0 0 1px rgba(9,9,231,0.1)', 'background-image:linear-gradient(var(--accent),var(--violet))'])(
  'reject a planted violation, %s', decl => {
    expect(violations(':root { --blue:#148fe8; --alias:var(--blue); --accent:#e6007a; --violet:#6745d2 } a{' + decl + '}')).not.toEqual([]);
  },
);

test('state, guidance, current selection and secondary controls use distinct roles', () => {
  const parsed = postcss.parse(css);
  for (const [selector, property, token] of [
    ['.btn-cta', 'background', 'accent'], ['.seg input:checked + span', 'background', 'violet-soft'],
    ['.move-tabs [aria-pressed="true"]', 'border-color', 'violet-border'], ['.step-active .step-dot', 'border-color', 'violet-text'],
    ['.move-steps li::marker', 'color', 'violet-text'], ['.badge-tone.tone-progress', 'color', 'warning'],
    ['.amount-input.updating', 'color', 'warning'], ['.note', 'color', 'blue-text'], ['.feedback-tab', 'background', 'surface-2'],
    ['.feedback-field .muted', 'color', 'blue-text'], ['.faucet-receipt', 'color', 'warning'],
    ['.move-state[data-state="delivered"]', 'color', 'success'], ['.move-state[data-state="failed"]', 'color', 'danger'],
  ] as const) {
    let value: string | undefined;
    parsed.walkRules(rule => {
      if (rule.selectors.includes(selector)) rule.walkDecls(property, d => { value = d.value; });
    });
    expect(value, selector).toBe('var(--' + token + ')');
  }
});
