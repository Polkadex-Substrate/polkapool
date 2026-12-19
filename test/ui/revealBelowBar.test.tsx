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

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = ''; });

function page(position: string, controlTop: number) {
  document.body.innerHTML = '<header class="topbar"><button id="inside">Wallet</button></header><main><button id="outside">Swap</button></main>';
  const bar = document.querySelector<HTMLElement>('.topbar')!;
  const real = window.getComputedStyle;
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) =>
    (el as HTMLElement).classList?.contains('topbar') ? ({ position } as CSSStyleDeclaration) : real(el));
  bar.getBoundingClientRect = () => ({ top: 0, bottom: 69, height: 69 }) as DOMRect;
  const inside = document.getElementById('inside')!, outside = document.getElementById('outside')!;
  inside.getBoundingClientRect = () => ({ top: 18, bottom: 50, height: 32 }) as DOMRect;
  outside.getBoundingClientRect = () => ({ left: 30, width: 50, top: controlTop, bottom: controlTop + 40, height: 40 }) as DOMRect;
  const hit = vi.spyOn(document, 'elementFromPoint').mockReturnValue(inside);
  const scrollBy = vi.fn();
  vi.stubGlobal('scrollBy', scrollBy);
  window.scrollBy = scrollBy as typeof window.scrollBy;
  return { bar, inside, outside, scrollBy, hit };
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
  await settle();
  expect(scrollBy).toHaveBeenCalledWith({ top: 20 - 69 - 8, behavior: 'instant' });
  stop();
  scrollBy.mockClear();
  outside.blur();
  outside.focus();
  await settle();
  expect(scrollBy).not.toHaveBeenCalled();
});

async function settle() {
  await new Promise(r => setTimeout(r, 0));
  await new Promise(r => setTimeout(r, 0));
}

test('a higher layer or a point outside the bar cannot trigger a reveal', () => {
  const { hit, outside, scrollBy } = page('sticky', 20);
  hit.mockReturnValueOnce(outside).mockReturnValueOnce(null);
  reveal(outside);
  reveal(outside);
  expect(hit).toHaveBeenCalledWith(55, 21);
  expect(scrollBy).not.toHaveBeenCalled();
});

test('defer past the browser scroll and drop stale focus or a pending reveal when pressing', async () => {
  const { bar, inside, outside, scrollBy } = page('sticky', 20);
  const stop = stickyTop.trackStickyTop(bar);
  try {
    outside.focus();
    await new Promise(r => setTimeout(r, 0));
    expect(scrollBy).not.toHaveBeenCalled();
    inside.focus();
    await settle();
    expect(scrollBy).not.toHaveBeenCalled();
    outside.focus();
    outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await settle();
    expect(scrollBy).not.toHaveBeenCalled();
  } finally { stop(); }
});

test.each(['pointerup', 'pointercancel', 'blur'])('ignore focus during a press and resume after %s', async end => {
  const { bar, outside, scrollBy } = page('sticky', 20);
  const stop = stickyTop.trackStickyTop(bar);
  try {
    outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    outside.focus();
    window.dispatchEvent(new Event(end));
    await settle();
    expect(scrollBy).not.toHaveBeenCalled();
    outside.blur(); outside.focus();
    await settle();
    expect(scrollBy).toHaveBeenCalledTimes(1);
  } finally { stop(); }
});

test('blurring before the second timer leaves the page still', async () => {
  const { bar, outside, scrollBy } = page('sticky', 20);
  const stop = stickyTop.trackStickyTop(bar);
  try {
    outside.focus();
    await new Promise(r => setTimeout(r, 0));
    outside.blur();
    await settle();
    expect(scrollBy).not.toHaveBeenCalled();
  } finally { stop(); }
});

test.each([
  [80, 55, 55], // Input is clear but its label is covered.
  [20, -10, -10], // Both are covered.
  [20, -2000, 20], // Prioritize the control if they cannot fit together.
])('reveal the field at %i with its label at %i when both fit', (top, labelTop, expected) => {
  const { outside, scrollBy } = page('sticky', top);
  const label = document.createElement('label');
  outside.replaceWith(label);
  label.append(outside);
  label.getBoundingClientRect = () => ({ top: labelTop, bottom: top + 40, height: top + 40 - labelTop }) as DOMRect;
  reveal(outside);
  expect(scrollBy).toHaveBeenCalledWith({ top: expected - 69 - 8, behavior: 'instant' });
});
