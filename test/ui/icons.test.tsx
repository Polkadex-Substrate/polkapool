// @vitest-environment happy-dom
// The token marks are neutral initials: no lookalike of a third-party logo.

import { afterEach, describe, expect, test } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { TokenIcon } from '../../src/ui/icons.tsx';

afterEach(cleanup);

describe('TokenIcon', () => {
  test('the USDT mark is a plain "T": two straight strokes, no curves, not the issuer\'s colour', () => {
    const { container } = render(<TokenIcon asset="USDT" />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    const paths = Array.from(svg.querySelectorAll('path'));
    expect(paths).toHaveLength(1);
    expect(paths[0]!.getAttribute('d')).toMatch(/^M[\d. ]+h[\d. -]+M[\d. ]+v[\d. ]+$/); // moves and straight lines only
    expect(svg.innerHTML.toLowerCase()).not.toContain('#139a72');
  });
  test('both marks render and differ', () => {
    const a = render(<TokenIcon asset="PDEX" />).container.innerHTML;
    const b = render(<TokenIcon asset="USDT" />).container.innerHTML;
    expect(a).not.toBe(b);
  });
});
