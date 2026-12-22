// #225. The price change and the pool fee are separate figures (decision 91).
import type { Locator } from '@playwright/test';
import { COPY } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { open } from './support/fixtures.ts';
import { expect, test } from './support/flowFixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';

test.use({ blockTimeMs: 0 });

for (const [width, scale] of [[1280, 1], [320, 1], [320, 2]] as const) {
  test(`Pool details at ${width}px and ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    await open(page, '/pool', COPY['nav.pool']);
    const summary = page.locator('.pool-overview > summary');
    await summary.press('Enter');
    const stats = page.locator('.pool-overview');
    const more = stats.locator('details > summary');
    await expect(stats.locator('.pool-depth')).toBeHidden();
    await more.press('Enter');
    const rows = stats.locator('.pool-depth li');
    await expect(rows).toHaveCount(3);
    await page.evaluate(() => document.fonts.ready);
    const capture = async (label: string, target: Locator) => {
      await target.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expectUncovered(target);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await info.attach(label, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
    };
    await expect(stats).toContainText('2,000,000 PDEX and 1,000,000 tUSDT');
    await expect(stats).toContainText('1,414,213,562,373,095');
    const sizes = ['20,262.808627', '40,939.143962', '105,579.897587'];
    for (const [i, size] of sizes.entries()) await expect(rows.nth(i)).toContainText(size + ' PDEX');
    await expect(stats).toContainText('0.3% of every swap, kept in the pool');
    await expect(stats.locator('.pool-depth p')).toHaveText(
      'Compare your average sale price with the pool price now. These drops do not include the pool fee.',
    );
    await expect(rows).toHaveText(sizes.map((size, i) => `${size} PDEX About ${[1, 2, 5][i]}% less per PDEX`));
    const figures = stats.locator('.review-number');
    await expect(figures).toHaveText([
      '2,000,000', '1,000,000', '1', '0.5', '1', '2', '1,414,213,562,373,095', ...sizes,
    ]);
    for (const figure of await figures.all()) {
      await expect(figure).toBeVisible();
      expect(await figure.evaluate(el => getComputedStyle(el).whiteSpace)).toBe('nowrap');
      expect(await figure.evaluate(el => el.scrollWidth - el.clientWidth), await figure.textContent() ?? '').toBeLessThanOrEqual(1);
    }
    await capture('reserves', stats.locator('dd').first());
    await capture('shares', stats.locator('dd').nth(2));
    await capture('price-change', stats.locator('.pool-depth p'));
    await capture('first-sale', rows.first());
    await capture('last-sale', rows.last());
    await capture('fee', stats.locator('dd').last());
    if (scale === 2) {
      const supply = stats.locator('dd').nth(2).locator('.review-number');
      node.tickWithShareSupply(10n ** 30n);
      await expect(supply).toHaveText('1,000,000,000,000,000,000,000,000,000,000');
      await expect(supply).toHaveAttribute('tabindex', '0');
      await more.focus();
      await page.keyboard.press('Tab');
      await expect(supply).toBeFocused();
      await expect.poll(async () => {
        await supply.press('ArrowRight');
        return supply.evaluate(el => el.scrollWidth - el.clientWidth - el.scrollLeft);
      }).toBeLessThanOrEqual(1);
      await expect.poll(async () => {
        await supply.press('ArrowLeft');
        return supply.evaluate(el => el.scrollLeft);
      }).toBe(0);
      node.tickWithShareSupply(100n);
      await expect(supply).toHaveText('100');
      await expect(supply).not.toHaveAttribute('tabindex');
    }
    await summary.press('Enter');
    await expect(stats.locator('.pool-depth')).toBeHidden();
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]);
    expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]);
  });
}
