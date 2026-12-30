import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { expect, test } from 'vitest';

const css = readFileSync(new URL('../../src/ui/styles.css', import.meta.url), 'utf8');
const tokens = {
  accent: '#e6007a', focus: '#e6007a', glow: 'rgba(230,0,122,0.2)', disabled: '#77777d',
  violet: '#6745d2', 'violet-soft': 'rgba(103,69,210,0.18)', 'violet-border': 'rgba(103,69,210,0.5)',
  success: '#0ca564', 'success-figure': '#00e676', 'success-soft': 'rgba(12,165,100,0.12)',
  warning: '#ffa500', 'warning-soft': 'rgba(255,165,0,0.12)', 'warning-border': 'rgba(255,165,0,0.4)',
  blue: '#148fe8', 'blue-soft': 'rgba(20,143,232,0.16)', 'blue-border': 'rgba(20,143,232,0.45)',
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
    if (d.prop.startsWith('--') && !(d.parent?.type === 'rule' && d.parent.selector === ':root')) bad.push('local override');
    let value = d.value.toLowerCase();
    for (let depth = 0; depth < values.size && value.includes('var('); depth++) {
      const next = value.replace(/var\((--[\w-]+)\)/g, (_, key: string) => values.get(key) ?? 'unknown');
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
    if (/^(?:color|background(?:-color|-image)?|caret-color|accent-color|text-decoration-color|fill|stroke|(?:border|outline)(?:-[\w-]+)?|(?:box|text)-shadow)$/.test(d.prop)) {
      const unknown = rest.replace(/-?\b[.\d]+(?:px|rem|em|%|vh|vw)?|\b(?:none|inherit|inset|solid|dashed|dotted|transparent|currentcolor|auto|initial|unset|calc|var)\b/g, '');
      if (/[a-z]/.test(unknown)) bad.push(d.toString());
    }
    if (/gradient\(/.test(value) && paints.includes(tokens.accent) && paints.includes(tokens.violet)) bad.push('brand gradient');
    // The logo's "Polka" is the one pink text (#479): 19 px bold, checked in icons.test.tsx.
    const logo = d.parent?.type === 'rule' && d.parent.selector === '.brand-first' && d.prop === 'color' && d.value === 'var(--accent)';
    if (!logo && ['color', '-webkit-text-fill-color'].includes(d.prop)) {
      const icon = d.parent?.type === 'rule' && ['.step-done .step-dot', '.step-error .step-dot'].includes(d.parent.selector);
      const audited = /^var\(--(text|text-2|text-3|on-accent|success|success-figure|warning|blue|danger)\)$/;
      if (!['inherit', 'currentcolor'].includes(value) && !(icon && d.value === 'var(--bg)') && !audited.test(d.value)) bad.push(d.toString());
      if (paints.some(c => c === tokens.violet || c === tokens.disabled || c === tokens.accent)) bad.push('unsafe text');
      if (paints.includes(tokens.blue) && d.parent?.type === 'rule') {
        d.parent.walkDecls(/^background/, bg => { if (bg.value.includes('blue-soft')) bad.push('blue on tint'); });
      }
    }
  });
  return bad;
}

test('all six colour roles and their text, washes and borders are exact root tokens', () => {
  for (const [key, value] of Object.entries(tokens)) expect(clean(root.get('--' + key) ?? ''), key).toBe(value);
});

test('every text token meets 4.5:1 against the surface', () => {
  for (const name of ['text', 'text-2', 'text-3', 'on-accent', 'success', 'success-figure', 'warning', 'blue', 'danger']) {
    const ratio = (luminance(root.get('--' + name) ?? '') + 0.05) / (luminance(root.get('--surface')!) + 0.05);
    expect(ratio, name).toBeGreaterThanOrEqual(4.5);
  }
});

test('all paints use the palette without brand gradients or unsafe text colours', () => {
  expect(violations(css)).toEqual([]);
});

test.each(['color:#6745d2', 'color:var(--disabled)', 'color:var(--accent)', 'color:var(--panel)', 'color:rgba(255,255,255,0.05)',
  'color:var(--blue);background:var(--blue-soft)', 'background-image:linear-gradient(red,lime)', 'caret-color:gold',
  '--text:#6745d2', '-webkit-text-fill-color:var(--accent)', 'color:var(--missing)', 'color:#a48fe4', 'color:var(--alias)', 'background:tomato', 'color:hsl(10 40% 70%)',
  'box-shadow:0 0 1px rgba(9,9,231,0.1)', 'background-image:linear-gradient(var(--accent),var(--violet))'])(
  'reject a planted violation, %s', decl => {
    expect(violations(':root { --blue:#148fe8; --blue-soft:rgba(20,143,232,0.16); --disabled:#77777d; --alias:var(--violet); --accent:#e6007a; --violet:#6745d2 } a{' + decl + '}')).not.toEqual([]);
  },
);

test('state, guidance, current selection and secondary controls use distinct roles', () => {
  expect(css).toMatch(/\.move-steps \[aria-current="step"\] \{[^}]*border-left: 2px solid/);
  expect(css).toMatch(/\.note-warn \{[^}]*box-shadow: none/);
  expect(css).not.toContain('#swap-fee-note');
  const parsed = postcss.parse(css);
  for (const [selector, property, token] of [
    ['.text-warning', 'color', 'warning'], ['.note-error', 'color', 'danger'], ['.note-warn', 'color', 'warning'],
    ['.btn-accent:disabled', 'border-color', 'disabled'], ['.btn-cta:disabled', 'border-color', 'disabled'],
    ['.swap-workspace .flip[aria-disabled="true"]', 'border-color', 'disabled'],
    ['.local-token .token-chip:disabled', 'border-color', 'disabled'],
    ['.move-direction select:disabled + .move-direction-value', 'border-color', 'disabled'],
    ['.tone-neutral .step-error .step-dot', 'background', 'panel'], ['.tone-neutral .step-error .step-dot', 'border-color', 'border-strong'],
    ['.tone-neutral .step-error .step-label', 'color', 'text-2'], ['.sev-confirm', 'color', 'warning'],
    ['.tone-success .positive-figure', 'color', 'success-figure'],
    ['.btn-cta', 'background', 'accent'], ['.seg input:checked + span', 'background', 'violet-soft'],
    ['.route-entries input', 'accent-color', 'violet'], ['.route-entries label:has(:checked)', 'background', 'violet-soft'],
    ['.route-entries label:has(:checked)', 'border-color', 'violet-border'], ['.route-entries label:has(:disabled)', 'border-color', 'disabled'],
    ['.move-tabs [aria-pressed="true"]', 'border-color', 'violet-border'], ['.step-active .step-dot', 'border-color', 'violet'],
    ['.move-steps [aria-current="step"]', 'border-color', 'violet'], ['.badge-tone.tone-progress', 'color', 'warning'],
    ['.amount-input.updating', 'color', 'warning'], ['.note', 'background', 'blue-soft'], ['.feedback-tab', 'background', 'violet'],
    ['.app-quiet-feedback .feedback-tab', 'color', 'text'],
    ['.feedback-tab:hover', 'background', 'violet-hover'], ['.feedback-tab:active', 'background', 'violet-pressed'],
    ['.feedback-tab:focus-visible', 'outline-color', 'on-accent'],
    ['.feedback-field .muted', 'color', 'text-2'], ['.feedback-check .muted', 'color', 'text-2'], ['.faucet-intro', 'color', 'text-2'],
    ['.pool-notes .muted', 'color', 'text-2'], ['.guide-steps', 'color', 'text-2'], ['.amount-hint', 'color', 'text-2'],
    ['.network-connection-ok .network-state', 'color', 'text'], ['.network-connection-ok .connection-dot', 'background', 'success'],
    ['.faucet-receipt', 'color', 'warning'],
    ['.move-state[data-state="delivered"]', 'color', 'success'], ['.move-state[data-state="failed"]', 'color', 'danger'],
  ] as const) {
    let value: string | undefined;
    parsed.walkRules(rule => {
      if (rule.selectors.includes(selector)) rule.walkDecls(property, d => { value = d.value; });
    });
    expect(value, selector).toBe('var(--' + token + ')');
  }
});

// Review of #260: blue text marks links only; ordinary and helper text stays neutral.
// Green marks state, never a link, so the connected header link keeps a green dot and plain text.
test('blue text is kept for links and green text stays off links', () => {
  const blue: string[] = [], greenOnLink: string[] = [];
  postcss.parse(css).walkDecls('color', d => {
    if (d.parent?.type !== 'rule') return;
    const rule = d.parent;
    if (d.value === 'var(--blue)') blue.push(...rule.selectors.filter(sel => !/\blink\b/.test(sel)));
    if (d.value === 'var(--success)') greenOnLink.push(...rule.selectors.filter(sel => /network-connection|\blink\b/.test(sel)));
  });
  expect(blue).toEqual([]);
  expect(greenOnLink).toEqual([]);
});


test('trade workspace card titles keep the shared card-title size', () => {
  const rules: string[] = [];
  postcss.parse(css).walkRules(rule => {
    if (rule.selector.includes('.trade-workspace .card-title')) rules.push(rule.selector);
  });
  expect(rules).toEqual([]);
});
