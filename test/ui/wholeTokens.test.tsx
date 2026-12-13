// @vitest-environment happy-dom
// Large text on a phone: a figure wider than its line breaks inside the number, never inside the token name.
// amountText joins the two with U+00A0; wholeTokens puts each name after one in a span that never wraps.
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { wholeTokens } from '../../src/ui/wholeTokens.tsx';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const names = (e: Element) => Array.from(e.querySelectorAll('span.token-symbol')).map((s) => s.textContent);

test('each token name after a no-break space sits in its own span, and the text reads as before', () => {
  const text = '19,999.999999\u00a0PDEX and 9,999.999999\u00a0tUSDT';
  const { container } = render(<p>{wholeTokens(text)}</p>);
  expect(container.textContent).toBe(text);
  expect(names(container)).toEqual(['PDEX', 'tUSDT']);
});

test('text with no figure stays one text', () => {
  const { container } = render(<p>{wholeTokens('Updating')}</p>);
  expect(container.innerHTML).toBe('<p>Updating</p>');
});

test('a token name after an ordinary space stays plain text', () => {
  const { container } = render(<p>{wholeTokens('Selling 10 PDEX moves the price by 0.5%')}</p>);
  expect(container.innerHTML).toBe('<p>Selling 10 PDEX moves the price by 0.5%</p>');
});

test('two figures among ordinary words: only each name after a no-break space gets a span, and a bracket stays with its name', () => {
  const text = '1 PDEX = 0.179196\u00a0tUSDT and a fee of 0.3% (0.003\u00a0PDEX)';
  const { container } = render(<p>{wholeTokens(text)}</p>);
  expect(container.textContent).toBe(text);
  expect(names(container)).toEqual(['tUSDT', 'PDEX)']);
});

test('a token name span never wraps', () => {
  expect(readFileSync('src/ui/styles.css', 'utf8')).toContain('.token-symbol { white-space: nowrap; }');
});

test('review figures preserve the exact grouped digits, fee punctuation and both currencies', async () => {
  const { reviewFigures } = await import('../../src/ui/wholeTokens.tsx');
  const text = '0.3% (0.003\u00a0PDEX) and 12,345.678901\u00a0tUSDT';
  const { container } = render(<div>{reviewFigures(text)}</div>);
  expect(container.textContent).toBe(text);
  expect(Array.from(container.querySelectorAll('.review-number'), e => e.textContent)).toEqual(['0.3', '0.003', '12,345.678901']);
  expect(names(container)).toEqual(['PDEX)', 'tUSDT']);
});
test('a long share count can be read by keyboard without adding stops for short figures', async () => {
  const { reviewFigures } = await import('../../src/ui/wholeTokens.tsx');
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValueOnce(480);
  const text = '340,282,366,920,938,463,463,374,607,431,768,211,455 pool shares';
  const { container } = render(<div>{reviewFigures(text)}</div>);
  const digits = container.querySelector<HTMLElement>('.review-number')!;
  expect(digits.textContent).toBe(text.split(' ')[0]);
  expect(digits.tabIndex).toBe(0);
  digits.focus(); expect(document.activeElement).toBe(digits);
  expect(container.textContent).toBe(text);
  cleanup();
  const small = render(<div>{reviewFigures('10\u00a0PDEX')}</div>);
  expect(small.container.querySelector('[tabindex="0"]')).toBeNull();
});
test('review layouts reserve the full row for long amounts and release the header on short screens', () => {
  const css = readFileSync('src/ui/styles.css', 'utf8');
  expect(css).toMatch(/\.review-number\s*\{[^}]*white-space:\s*nowrap/);
  expect(css).toMatch(/\.sheet \.kv > div\s*\{[^}]*flex-wrap:\s*wrap/);
  expect(css).toMatch(/@media [^{]*max-height:[^{]*\{\s*\.topbar\s*\{[^}]*position:\s*relative/);
});

test('a short number that overflows after a resize becomes keyboard accessible until it fits', async () => {
  const { reviewFigures } = await import('../../src/ui/wholeTokens.tsx');
  let resize!: () => void;
  const disconnect = vi.fn();
  vi.stubGlobal('ResizeObserver', class {
    constructor(fn: () => void) { resize = fn; }
    observe() {}
    disconnect = disconnect;
  });
  const { container, unmount } = render(<div>{reviewFigures('10.123456')}</div>);
  const el = container.querySelector<HTMLElement>('.review-number')!;
  expect(el.hasAttribute('tabindex')).toBe(false);
  Object.defineProperty(el, 'scrollWidth', { value: 235 });
  resize(); expect(el.tabIndex).toBe(0);
  Object.defineProperty(el, 'clientWidth', { value: 235 });
  resize(); expect(el.hasAttribute('tabindex')).toBe(false);
  unmount(); expect(disconnect).toHaveBeenCalled();
});

test('without ResizeObserver the keyboard fallback follows window resizing', async () => {
  const { reviewFigures } = await import('../../src/ui/wholeTokens.tsx');
  vi.stubGlobal('ResizeObserver', undefined);
  const { container, unmount } = render(<div>{reviewFigures('10.123456')}</div>);
  const el = container.querySelector<HTMLElement>('.review-number')!;
  Object.defineProperty(el, 'scrollWidth', { value: 235 });
  window.dispatchEvent(new Event('resize')); expect(el.tabIndex).toBe(0);
  unmount();
  Object.defineProperty(el, 'clientWidth', { value: 235 });
  window.dispatchEvent(new Event('resize')); expect(el.tabIndex).toBe(0);
});

test('Pool position rows have their own wrapping and width limits outside the review sheet', () => {
  const css = readFileSync('src/ui/styles.css', 'utf8');
  expect(css).toMatch(/^\.pool-position \.kv\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/m);
  expect(css).toMatch(/^\.pool-position \.kv > div\s*\{[^}]*flex-wrap:\s*wrap/m);
  expect(css).toMatch(/^\.pool-position \.kv dd\s*\{[^}]*max-width:\s*100%/m);
});
