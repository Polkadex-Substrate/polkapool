import { fileURLToPath } from 'node:url';
import { COPY } from '../src/copy/en.ts';
import { expectUncovered } from './support/screenVisibility.ts';
import { enlarge } from './support/enlarge.ts';
import { loadFixture } from './support/fakeChain.ts';
import { connection, expect, open } from './support/fixtures.ts';
import { test } from './support/flowFixtures.ts';
import { recoveryFixture } from './support/recoveryFixture.ts';

test.use({ chainFixture: recoveryFixture(loadFixture(fileURLToPath(new URL('../', import.meta.url)))) });

for (const [width, scale] of [[1280, 1], [390, 1], [320, 1], [320, 2]] as const) {
  test(`local balances follow keyboard selection at ${width}px and ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    const from = page.getByRole('combobox', { name: 'From Polkadex testnet' });
    const to = page.getByRole('combobox', { name: 'To Polkadex testnet' });
    await expect(from).toBeEnabled();
    await page.locator('#swap-pay').focus();
    await page.keyboard.press('Tab');
    await expect(from).toBeFocused();
    await page.keyboard.press('End');
    await expect(from).toHaveValue('USDT');
    await expect(to).toHaveValue('PDEX');
    await page.keyboard.press('Escape');
    await expect(from).toBeFocused();
    await page.evaluate(() => document.fonts.ready);
    for (const [side, field] of [['from', from], ['to', to]] as const) {
      if (side === 'to') {
        await page.keyboard.press('Tab');
        await expect(page.locator('.flip')).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(page.locator('#swap-receive')).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(to).toBeFocused();
        await expectUncovered(to);
      }
      const panel = field.locator('xpath=ancestor::div[contains(@class,"token-panel")]');
      await panel.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      if (width < 700 && scale === 1) {
        const amount = await panel.locator('input').boundingBox(), token = await field.boundingBox();
        expect(token!.x).toBeGreaterThan(amount!.x + amount!.width);
        expect(Math.abs(amount!.y + amount!.height / 2 - token!.y - token!.height / 2)).toBeLessThan(1);
      }
      if (width === 320 && side === 'from') {
        const box = await field.boundingBox(), flip = await page.locator('.flip').boundingBox();
        expect(box!.y + box!.height + 4, 'leave the focus outline clear of the flip button').toBeLessThan(flip!.y);
      }
      await expectUncovered(field);
      const chip = field.locator('+ .token-chip');
      await expect(chip).toContainText(side === 'from' ? 'tUSDT' : 'PDEX');
      await expect(chip).toContainText('Polkadex testnet');
      expect(await chip.evaluate(el => getComputedStyle(el).outlineStyle)).toBe('solid');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await info.attach(`local-${side}.png`, { body: await page.screenshot(), contentType: 'image/png' });
    }
    await page.keyboard.press('End');
    await expect(from).toHaveValue('PDEX');
    await expect(to).toHaveValue('USDT');
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]); expect(watch.pageErrors).toEqual([]);
  });
}
