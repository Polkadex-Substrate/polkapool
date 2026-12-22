import { COPY } from '../src/copy/en.ts';
import { test } from './support/disconnected.ts';
import { connection, expect, open } from './support/fixtures.ts';
import { previewPool } from './support/previewPool.ts';

for (const width of [1280, 390]) {
  test(`Pool Add comparison at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 844 });
    await open(page, '/pool', COPY['nav.pool']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    const card = page.locator('.pool-card');
    await card.locator('.pool-overview > summary').click();
    const fee = card.locator('.pool-notes .muted');
    await expect(fee).toContainText('0.3%');
    const original = await fee.innerText();
    const capture = async (stage: string) => {
      await page.evaluate(async () => { await document.fonts.ready; window.scrollTo(0, 0); });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await info.attach(`pool-add-${width}-${stage}.png`, {
        body: await page.screenshot({ fullPage: true, animations: 'disabled' }), contentType: 'image/png',
      });
    };
    await capture('before');
    const preview = await card.evaluateHandle(previewPool);
    await card.evaluate((source, clone) => source.replaceWith(clone), preview);
    await expect(fee).toHaveText(original);
    await expect(card.getByRole('link', { name: 'Learn more' })).toHaveAttribute('href', '#/help?topic=pool-shares');
    await expect(card.getByRole('link', { name: 'Learn more' })).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(card.locator('.pool-overview details > summary .chev')).toBeVisible();
    await expect(card.locator('.pool-overview > .pool-stats dt')).toHaveText([COPY['pool.reserves'], COPY['pool.price']]);
    await expect(card.getByText(COPY['pool.position.connect'])).toBeVisible();
    await expect(card.locator('.btn-cta')).toHaveCount(1);
    const lines = await card.locator('.pool-notes .info-chip span').evaluate(span => {
      const range = document.createRange();
      range.selectNodeContents(span);
      return new Set(Array.from(range.getClientRects(), rect => Math.round(rect.top))).size;
    });
    expect(lines).toBeGreaterThan(0);
    expect(lines).toBeLessThanOrEqual(2);
    await capture('proposal');
    await card.locator('.pool-overview details > summary').click();
    await expect(card.locator('.pool-overview details')).toContainText(COPY['pool.risk.body']);
    await expect(card.getByText(COPY['pool.totalShares'], { exact: true })).toBeVisible();
    const supply = card.locator('.pool-overview details dd').first();
    await expect(supply.locator('.review-number').first()).toBeVisible();
    expect(await supply.evaluate(dd => {
      const box = dd.getBoundingClientRect();
      const panel = dd.closest('details')!.getBoundingClientRect();
      return dd.scrollWidth <= dd.clientWidth && box.left >= panel.left && box.right <= panel.right
        && Array.from(dd.querySelectorAll('.review-number')).every(n => {
          const rect = n.getBoundingClientRect();
          return rect.left >= box.left - 1 && rect.right <= box.right + 1;
        });
    })).toBe(true);
    await capture('expanded');
  });
}
