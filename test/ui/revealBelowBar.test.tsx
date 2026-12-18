// @vitest-environment happy-dom
// #333 without root scroll padding (see test/guards/stickyTopCss.test.ts): when focus lands on a control that the
// sticky top bar covers, the page scrolls just enough to show it below the bar, after the browser's own focus
// scroll. A control inside the bar, a control already below it, and a bar that scrolls with the page move
// nothing. happy-dom does not lay pages out, so boxes and the bar's position are stubbed.
import { afterEach, expect, test, vi } from 'vitest';
import * as stickyTop from '../../src/ui/stickyTop.ts';

type Reveal = (el: Element) => void;
type Track = (bar: Element) => () => void;
const reveal = (el: Element) => (stickyTop as unknown as { revealBelowBar?: Reveal }).revealBelowBar?.(el);

afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });

function page(position: string, controlTop: number) {
  document.body.innerHTML = '<header class="topbar"><button id="inside">Wallet</button></header><main><button id="outside">Swap</button></main>';
  const bar = document.querySelector<HTMLElement>('.topbar')!;
  const real = window.getComputedStyle;
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) =>
    (el as HTMLElement).classList?.contains('topbar') ? ({ position } as CSSStyleDeclaration) : real(el));
  bar.getBoundingClientRect = () => ({ top: 0, bottom: 69, height: 69 }) as DOMRect;
  const inside = document.getElementById('inside')!, outside = document.getElementById('outside')!;
  inside.getBoundingClientRect = () => ({ top: 18, bottom: 50, height: 32 }) as DOMRect;
  outside.getBoundingClientRect = () => ({ top: controlTop, bottom: controlTop + 40, height: 40 }) as DOMRect;
  const scrollBy = vi.fn();
  vi.stubGlobal('scrollBy', scrollBy);
  window.scrollBy = scrollBy as typeof window.scrollBy;
  return { bar, inside, outside, scrollBy };
}

test('stickyTop exports revealBelowBar', () => {
  expect(typeof (stickyTop as Record<string, unknown>).revealBelowBar).toBe('function');
});

test('a control the sticky bar covers is scrolled to just below it', () => {
  const { outside, scrollBy } = page('sticky', 20);
  reveal(outside);
  expect(scrollBy).toHaveBeenCalledTimes(1);
  expect(scrollBy).toHaveBeenCalledWith({ top: 20 - 69 - 8, behavior: 'instant' });
});

test('a control already below the bar does not move the page', () => {
  const { outside, scrollBy } = page('sticky', 200);
  reveal(outside);
  expect(scrollBy).not.toHaveBeenCalled();
});

test('a control inside the bar does not move the page', () => {
  const { inside, scrollBy } = page('sticky', 20);
  reveal(inside);
  expect(scrollBy).not.toHaveBeenCalled();
});

test('a bar that scrolls with the page covers nothing', () => {
  const { outside, scrollBy } = page('relative', 20);
  reveal(outside);
  expect(scrollBy).not.toHaveBeenCalled();
});

test('focus landing under the bar is revealed after the browser has scrolled, and not after cleanup', async () => {
  const { bar, outside, scrollBy } = page('sticky', 20);
  const track = (stickyTop as unknown as { trackStickyTop: Track }).trackStickyTop;
  const stop = track(bar);
  outside.focus();
  expect(scrollBy).not.toHaveBeenCalled(); // the browser's own scroll comes first
  await new Promise(r => setTimeout(r, 0));
  expect(scrollBy).toHaveBeenCalledWith({ top: 20 - 69 - 8, behavior: 'instant' });
  stop();
  scrollBy.mockClear();
  outside.blur();
  outside.focus();
  await new Promise(r => setTimeout(r, 0));
  expect(scrollBy).not.toHaveBeenCalled();
});
