// @vitest-environment happy-dom
// Review of #352, run 615: opening the wallet menu on a scrolled Pool page at 1280x800 moved the page from 433 to
// 33 in CI. The menu panel sits in the sticky top bar, and opening it focuses its account list (focusListbox); with
// the root scroll padding of #333 that focus scrolled the page. A list inside the sticky bar is always in view, so
// focusing it must not scroll; a list outside the bar (the bridge token picker) may scroll as usual. happy-dom does
// not lay pages out, so the bar's position is stubbed.
import { afterEach, expect, test, vi } from 'vitest';
import { focusListbox } from '../../src/ui/Listbox.tsx';

afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });

const LIST = '<ul role="listbox"><li><button role="option" tabindex="0">Alice</button></li></ul>';

function page(position: string, where: 'bar' | 'main') {
  document.body.innerHTML = where === 'bar'
    ? `<header class="topbar"><div id="root">${LIST}</div></header><main></main>`
    : `<header class="topbar"></header><main><div id="root">${LIST}</div></main>`;
  const real = window.getComputedStyle;
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) =>
    (el as HTMLElement).classList?.contains('topbar') ? ({ position } as CSSStyleDeclaration) : real(el));
  const option = document.querySelector<HTMLElement>('[role="option"]')!;
  return { root: document.getElementById('root')!, option, focus: vi.spyOn(option, 'focus') };
}

test('a list inside the sticky bar is focused without a scroll', () => {
  const { root, option, focus } = page('sticky', 'bar');
  expect(focusListbox(root)).toBe(true);
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  expect(document.activeElement).toBe(option);
});

test('when the bar scrolls with the page, focusing its list may scroll as usual', () => {
  const { root, focus } = page('relative', 'bar');
  expect(focusListbox(root)).toBe(true);
  expect(focus).toHaveBeenCalledWith({ preventScroll: false });
});

test('a list outside the bar may scroll as usual', () => {
  const { root, focus } = page('sticky', 'main');
  expect(focusListbox(root)).toBe(true);
  expect(focus).toHaveBeenCalledWith({ preventScroll: false });
});

test('no list: nothing is focused and the caller is told', () => {
  document.body.innerHTML = '<header class="topbar"><div id="root"><button>Close</button></div></header>';
  expect(focusListbox(document.getElementById('root')!)).toBe(false);
});
