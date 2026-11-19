// The generic live-region rule (UI-5): a live region holds text only. It never contains a heading, link,
// button, input, select, textarea, summary, anything with tabindex, or another live region.
const LIVE = '[role="status"], [role="alert"], [aria-live]:not([aria-live="off"])';
const FORBIDDEN = `a[href], button, input, select, textarea, summary, [tabindex], h1, h2, h3, h4, h5, h6, ${LIVE}`;

function describe(el: Element): string {
  const label = el.getAttribute('aria-label');
  return `<${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${el.className && typeof el.className === 'string' ? `.${el.className.split(' ').join('.')}` : ''}${label ? ` aria-label="${label}"` : ''}>`;
}

/** One line per live region that holds something other than text, naming both elements. */
export function liveRegionBreaches(root: ParentNode): string[] {
  const out: string[] = [];
  for (const region of root.querySelectorAll(LIVE)) {
    for (const inner of region.querySelectorAll(FORBIDDEN)) out.push(`${describe(region)} contains ${describe(inner)}`);
  }
  return out;
}
