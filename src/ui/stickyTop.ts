// The sticky top bar covers the top of the window (#331, #333). Measure it, and keep --sticky-top on the root
// element at that height so the stylesheet's scroll-padding-top makes every browser focus scroll (Tab,
// Shift+Tab, focus(), scrollIntoView) leave room for it. Import-free of React so the rules can be tested alone.

/** The height the top bar covers at the top of the window: its height while sticky, 0 when it scrolls with the page. */
export function stickyTopHeight(): number {
  const bar = document.querySelector('.topbar');
  return bar && getComputedStyle(bar).position === 'sticky' ? bar.getBoundingClientRect().height : 0;
}

/** Measure the bar again and set --sticky-top (also called on each route change, since a page can switch the bar). */
export function updateStickyTop(): void {
  document.documentElement.style.setProperty('--sticky-top', `${stickyTopHeight()}px`);
}

/**
 * Keep --sticky-top current: when the bar changes size, when the window resizes (media queries switch the bar
 * between sticky and scrolling with the page), and before each key press, since a page can switch the bar
 * without a resize and a Tab scrolls right after its keydown. While focus moves to a control inside the bar
 * (the wallet menu handing focus back to its button) there is nothing to clear, so it is 0: the padding would
 * otherwise scroll the page by the bar's height. Focus moving anywhere else measures again. `bar` is the top
 * bar to watch. Returns the cleanup.
 */
export function trackStickyTop(bar: Element): () => void {
  const root = document.documentElement;
  const update = (): void => { updateStickyTop(); };
  const follow = (to: EventTarget | null): void => {
    if (to instanceof Node && bar.contains(to)) root.style.setProperty('--sticky-top', '0px');
    else updateStickyTop();
  };
  const onFocusOut = (e: FocusEvent): void => { follow(e.relatedTarget); };
  const onFocusIn = (e: FocusEvent): void => { follow(e.target); };
  update();
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
  observer?.observe(bar);
  window.addEventListener('resize', update);
  document.addEventListener('keydown', update, true);
  document.addEventListener('focusout', onFocusOut, true);
  document.addEventListener('focusin', onFocusIn, true);
  return () => {
    observer?.disconnect();
    window.removeEventListener('resize', update);
    document.removeEventListener('keydown', update, true);
    document.removeEventListener('focusout', onFocusOut, true);
    document.removeEventListener('focusin', onFocusIn, true);
    root.style.removeProperty('--sticky-top');
  };
}

/** Focus a container and bring its start into view just below the top bar (the skip link and Try again). */
export function focusStart(el: HTMLElement): void {
  el.focus({ preventScroll: true });
  window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - stickyTopHeight(), behavior: 'instant' });
}

/**
 * Focus a control. A control inside the sticky top bar is always in view, but the browser still scrolls to it
 * when the page has scroll padding, so it is focused without a scroll while the bar is sticky (review of #352).
 */
export function focusInBar(el: HTMLElement | null | undefined): void {
  if (!el) return;
  const bar = document.querySelector('.topbar');
  el.focus({ preventScroll: !!bar && bar.contains(el) && getComputedStyle(bar).position === 'sticky' });
}
