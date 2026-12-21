// #225. A wallet cannot fix a pool without liquidity.
import { COPY } from '../src/copy/en.ts';
import { test } from './support/disconnected.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, expect, open } from './support/fixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';

for (const scale of [1, 2]) {
  test(`Swap blocks an empty pool and recovers at ${scale}x text`, async ({ page, node, watch }, info) => {
    if (scale > 1) await enlarge(page, scale, false, true);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    const pay = page.locator('#swap-pay');
    const action = page.locator('.swap-form .btn-cta');
    const warning = page.locator('#swap-issue');
    const reserves = node.reserves()!;
    await pay.focus();
    await page.keyboard.press('1');
    await expect(action).toHaveText(COPY['wallet.connectWallet']);
    await expect(action).toBeEnabled();

    node.tickWithReserves(0n, 0n);
    const lines = [COPY['err.noPool.main'], COPY['err.noPool.second']];
    await expect(warning.locator('p')).toHaveText(lines);
    await expect(action).toBeDisabled();
    await expect(action).toHaveAccessibleDescription(lines.join(' '));
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await warning.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expectUncovered(warning);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await info.attach(`no-pool-${width}-${scale}x.png`, {
        body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png',
      });
    }

    node.tickWithReserves(...reserves);
    await expect(warning).toBeEmpty();
    await expect(pay).toHaveValue('1');
    await expect(action).toHaveText(COPY['wallet.connectWallet']);
    await expect(action).toBeEnabled();
    expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]);
  });
}
