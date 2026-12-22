import { COPY } from '../src/copy/en.ts';
import { test } from './support/disconnected.ts';
import { connection, expect, open } from './support/fixtures.ts';

for (const width of [390, 1280]) {
  for (const name of ['swap', 'pool', 'help', 'activity', 'status'] as const) {
    test(`Screen clarity: ${name} at ${width}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      await open(page, name === 'swap' ? '/' : '/' + name, COPY[`nav.${name}`]);
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
      await page.evaluate(() => document.fonts.ready.then(() => true));
      const capture = async (state: string) => {
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await info.attach(`${name}-${width}-${state}.png`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
      };
      await capture('start');
      if (name === 'pool') {
        await expect(page.locator('.pool-notes .muted')).toContainText('0.3%');
        await expect(page.locator('.pool-card .btn-cta')).toHaveCount(1);
        const lines = await page.locator('.pool-notes .info-chip span').evaluate(span => {
          const range = document.createRange();
          range.selectNodeContents(span);
          return new Set(Array.from(range.getClientRects(), rect => Math.round(rect.top))).size;
        });
        expect(lines).toBeGreaterThan(0);
        expect(lines).toBeLessThanOrEqual(2);
        await page.locator('.pool-overview > summary').click();
        await expect(page.locator('.pool-depth')).toBeHidden();
        await capture('overview');
        await page.locator('.pool-extra > summary').click();
        await expect(page.getByText(COPY['pool.risk.body'], { exact: false })).toBeVisible();
        await capture('details');
        await page.getByRole('link', { name: 'Learn more' }).click();
        await expect(page.getByText(COPY['help.q.poolShares'])).toBeFocused();
      }
    });
  }
}
