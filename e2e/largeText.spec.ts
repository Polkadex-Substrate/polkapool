// Larger text on a phone (round 1 of 25 Nov 2026, and the #82 review's point). The app sizes its text in
// px, so a phone's text setting is emulated two ways in the served style sheets: the nav labels alone at
// 150% and 200% (the way swapLayoutGeometry.spec.ts does 125%), and every px font size at 150% and 200%.
// At 320 and 390 px nothing may run off the screen or be cut, the nav may wrap but never overlap, a choice's
// label stays inside its pill, and a balance or a figure keeps its token name whole: on Swap and Pool, in the
// price protection settings, in both review dialogs and in the progress and result of a swap, a deposit and a
// withdrawal. At the default size the look stays as it was.
import { PDEX_UNIT } from './support/fakeNode.ts';
import { enlarge } from './support/enlarge.ts';
import type { Page } from '@playwright/test';
import { COPY, t } from '../src/copy/en.ts';
import { balanceLine, BLOCK_MS, connectWallet, expect, pdex, test } from './support/flowFixtures.ts';
import { open } from './support/fixtures.ts';
import { confirmByKeyboard, KEYBOARD_TRANSACTIONS } from './support/keyboardTransaction.ts';
import type { E2eWallet } from './support/wallet.ts';

// No block arrives unless a test makes one, so a new head never disables a review button mid-click.
test.use({ blockTimeMs: 0 });

/** Each button's label as the page lays it out: its text, how many lines it takes (a line is a run of text boxes at one
 * height, within 2 px), the button's height and the room between the label and the button's top and bottom edges. Text
 * in a 1 px box is for screen readers alone and is left out. Runs in the page. */
const buttonLabels = (els: Element[]) => els.map((e) => {
  const box = e.getBoundingClientRect(), rects: DOMRect[] = [], walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const host = node.parentElement!.getBoundingClientRect(), r = document.createRange();
    if (host.width <= 1 || host.height <= 1) continue;
    r.selectNodeContents(node); rects.push(...Array.from(r.getClientRects()).filter((x) => x.width > 0));
  }
  const tops = rects.map((x) => x.top).sort((a, b) => a - b);
  return {
    text: (e.textContent ?? '').trim().replace(/\s+/g, ' '), lines: tops.filter((top, i) => i === 0 || top - tops[i - 1]! > 2).length,
    height: Math.round(box.height), above: Math.min(...rects.map((x) => x.top)) - box.top, below: box.bottom - Math.max(...rects.map((x) => x.bottom)),
  };
});

/** What does not fit at this size: text off screen, cut or out of its pill, nav links on top of each other, a split token
 * name, and a button label on two lines or more with less than 8 px between it and the button's top or bottom edge. */
const misfits = async (page: Page): Promise<string[]> => [...await page.evaluate(() => {
  const vw = document.documentElement.clientWidth, out: string[] = [];
  if (document.documentElement.scrollWidth > vw + 1) out.push(`the page scrolls sideways: ${document.documentElement.scrollWidth} px on ${vw}`);
  const text = (e: Element) => (e as HTMLElement).innerText?.trim().replace(/\s+/g, ' ').slice(0, 40) ?? '';
  for (const e of Array.from(document.querySelectorAll('main *, header *'))) {
    const b = e.getBoundingClientRect(), style = getComputedStyle(e);
    // Leaf text only, where a token name span counts as text; a 1 px box is text kept for screen readers alone (.sr-only), never meant to show.
    if (b.width <= 1 || b.height <= 1 || style.visibility === 'hidden' || !text(e) || e.querySelector('*:not(br):not(svg):not(path):not(.token-symbol)')) continue;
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
  // A choice's label and its pill stay inside the choice's own cell: the pool tabs, the shares to withdraw and the
  // price protection choices.
  for (const seg of Array.from(document.querySelectorAll('.seg'))) {
    const cell = seg.getBoundingClientRect(), pill = seg.querySelector(':scope > span');
    if (!pill || cell.width === 0) continue;
    const p = pill.getBoundingClientRect(), r = document.createRange(); r.selectNodeContents(pill);
    const l = r.getBoundingClientRect(), left = Math.min(l.left, p.left), right = Math.max(l.right, p.right);
    if (left < cell.left - 1 || right > cell.right + 1) out.push(`"${text(pill)}" spills out of its pill (${Math.round(left)} to ${Math.round(right)} in ${Math.round(cell.left)} to ${Math.round(cell.right)})`);
  }
  // A balance, a figure in a details row, a review's amount and a result line never split a token name across two
  // lines. innerText is empty for a figure inside a closed details section, so here a figure is named by its text content.
  for (const e of Array.from(document.querySelectorAll('.panel-balance, .kv dd, .hero-amount, .result p'))) {
    const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT), name = (e.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      for (const m of (node.textContent ?? '').matchAll(/t?USDT|PDEX/g)) {
        const at = m.index ?? 0, r = document.createRange(); r.setStart(node, at); r.setEnd(node, at + m[0].length);
        if (new Set(Array.from(r.getClientRects()).map((x) => Math.round(x.top))).size > 1) out.push(`"${name}" splits its token name`);
      }
    }
  }
  return out;
}), ...(await page.locator('main .btn, header .btn').evaluateAll(buttonLabels)).filter((b) => b.lines > 1 && Math.min(b.above, b.below) < 8)
  .map((b) => `"${b.text.slice(0, 40)}" takes ${b.lines} lines with ${Math.round(b.above)} px above it and ${Math.round(b.below)} px below`)];

const nav = (page: Page, name: string) => page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name, exact: true }).click();

async function openDialog(page: Page, button: string, title: string): Promise<void> {
  await page.getByRole('button', { name: button, exact: true }).click();
  await expect(page.getByRole('dialog', { name: title })).toBeVisible();
}

// The states checked in turn; Escape closes the settings and each review before the next step.
const states: Array<[string, (page: Page) => Promise<void>]> = [
  ['Swap', async () => {}],
  ['Swap price protection', async (page) => {
    await page.getByRole('button', { name: COPY['swap.settings'] }).click();
    await expect(page.getByRole('group', { name: COPY['swap.settingsTitle'] })).toBeVisible();
  }],
  ['Swap review', async (page) => { await page.keyboard.press('Escape'); await openDialog(page, COPY['swap.review'], COPY['swap.reviewTitle']); }],
  ['Pool', async (page) => { await page.keyboard.press('Escape'); await nav(page, COPY['nav.pool']); await page.waitForTimeout(1500); }],
  ['Pool deposit review', async (page) => {
    await page.getByRole('textbox', { name: `${COPY['pool.add.label']} PDEX` }).fill('20');
    await expect(page.getByRole('textbox', { name: `${COPY['pool.add.label']} tUSDT` })).not.toHaveValue('');
    await openDialog(page, COPY['pool.cta.reviewAdd'], COPY['pool.review.addTitle']);
  }],
  ['Pool withdraw', async (page) => {
    await page.keyboard.press('Escape');
    await page.getByRole('radio', { name: COPY['pool.tab.remove'] }).check();
    await page.getByRole('radio', { name: t('pool.remove.percentOf', { x: '100' }) }).check();
  }],
  ['Pool withdrawal review', (page) => openDialog(page, COPY['pool.cta.reviewRemove'], COPY['pool.review.removeTitle'])],
];

for (const width of [320, 390]) for (const k of [1.5, 2]) for (const navOnly of [true, false]) {
  test(`${width}px with ${navOnly ? 'the nav labels' : 'all text'} at ${k * 100}%: nothing runs off screen, is cut or spills out of its pill, and no token name splits`, async ({ page, wallet }) => {
    await enlarge(page, k, navOnly);
    await page.setViewportSize({ width, height: 900 });
    await open(page, '/', COPY['nav.swap']);
    await connectWallet(page, wallet);
    await page.getByRole('textbox', { name: `${COPY['swap.pay']} PDEX` }).fill('1');
    await page.waitForTimeout(2000);
    const found: string[] = [];
    for (const [name, go] of navOnly ? states.slice(0, 1) : states) { await go(page); found.push(...(await misfits(page)).map((m) => `${name}: ${m}`)); }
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
    await nav(page, COPY['nav.pool']);
    await page.waitForTimeout(1500);
    expect(await rows('.pool-tabs .seg')).toBe(1);
  });
}

// The buttons at the foot of each review keep their labels on one line and their height of 52 px at the default size,
// as on main, where Confirm withdrawal is the longest.
test('320px at the default text size: the buttons at the foot of each review keep their labels on one line and their height', async ({ page, wallet }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await open(page, '/', COPY['nav.swap']);
  await connectWallet(page, wallet);
  await page.getByRole('textbox', { name: `${COPY['swap.pay']} PDEX` }).fill('1');
  await page.waitForTimeout(2000);
  const labels: string[] = [];
  for (const [name, go] of states) {
    await go(page);
    if (!name.endsWith('review')) continue;
    labels.push(...(await page.getByRole('dialog').locator('.sheet-actions .btn').evaluateAll(buttonLabels))
      .map((b) => `${b.text} on ${b.lines} line${b.lines === 1 ? '' : 's'}, ${b.height} px high`));
  }
  for (const key of ['swap.confirm', 'pool.confirmAdd', 'pool.confirmRemove'] as const) expect(labels).toContain(`${COPY[key]} on 1 line, 52 px high`);
  expect(labels.filter((label) => !label.endsWith(' on 1 line, 52 px high'))).toEqual([]);
});

// At the default size a balance with decimals keeps Max beside it: a balance too long for the room beside Max wraps
// inside its own box, as on main, and never pushes Max to a row of its own. Each balance is just too long at its width.
for (const [width, free, label] of [[320, 11_884_478_000_000n, '11.884478 PDEX'], [360, 2_345_678_901_000_000n, '2,345.678901 PDEX']] as const) {
  test.describe(`a balance of ${label}`, () => {
    test.use({ funds: { free } });
    test(`${width}px at the default text size: a balance of ${label} keeps Max beside it on Swap and Pool`, async ({ page, wallet }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, '/', COPY['nav.swap']);
      await connectWallet(page, wallet);
      const besideMax = async () => {
        await expect(balanceLine(page, pdex(free))).toBeVisible();
        return page.locator('.panel-bottom').evaluateAll((rows) => rows.filter((r) => r.querySelector('button')).map((r) => {
          const b = r.querySelector('.panel-balance')!.getBoundingClientRect(), m = r.querySelector('button')!.getBoundingClientRect();
          return m.left >= b.right - 1 && m.top < b.bottom;
        }));
      };
      // The rows are read once per call, so poll: on Pool the second row, or both, can still be drawing when the first
      // balance shows (a CI run read [true] and [] there).
      await expect.poll(besideMax).toEqual([true]);
      await nav(page, COPY['nav.pool']);
      await expect.poll(besideMax).toEqual([true, true]);
    });
  });
}

// The progress and the result of a swap, a deposit and a withdrawal (the tracker), at 320 px and then at 390 px.
// Blocks arrive here, so each transaction reaches Done.
test.describe('the tracker', () => {
  test.use({ blockTimeMs: BLOCK_MS });
  for (const sc of KEYBOARD_TRANSACTIONS) {
    const done = async (page: Page, wallet: E2eWallet) => {
      await page.setViewportSize({ width: 320, height: 900 });
      await open(page, sc.route, sc.pageTitle);
      await connectWallet(page, wallet);
      await confirmByKeyboard(page, sc.kind);
      await expect(page.getByText(COPY['tx.done'], { exact: true })).toBeVisible();
    };
    for (const k of [1.5, 2]) {
      test(`${sc.kind} with all text at ${k * 100}%: at 320 and 390 px the progress and the result stay on the screen and no token name splits`, async ({ page, wallet }) => {
        await enlarge(page, k, false);
        await done(page, wallet);
        const found: string[] = [];
        for (const width of [320, 390]) {
          await page.setViewportSize({ width, height: 900 });
          found.push(...(await misfits(page)).map((m) => `${width}px: ${m}`));
        }
        expect(found).toEqual([]);
      });
    }
    test(`${sc.kind} at the default text size: at 320 and 390 px the four steps keep one row`, async ({ page, wallet }) => {
      await done(page, wallet);
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await page.locator('.steps .step').evaluateAll((els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().top))).size)).toBe(1);
      }
    });
  }
});

// iPhone-sized CSS viewports. The CSS multiplier simulates large text in Chromium.
// Physical Safari text zoom and the system accessibility setting are separate manual checks.
const phoneZoom = [
  [320, 568, 2], [375, 667, 1.5], [390, 844, 2], [430, 932, 1.25],
] as const;
for (const [width, height, zoom] of phoneZoom) {
  test(`review figures at ${width}x${height} with ${zoom * 100}% text`, async ({ page, wallet }, info) => {
    await enlarge(page, zoom, false, true);
    await page.setViewportSize({ width, height });
    await open(page, '/', COPY['nav.swap']);
    await connectWallet(page, wallet);
    await page.getByRole('textbox', { name: `${COPY['swap.pay']} PDEX` }).fill('10.123456');
    await expect(page.getByRole('button', { name: COPY['swap.review'], exact: true })).toBeEnabled();
    if (height < 900) {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expect(page.locator('.topbar')).not.toBeInViewport();
      await page.evaluate(() => window.scrollTo(0, 0));
    }
    for (const [name, go] of states) {
      await go(page);
      if (!name.endsWith('review')) continue;
      const dialog = page.getByRole('dialog');
      const figures = dialog.locator('.review-number');
      expect(await figures.count()).toBeGreaterThan(2);
      expect(await figures.evaluateAll(nodes => nodes.filter(el => {
        const r = document.createRange(); r.selectNodeContents(el);
        return new Set(Array.from(r.getClientRects(), b => Math.round(b.top))).size !== 1 ||
          (el.scrollWidth > el.clientWidth + 1 && (el as HTMLElement).tabIndex !== 0);
      }).map(el => el.textContent))).toEqual([]);
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await info.attach(`${name}-${width}.png`, { body: await dialog.screenshot(), contentType: 'image/png' });
    }
    expect(wallet.signed).toHaveLength(0);
  });
}

test.describe('high-impact review on a short phone', () => {
  test.use({ funds: { free: 500_000n * PDEX_UNIT } });
  test('the exact decimal in the retype prompt scrolls by keyboard at 200%', async ({ page, wallet }, info) => {
    await enlarge(page, 2, false, true);
    await page.setViewportSize({ width: 320, height: 568 });
    await open(page, '/', COPY['nav.swap']);
    await connectWallet(page, wallet);
    const amount = '00000000450000.123456789012';
    await page.getByRole('textbox', { name: `${COPY['swap.pay']} PDEX` }).fill(amount);
    await openDialog(page, COPY['swap.cta.impactHigh'], COPY['swap.reviewTitle']);
    const dialog = page.getByRole('dialog');
    const digits = dialog.locator('.impact .field .review-number');
    await expect(digits).toHaveText(amount);
    await expect(digits).toHaveAttribute('tabindex', '0');
    await digits.focus();
    await digits.press('ArrowRight');
    await expect.poll(() => digits.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await expect(dialog.getByRole('button', { name: COPY['swap.impactConfirm'] })).toBeDisabled();
    await info.attach('retype-320.png', { body: await dialog.screenshot(), contentType: 'image/png' });
    expect(wallet.signed).toHaveLength(0);
  });
});
