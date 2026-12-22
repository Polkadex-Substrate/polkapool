import { COPY } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, cspViolations, expect, open, test } from './support/fixtures.ts';

for (const width of [320, 1280]) {
  test(`Pool to the shares answer and back by keyboard at ${width}px`, async ({ page, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (width === 320) await enlarge(page, 2, false);
    await open(page, '/pool', COPY['nav.pool']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    const link = page.getByRole('link', { name: COPY['pool.learn'] });
    const capture = async (name: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      await info.attach(`${name}-${width}.png`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    };
    await page.getByRole('radio', { name: COPY['pool.tab.add'], exact: true }).focus();
    await page.keyboard.press('Tab');
    await expect(page.locator('#pool-add-PDEX')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('#pool-add-USDT')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(link).toBeFocused();
    await capture('add');
    await page.keyboard.press('Enter');
    const summary = page.getByText(COPY['help.q.poolShares'], { exact: true });
    await expect(summary).toBeFocused();
    await expect(summary).toBeInViewport();
    const answer = page.getByText(/There are no other rewards today/);
    await expect(answer).toBeVisible();
    await capture('help');
    await page.keyboard.press('Enter');
    await expect(answer).toBeHidden();
    await page.goBack();
    await expect(link).toBeVisible();
    expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
  });
}
