// @vitest-environment happy-dom
// Review of #352: the root scroll padding (#333) made the browser scroll when focus went back to a control inside
// the sticky top bar (closing the wallet menu at scroll 433 moved the page by about 400 px in CI). A control in
// the sticky bar is always in view, so focus returning there must not scroll. happy-dom does not lay pages out,
// so the bar's position is stubbed.
import { afterEach, expect, test, vi } from 'vitest';
import * as stickyTop from '../../src/ui/stickyTop.ts';

afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });

function page(position: string) {
  document.body.innerHTML = '<header class="topbar"><button id="inside">Wallet</button></header><main><button id="outside">Swap</button></main>';
  const real = window.getComputedStyle;
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) =>
    (el as HTMLElement).classList?.contains('topbar') ? ({ position } as CSSStyleDeclaration) : real(el));
  const inside = document.getElementById('inside')!, outside = document.getElementById('outside')!;
  return { inside, outside, focusIn: vi.spyOn(inside, 'focus'), focusOut: vi.spyOn(outside, 'focus') };
}

test('stickyTop exports focusInBar', () => {
  expect(typeof (stickyTop as Record<string, unknown>).focusInBar).toBe('function');
});

test('a control inside the sticky bar is focused without a scroll', () => {
  const { inside, focusIn } = page('sticky');
  (stickyTop as unknown as { focusInBar?: (el: HTMLElement) => void }).focusInBar?.(inside);
  expect(focusIn).toHaveBeenCalledWith({ preventScroll: true });
  expect(document.activeElement).toBe(inside);
});

test('when the bar scrolls with the page, focus may scroll as usual', () => {
  const { inside, focusIn } = page('relative');
  (stickyTop as unknown as { focusInBar?: (el: HTMLElement) => void }).focusInBar?.(inside);
  expect(focusIn).toHaveBeenCalledWith({ preventScroll: false });
});

test('a control outside the bar may scroll as usual', () => {
  const { outside, focusOut } = page('sticky');
  (stickyTop as unknown as { focusInBar?: (el: HTMLElement) => void }).focusInBar?.(outside);
  expect(focusOut).toHaveBeenCalledWith({ preventScroll: false });
});

test('nothing to focus does nothing', () => {
  page('sticky');
  expect(() => (stickyTop as unknown as { focusInBar?: (el: HTMLElement | null) => void }).focusInBar?.(null)).not.toThrow();
});
