// The sticky top bar covers the top of the window (#331, #333). Measure it, and keep --sticky-top on the root
// element at that height so the stylesheet's scroll-padding-top makes every browser focus scroll (Tab,
// Shift+Tab, focus(), scrollIntoView) leave room for it. Import-free of React so the rules can be tested alone.

/** The height the top bar covers at the top of the window: its height while sticky, 0 when it scrolls with the page. */
export function stickyTopHeight(): number {
  const bar = document.querySelector('.topbar');
  return bar && getComputedStyle(bar).position === 'sticky' ? bar.getBoundingClientRect().height : 0;
}

/**
 * Keep --sticky-top current: when the bar changes size, when the window resizes (media queries switch the bar
 * between sticky and scrolling with the page), and before each key press, since a page can switch the bar
 * without a resize and a Tab scrolls right after its keydown. `bar` is the top bar to watch. Returns the cleanup.
 */
export function trackStickyTop(bar: Element): () => void {
  const root = document.documentElement;
  const update = (): void => { root.style.setProperty('--sticky-top', `${stickyTopHeight()}px`); };
  update();
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
  observer?.observe(bar);
  window.addEventListener('resize', update);
  document.addEventListener('keydown', update, true);
  return () => {
    observer?.disconnect();
    window.removeEventListener('resize', update);
    document.removeEventListener('keydown', update, true);
    root.style.removeProperty('--sticky-top');
  };
}

/** Focus a container and bring its start into view just below the top bar (the skip link and Try again). */
export function focusStart(el: HTMLElement): void {
  el.focus({ preventScroll: true });
  window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - stickyTopHeight(), behavior: 'instant' });
}
