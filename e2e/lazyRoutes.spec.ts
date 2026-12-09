// Real production chunks, with every chain and status request faked. These
// checks exercise the browser's import cache as well as the loading UI.
import AxeBuilder from '@axe-core/playwright';
import { COPY, t } from '../src/copy/en.ts';
import { connection, cspViolations, expect, open, test } from './support/fixtures.ts';

const pages = [
  ['pool', 'PoolPage'], ['activity', 'ActivityPage'], ['status', 'StatusPage'], ['help', 'HelpPage'],
] as const;
const chunk = (module: string) => new RegExp(`/assets/${module}-[^/]+\\.js$`);

for (const [pageName, module] of pages) {
  test(`${pageName} is fetched on demand, stays navigable while loading, and is reused on return`, async ({ page, watch }) => {
    let release!: () => void, requests = 0;
    const gate = new Promise<void>((r) => { release = r; });
    await page.route(chunk(module), async (route) => { requests++; await gate; await route.continue(); });
    await page.setViewportSize({ width: 320, height: 700 });
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    expect(requests).toBe(0);
    const nav = page.getByRole('navigation', { name: COPY['nav.main'] });
    await nav.getByRole('link', { name: COPY[`nav.${pageName}`], exact: true }).click();
    const pending = page.getByRole('status').filter({ hasText: t('page.loading', { page: COPY[`nav.${pageName}`] }) });
    await expect(pending).toBeVisible();
    await expect(page.getByRole('banner')).toBeVisible();
    expect(requests).toBe(1);
    const widths = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    expect(widths[0]!).toBeLessThanOrEqual(widths[1]!);
    if (pageName === 'pool') {
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      expect(results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);
    }
    release();
    await expect(page.getByRole('heading', { level: 1, name: COPY[`nav.${pageName}`], exact: true })).toBeVisible();
    await expect(pending).toHaveCount(0);
    await nav.getByRole('link', { name: COPY['nav.swap'], exact: true }).click();
    await nav.getByRole('link', { name: COPY[`nav.${pageName}`], exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: COPY[`nav.${pageName}`], exact: true })).toBeVisible();
    expect(requests).toBe(1);
    expect(watch.pageErrors).toEqual([]);
    expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]);
    expect(await cspViolations(page)).toEqual([]);
  });
}

test('a missing Help chunk offers recovery; reloading restores its deep link and keeps browser storage', async ({ page, watch }) => {
  let available = false;
  await page.route(chunk('HelpPage'), async (route) => {
    if (available) await route.continue();
    else await route.fulfill({ status: 404, contentType: 'text/plain', body: 'Gone' });
  });
  await page.goto('/#/help', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('alert')).toHaveText(t('page.loadFailed', { page: COPY['nav.help'] }));
  await expect(page.getByRole('navigation', { name: COPY['nav.main'] })).toBeVisible();
  const retry = page.getByRole('button', { name: COPY['move.retryLoad'], exact: true });
  await retry.focus(); await page.keyboard.press('Enter');
  // Browsers cache rejected module fetches; a retry must remain recoverable.
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('main')).toBeFocused();
  // Try again clears the failure and shows it again once the retried import is rejected. Depending on timing that
  // replaces both buttons, and a Tab that lands on the old Try again loses focus when it is replaced (a CI run failed
  // on the Reload page check this way). Walk the keyboard order again from main until it holds on settled buttons.
  const reload = page.getByRole('button', { name: COPY['move.reloadPage'], exact: true });
  await expect(async () => {
    await page.getByRole('main').focus();
    await page.keyboard.press('Tab'); await expect(retry).toBeFocused({ timeout: 500 });
    await page.keyboard.press('Tab'); await expect(reload).toBeFocused({ timeout: 500 });
  }).toPass({ timeout: 10000 });
  await page.evaluate(() => localStorage.setItem('e2e-route-marker', 'saved'));
  available = true;
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: COPY['nav.help'], exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe('#/help');
  expect(await page.evaluate(() => localStorage.getItem('e2e-route-marker'))).toBe('saved');
  expect(watch.pageErrors).toEqual([]);
  expect(await cspViolations(page)).toEqual([]);
});

test('navigating back to Swap during a download keeps Swap visible after the late response', async ({ page, watch }) => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  await page.route(chunk('HelpPage'), async (route) => { await gate; await route.continue(); });
  await page.goto('/#/help', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('status').filter({ hasText: t('page.loading', { page: COPY['nav.help'] }) })).toBeVisible();
  await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.swap'], exact: true }).click();
  const response = page.waitForResponse(chunk('HelpPage'));
  release(); await response;
  await expect(page.getByRole('heading', { level: 1, name: COPY['nav.swap'], exact: true })).toBeVisible();
  expect(new URL(page.url()).hash).toBe('#/');
  expect(watch.pageErrors).toEqual([]);
});
