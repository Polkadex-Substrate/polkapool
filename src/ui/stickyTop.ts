// The sticky top bar covers the top of the window (#331, #333). Measure it (--sticky-top on the root element),
// and when focus lands on a control the bar covers, scroll just enough to show it below the bar. Root
// scroll-padding is not used: with it, Chrome scrolls the page by about 400 px whenever a control inside the
// sticky bar is brought into view (#352, CI run 617). Import-free of React so the rules can be tested alone.

/** The height the top bar covers at the top of the window: its height while sticky, 0 when it scrolls with the page. */
export function stickyTopHeight(): number {
  const bar = document.querySelector('.topbar');
  return bar && getComputedStyle(bar).position === 'sticky' ? bar.getBoundingClientRect().height : 0;
}

/** Measure the bar again and set --sticky-top (also called on each route change, since a page can switch the bar). */
export function updateStickyTop(): void {
  document.documentElement.style.setProperty('--sticky-top', `${stickyTopHeight()}px`);
}

/** Room left between the bar and a control it uncovered, so the focus ring shows. */
const REVEAL_GAP = 8;

/**
 * Scroll a control the sticky top bar covers to just below the bar. A control inside the bar, one already below
 * it, and a bar that scrolls with the page (it covers nothing) move nothing.
 */
export function revealBelowBar(el: Element): void {
  const bar = document.querySelector('.topbar');
  if (!bar || bar.contains(el) || getComputedStyle(bar).position !== 'sticky') return;
  const band = bar.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  if (box.top >= band.bottom) return;
  // A fixed link, a sheet or a modal may be above the bar. Check which layer actually covers this point.
  const x = Math.min(Math.max(box.left + box.width / 2, 0), innerWidth - 1);
  const y = Math.min(Math.max(box.top + 1, band.top + 1), band.bottom - 1);
  if (!bar.contains(document.elementFromPoint(x, y))) return;
  window.scrollBy({ top: box.top - band.bottom - REVEAL_GAP, behavior: 'instant' });
}

/**
 * Keep --sticky-top current (when the bar changes size, when the window resizes, and before each key press,
 * since a page can switch the bar between sticky and scrolling with the page without a resize), and after each
 * focus move, once the browser has made its own focus scroll, reveal the focused control if the bar covers it
 * (Tab, Shift+Tab, focus(), a route change). `bar` is the top bar to watch. Returns the cleanup.
 */
export function trackStickyTop(bar: Element): () => void {
  const root = document.documentElement;
  const update = (): void => { updateStickyTop(); };
  let pending: ReturnType<typeof setTimeout> | undefined;
  let pressing = false;
  // Moving the target between pointerdown and pointerup can lose its click.
  const press = (): void => { pressing = true; clearTimeout(pending); };
  const release = (): void => { pressing = false; };
  const onFocusIn = (e: FocusEvent): void => {
    const el = e.target;
    clearTimeout(pending);
    if (pressing || !(el instanceof Element) || bar.contains(el)) return;
    // WebKit can enqueue its own focus scroll after the first timer.
    pending = setTimeout(() => {
      pending = setTimeout(() => { if (document.activeElement === el) revealBelowBar(el); }, 0);
    }, 0);
  };
  window.addEventListener('pointerdown', press, true);
  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', release, true);
  window.addEventListener('blur', release);
  update();
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
  observer?.observe(bar);
  window.addEventListener('resize', update);
  document.addEventListener('keydown', update, true);
  document.addEventListener('focusin', onFocusIn, true);
  return () => {
    clearTimeout(pending);
    window.removeEventListener('pointerdown', press, true);
    window.removeEventListener('pointerup', release, true);
    window.removeEventListener('pointercancel', release, true);
    window.removeEventListener('blur', release);
    observer?.disconnect();
    window.removeEventListener('resize', update);
    document.removeEventListener('keydown', update, true);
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
