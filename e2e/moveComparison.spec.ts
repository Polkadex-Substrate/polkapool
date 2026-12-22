import { COPY } from '../src/copy/en.ts';
import { test } from './support/disconnected.ts';
import { connection, expect, open } from './support/fixtures.ts';
import { previewMove } from './support/previewMove.ts';

for (const width of [1280, 390]) for (const direction of ['in', 'out']) {
  test(`Move comparison ${direction} at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 844 });
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await page.getByRole('button', { name: COPY['move.across'], exact: true }).click();
    await page.getByLabel(COPY['move.direction'], { exact: true }).selectOption(direction);
    const card = page.locator('.move-card');
    await expect(card.locator('.move-wallets button')).toHaveCount(2);
    await expect(card.locator(direction === 'in' ? 'input[placeholder="es"]' : 'input[placeholder="0x"]')).toBeVisible();
    const capture = async (stage: string) => {
      await page.evaluate(async () => { await document.fonts.ready; window.scrollTo(0, 0); });
      await info.attach(`move-${direction}-${width}-${stage}.png`, {
        body: await page.screenshot({ fullPage: true, animations: 'disabled' }), contentType: 'image/png',
      });
    };
    await capture('before');
    const clone = await card.evaluateHandle(previewMove, direction === 'in');
    await card.evaluate((source, copy) => source.replaceWith(copy), clone);
    await expect(card.locator('.token-panel > button:first-child')).toHaveText(
      direction === 'in' ? [COPY['move.connectEthereum'], COPY['move.connectPolkadex']]
        : [COPY['move.connectPolkadex'], COPY['move.connectEthereum']]);
    await expect(card.getByText(COPY['move.expiryNoteNone'])).toBeHidden();
    await expect(card.locator('button[type=submit]')).toBeDisabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(card.getByText(COPY['move.linked'])).toBeHidden();
    if (direction === 'out') await expect(card.locator('input[type=checkbox]')).toBeHidden();
    for (const summary of await card.locator('summary').all()) {
      expect(await summary.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    }
    await capture('proposal');
    await card.locator('details').evaluateAll(items => items.forEach(item => item.setAttribute('open', '')));
    await expect(card.getByText(COPY['move.expiryNoteNone'])).toBeVisible();
    await expect(card.locator('details input[placeholder]')).toBeVisible();
    await capture('expanded');
  });
}
