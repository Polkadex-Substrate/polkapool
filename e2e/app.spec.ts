// The app as a user meets it: a production build in a real browser, the chain
// faked in memory. PRD NFR-17 (axe, 320 px reflow) and NFR-21.
import AxeBuilder from '@axe-core/playwright';
import { COPY } from '../src/copy/en.ts';
import { RPC_WS_URL, connection, cspViolations, expect, open, test } from './support/fixtures.ts';

const ROUTES = [
  { hash: '/', heading: COPY['nav.swap'] },
  { hash: '/pool', heading: COPY['nav.pool'] },
  { hash: '/activity', heading: COPY['nav.activity'] },
  { hash: '/status', heading: COPY['nav.status'] },
  { hash: '/help', heading: COPY['nav.help'] },
] as const;

test.describe('start-up', () => {
  test('loads with no CSP violation, no console error, no uncaught error, and only the allowed hosts', async ({ page, watch }) => {
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    expect(await cspViolations(page)).toEqual([]);
    expect(watch.consoleErrors).toEqual([]);
    expect(watch.pageErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]);
    expect([...new Set(watch.sockets)]).toEqual([RPC_WS_URL]);
  });

  test('every route renders its heading and the page stays free of CSP violations while moving between them', async ({ page, watch }) => {
    await open(page, '/', COPY['nav.swap']);
    const nav = page.getByRole('navigation', { name: COPY['nav.main'] });
    for (const r of ROUTES.slice(1)) {
      await nav.getByRole('link', { name: r.heading, exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: r.heading })).toBeVisible();
    }
    await nav.getByRole('link', { name: COPY['nav.swap'], exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: COPY['nav.swap'] })).toBeVisible();
    expect(await cspViolations(page)).toEqual([]);
    expect(watch.pageErrors).toEqual([]);
    expect(watch.consoleErrors).toEqual([]);
  });

  test('a path that does not exist shows the not-found page with a way back', async ({ page }) => {
    await page.goto('/#/no-such-page');
    await expect(page.getByRole('heading', { level: 1, name: COPY['shell.notFound'] })).toBeVisible();
    await page.getByRole('link', { name: COPY['shell.backToSwap'] }).click();
    await expect(page.getByRole('heading', { level: 1, name: COPY['nav.swap'] })).toBeVisible();
  });
});

test.describe('accessibility (axe, WCAG 2.2 AA tags): no serious or critical violation', () => {
  for (const r of ROUTES) {
    test(`route ${r.hash}`, async ({ page }) => {
      await open(page, r.hash, r.heading);
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
      const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      const bad = result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      expect(bad.map((v) => `${v.id} (${v.impact}): ${v.help} [${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join('; ')}]`)).toEqual([]);
    });
  }
});

test.describe('reflow at 320 px (WCAG 1.4.10): no horizontal scrolling', () => {
  for (const r of ROUTES) {
    test(`route ${r.hash}`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 700 });
      await open(page, r.hash, r.heading);
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
      const widths = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        page: document.documentElement.scrollWidth,
        body: document.body.scrollWidth,
      }));
      expect(widths.page, `page is ${widths.page}px wide in a ${widths.viewport}px window`).toBeLessThanOrEqual(widths.viewport);
      expect(widths.body, `body is ${widths.body}px wide in a ${widths.viewport}px window`).toBeLessThanOrEqual(widths.viewport);
    });
  }
});

// Issue #331: on a wide screen the skip link scrolled the main landmark to the
// very top, so the two Swap mode buttons landed under the sticky top bar. Start
// at the top, as a keyboard user does, and from the bottom, which always
// scrolls back up to the landmark.
for (const start of ['top', 'bottom'] as const) {
  test(`at 1280 px the skip link from the page ${start} leaves the Swap mode buttons below the sticky top bar`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await open(page, '/', COPY['nav.swap']);
    const modes = page.getByRole('group', { name: COPY['move.mode'] }).getByRole('button');
    await expect(modes).toHaveCount(2);
    if (start === 'bottom') await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
    const skip = page.getByRole('link', { name: COPY['shell.skipToContent'] });
    await skip.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('main')).toBeFocused();
    const banner = page.getByRole('banner');
    expect(await banner.evaluate(e => getComputedStyle(e).position)).toBe('sticky');
    const bottom = await banner.evaluate(e => e.getBoundingClientRect().bottom);
    for (const button of await modes.all()) {
      const top = await button.evaluate(e => e.getBoundingClientRect().top);
      expect(top, (await button.textContent()) ?? '').toBeGreaterThanOrEqual(bottom);
    }
  });
}
