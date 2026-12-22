import { COPY } from '../src/copy/en.ts';
import { test } from './support/disconnected.ts';
import { connection, expect, open } from './support/fixtures.ts';

for (const width of [320, 390, 1280]) {
  for (const [path, title, ids] of [
    ['/', COPY['nav.swap'], ['swap-pay', 'swap-receive']],
    ['/pool', COPY['nav.pool'], ['pool-add-PDEX', 'pool-add-USDT']],
  ] as const) {
    test(`${title} shows keyboard focus only around the amount card at ${width}px`, async ({ page, watch }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, path, title);
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
      for (const id of ids) {
        const field = page.locator('#' + id);
        const card = page.locator('.token-panel').filter({ has: field });
        await field.focus();
        await page.keyboard.press('Tab');
        await expect(field).not.toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(field).toBeFocused();
        await expect(field).toHaveCSS('outline-style', 'none');
        await expect(field).toHaveCSS('box-shadow', 'none');
        await expect(field).toHaveCSS('border-top-width', '0px');
        await expect(card).toHaveCSS('border-color', 'rgb(230, 0, 122)');
        await expect(card).toHaveCSS('border-style', 'solid');
        await expect(field).toBeInViewport();
        await info.attach(`${id}-${width}`, { body: await page.screenshot({ fullPage: true, animations: 'disabled' }), contentType: 'image/png' });
      }
      expect(watch.pageErrors).toEqual([]);
    });
  }
}
