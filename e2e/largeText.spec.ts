// Larger text on a phone (round 1 of 25 Nov 2026, and the #82 review's point). The app sizes its text in
// px, so a phone's text setting is emulated two ways in the served style sheets: the nav labels alone at
// 150% and 200% (the way swapLayoutGeometry.spec.ts does 125%), and every px font size at 150% and 200%.
// At 320 and 390 px nothing may run off the screen or be cut, the nav may wrap but never overlap, and a
// balance or a figure in a details row keeps its token name whole.
import type { Page } from '@playwright/test';
import { COPY } from '../src/copy/en.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';
import { open } from './support/fixtures.ts';

async function enlarge(page: Page, k: number, navOnly: boolean): Promise<void> {
  await page.route('**/*.css', async (route) => {
    const response = await route.fetch(), css = await response.text();
    const body = navOnly ? `${css}\n.tabs a { font-size: ${13 * k}px !important; }`
      : css.replace(/font-size:\s*([\d.]+)px/g, (_, px: string) => `font-size: ${Number(px) * k}px`);
    await route.fulfill({ response, body });
  });
}

/** What does not fit at this size: text off screen or cut, nav links on top of each other, a split token name. */
const misfits = (page: Page) => page.evaluate(() => {
  const vw = document.documentElement.clientWidth, out: string[] = [];
  if (document.documentElement.scrollWidth > vw + 1) out.push(`the page scrolls sideways: ${document.documentElement.scrollWidth} px on ${vw}`);
  const text = (e: Element) => (e as HTMLElement).innerText?.trim().replace(/\s+/g, ' ').slice(0, 40) ?? '';
  for (const e of Array.from(document.querySelectorAll('main *, header *'))) {
    const b = e.getBoundingClientRect(), style = getComputedStyle(e);
    // Leaf text only; a 1 px box is text kept for screen readers alone (.sr-only), never meant to show.
    if (b.width <= 1 || b.height <= 1 || style.visibility === 'hidden' || !text(e) || e.querySelector('*:not(br):not(svg):not(path)')) continue;
    if (b.right > vw + 1 || b.left < -1) out.push(`"${text(e)}" runs off screen (${Math.round(b.left)} to ${Math.round(b.right)})`);
    else if (style.overflow !== 'visible' && e.scrollWidth > e.clientWidth + 1) out.push(`"${text(e)}" is cut`);
  }
  // An amount field may scroll a long number, as any text field does, but always shows "0.00" whole.
  const ctx = document.createElement('canvas').getContext('2d')!;
  for (const i of Array.from(document.querySelectorAll('input.amount-input')) as HTMLInputElement[]) {
    const st = getComputedStyle(i); ctx.font = `${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
    if (i.clientWidth + 1 < ctx.measureText('0.00').width) out.push(`the amount field ${i.id} is ${i.clientWidth} px, too narrow for 0.00`);
  }
  const links = Array.from(document.querySelectorAll('.tabs a')).map((a) => a.getBoundingClientRect());
  links.forEach((l, n) => { const p = links[n - 1]; if (p && Math.abs(l.top - p.top) < 1 && l.left < p.right - 1) out.push(`nav link ${n + 1} overlaps link ${n}`); });
  // A balance, and a figure in a details row, never split a token name across two lines.
  for (const e of Array.from(document.querySelectorAll('.panel-balance, .kv dd'))) {
    const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      for (const m of (node.textContent ?? '').matchAll(/t?USDT|PDEX/g)) {
        const at = m.index ?? 0, r = document.createRange(); r.setStart(node, at); r.setEnd(node, at + m[0].length);
        if (new Set(Array.from(r.getClientRects()).map((x) => Math.round(x.top))).size > 1) out.push(`"${text(e)}" splits its token name`);
      }
    }
  }
  return out;
});

// Swap carries the two route buttons; the Across networks form is closed on this fake chain.
const screens: Array<[string, (page: Page) => Promise<void>]> = [
  [COPY['nav.swap'], async () => {}],
  [COPY['nav.pool'], async (page) => { await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.pool'], exact: true }).click(); await page.waitForTimeout(1500); }],
];

for (const width of [320, 390]) for (const k of [1.5, 2]) for (const navOnly of [true, false]) {
  test(`${width}px with ${navOnly ? 'the nav labels' : 'all text'} at ${k * 100}%: nothing runs off screen or is cut, and no token name splits`, async ({ page, wallet }) => {
    await enlarge(page, k, navOnly);
    await page.setViewportSize({ width, height: 900 });
    await open(page, '/', COPY['nav.swap']);
    await connectWallet(page, wallet);
    await page.getByRole('textbox', { name: `${COPY['swap.pay']} PDEX` }).fill('1');
    await page.waitForTimeout(2000);
    const found: string[] = [];
    for (const [name, go] of navOnly ? screens.slice(0, 1) : screens) { await go(page); found.push(...(await misfits(page)).map((m) => `${name}: ${m}`)); }
    expect(found).toEqual([]);
  });
}

// The look at normal text sizes stays: the nav on one row, each amount beside its token, the pool tabs side by side.
for (const width of [320, 390]) {
  test(`${width}px at the default text size: the nav, each amount row and the pool tabs keep one row`, async ({ page, wallet }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, '/', COPY['nav.swap']);
    await connectWallet(page, wallet);
    const rows = (selector: string) => page.locator(selector).evaluateAll((els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().top))).size);
    const centers = (selector: string) => page.locator(selector).evaluateAll((els) => els.map((m) => new Set(Array.from(m.children).map((c) => {
      const b = c.getBoundingClientRect(); return Math.round(b.top + b.height / 2);
    })).size));
    expect(await rows('.tabs a')).toBe(1);
    expect(await centers('.panel-main')).toEqual([1, 1]);
    await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.pool'], exact: true }).click();
    await page.waitForTimeout(1500);
    expect(await rows('.pool-tabs .seg')).toBe(1);
  });
}
