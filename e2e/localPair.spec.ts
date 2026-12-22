import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TokenIcon } from '../src/ui/icons.tsx';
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
    const from = page.getByRole('button', { name: /^From (PDEX|tUSDT) Polkadex testnet$/ });
    const to = page.getByRole('button', { name: /^To (PDEX|tUSDT) Polkadex testnet$/ });
    await expect(from).toBeEnabled();
    await expect(from).toHaveAccessibleName('From PDEX Polkadex testnet');
    await expect(to).toHaveAccessibleName('To tUSDT Polkadex testnet');
    await page.locator('#swap-pay').focus();
    await page.keyboard.press('Tab');
    await expect(from).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expect(from).toHaveAttribute('value', 'USDT');
    await expect(to).toHaveAttribute('value', 'PDEX');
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
      const chip = field;
      await expect(chip).toContainText(side === 'from' ? 'tUSDT' : 'PDEX');
      await expect(chip).toContainText('Polkadex testnet');
      await expect(chip).toHaveAccessibleName(side === 'from' ? 'From tUSDT Polkadex testnet' : 'To PDEX Polkadex testnet');
      expect(await chip.evaluate(el => getComputedStyle(el).outlineStyle)).toBe('solid');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await info.attach(`local-${side}.png`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
    }
    await page.keyboard.press('Enter');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expect(from).toHaveAttribute('value', 'PDEX');
    await expect(to).toHaveAttribute('value', 'USDT');
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]); expect(watch.pageErrors).toEqual([]);
  });
}

for (const width of [320, 1280]) {
  test.describe(`Swap menu at ${width}px`, () => {
    test.use({ hasTouch: true });
    test('touch and mouse select local tokens without sending', async ({ page, wallet, node }, info) => {
      await page.setViewportSize({ width, height: 800 });
      await open(page, '/', COPY['nav.swap']);
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
      const from = page.getByRole('button', { name: /^From (PDEX|tUSDT) Polkadex testnet$/ });
      await from.tap();
      const menu = page.getByRole('listbox', { name: 'From Polkadex testnet' });
      const usdt = menu.getByRole('option', { name: 'tUSDT Polkadex testnet' });
      await expect(usdt).toBeInViewport();
      await expect(usdt).toHaveAccessibleName('tUSDT Polkadex testnet');
      await expect(menu.getByRole('option').first()).toHaveAccessibleName('PDEX Polkadex testnet');
      const chip = (await from.boundingBox())!, list = (await menu.boundingBox())!;
      expect(list.y).toBeGreaterThanOrEqual(chip.y + chip.height);
      expect(list.y - chip.y - chip.height).toBeLessThanOrEqual(width === 320 ? 20 : 10);
      await expect(menu.locator('img')).toHaveCount(2);
      await expect.poll(() => menu.locator('img').evaluateAll(images =>
        images.every(img => (img as HTMLImageElement).naturalWidth > 0))).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await info.attach(`token-menu-${width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
      await usdt.tap();
      await expect(from).toHaveAttribute('value', 'USDT');
      await from.click();
      await menu.getByRole('option', { name: 'PDEX Polkadex testnet' }).click();
      await expect(from).toHaveAttribute('value', 'PDEX');
      expect(wallet.signed).toHaveLength(0);
      expect(node.included).toHaveLength(0);
    });
  });
}

// Playwright loads shared components in Node for tracker and recovery screenshots.
test('token artwork resolves during server rendering without a Vite SVG loader', () => {
  for (const asset of ['PDEX', 'USDT'] as const) {
    const html = renderToStaticMarkup(createElement(TokenIcon, { asset }));
    expect(html).toContain('/' + asset.toLowerCase() + '.svg');
    expect(html).toContain('alt=""');
  }
});
