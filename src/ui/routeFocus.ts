// Focus after an in-app route change (UI-12) and from the skip link (#331). Moving focus to the page heading is the announcement:
// there is no extra live region. Import-free of React so the rules can be tested alone.

/** Set when a route change put focus on a page heading, so a page that arrives later knows it may take over. */
export const routeFocus = { pending: false };

/** The page's heading, made a focus target (tabindex -1) when it is not one yet. */
export function pageHeading(root: ParentNode = document): HTMLElement | null {
  const h1 = root.querySelector<HTMLElement>('main h1');
  if (h1 && !h1.hasAttribute('tabindex')) h1.setAttribute('tabindex', '-1');
  return h1;
}

/** A route changed by the person: scroll to the top and focus the heading. */
export function focusRouteHeading(): void {
  window.scrollTo(0, 0);
  const h1 = pageHeading();
  routeFocus.pending = h1 !== null;
  h1?.focus();
}

/**
 * A deferred page arrived. Focus moves to its own heading only when the route change had put it on the
 * placeholder (now removed, so focus fell to body); if the person moved elsewhere in the meantime, leave it.
 */
export function focusArrivedHeading(): void {
  const mine = routeFocus.pending && (document.activeElement === document.body || document.activeElement === null);
  routeFocus.pending = false;
  if (mine) pageHeading()?.focus();
}

/**
 * The skip link (#331): focus the content and bring its start into view. The browser's own scroll on focus
 * lines the start up with the top of the window, which puts it under the top bar while the bar is sticky.
 */
export function skipToContent(): void {
  const main = document.getElementById('main-content');
  if (!main) return;
  main.focus({ preventScroll: true });
  const bar = document.querySelector('.topbar');
  const covered = bar && getComputedStyle(bar).position === 'sticky' ? bar.getBoundingClientRect().height : 0;
  window.scrollTo({ top: main.getBoundingClientRect().top + window.scrollY - covered, behavior: 'instant' });
}
