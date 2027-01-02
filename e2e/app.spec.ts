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

  for (const width of [320, 1280]) {
    test(`test network notice and header do not duplicate the visible label at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await open(page, '/', COPY['nav.swap']);
      const indicator = connection(page, COPY['network.connection.connected']);
      const notice = page.getByText(COPY['network.testnet.banner'], { exact: true });
      const badge = indicator.getByText(COPY['network.testnet.badge'], { exact: true });
      await expect(notice).toBeVisible();
      await expect(indicator.getByRole('status')).toHaveText(COPY['network.connection.connected']);
      await expect(badge).toHaveCount(0);
      await page.getByRole('button', { name: COPY['shell.dismissNotice'] }).press('Enter');
      await expect(notice).toHaveCount(0);
      await expect(badge).toBeVisible();
      await expect(indicator.getByRole('status')).toHaveText(COPY['network.connection.connected']);
    });
  }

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
