// @vitest-environment happy-dom
// Large text on a phone: a figure wider than its line breaks inside the number, never inside the token name.
// amountText joins the two with U+00A0; wholeTokens puts each name after one in a span that never wraps.
import { afterEach, expect, test } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { wholeTokens } from '../../src/ui/wholeTokens.tsx';

afterEach(cleanup);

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
