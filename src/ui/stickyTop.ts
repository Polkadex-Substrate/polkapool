// Measure the sticky bar when focus needs it (#331, #333). Root scroll padding would make
// the page jump when the wallet menu opens or closes (#352).

/** The height the top bar covers at the top of the window: its height while sticky, 0 when it scrolls with the page. */
export function stickyTopHeight(): number {
  const bar = document.querySelector('.topbar');
  return bar && getComputedStyle(bar).position === 'sticky' ? bar.getBoundingClientRect().height : 0;
}

/** Room left between the bar and a control it uncovered, so the focus ring shows. */
const REVEAL_GAP = 8;

/**
 * Reveal a control and its wrapping label when the sticky bar covers them. Leave the page still
 * for a control inside the bar, a field and label already clear of it, or a bar that scrolls away.
 */
export function revealBelowBar(el: Element): void {
  const bar = document.querySelector('.topbar');
  if (!bar || bar.contains(el) || getComputedStyle(bar).position !== 'sticky') return;
  const band = bar.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  // A bare input can be ambiguous. Keep its label visible unless that would push the field offscreen.
  const labelTop = el.closest('label')?.getBoundingClientRect().top ?? box.top;
  const top = box.bottom - labelTop <= innerHeight - band.bottom - REVEAL_GAP
    ? Math.min(labelTop, box.top) : box.top;
  if (top >= band.bottom) return;
  // A fixed link, a sheet or a modal may be above the bar. Check which layer actually covers this point.
  const x = Math.min(Math.max(box.left + box.width / 2, 0), innerWidth - 1);
  const y = Math.min(Math.max(top + 1, band.top + 1), band.bottom - 1);
  if (!bar.contains(document.elementFromPoint(x, y))) return;
  window.scrollBy({ top: top - band.bottom - REVEAL_GAP, behavior: 'instant' });
}

/** Follow focus until the shell unmounts. */
export function trackStickyTop(bar: Element): () => void {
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
  document.addEventListener('focusin', onFocusIn, true);
  return () => {
    clearTimeout(pending);
    window.removeEventListener('pointerdown', press, true);
    window.removeEventListener('pointerup', release, true);
    window.removeEventListener('pointercancel', release, true);
    window.removeEventListener('blur', release);
    document.removeEventListener('focusin', onFocusIn, true);
  };
}

/** Focus a container and bring its start into view just below the top bar (the skip link and Try again). */
export function focusStart(el: HTMLElement): void {
  el.focus({ preventScroll: true });
  window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - stickyTopHeight(), behavior: 'instant' });
}
