// #225. Check the shared warning on the real forms without an injected wallet.
import { COPY } from '../src/copy/en.ts';
import { test } from './support/disconnected.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, expect, open } from './support/fixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';

for (const card of ['swap', 'deposit', 'withdrawal']) for (const size of [1, 2]) {
  test(`Zero amount on ${card} at ${size}x text`, async ({ page, watch }, info) => {
    if (size === 2) await enlarge(page, size, false, true);
    const swap = card === 'swap';
    await open(page, swap ? '/' : '/pool', swap ? COPY['nav.swap'] : COPY['nav.pool']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    if (card === 'withdrawal') await page.getByRole('radio', { name: COPY['pool.tab.remove'] }).check();
    const field = page.locator(swap ? '#swap-pay' : card === 'deposit' ? '#pool-add-PDEX' : 'input[name="shares"]');
    const action = page.locator(swap ? '.swap-form .btn-cta' : 'form .btn-cta');
    const warning = page.locator(swap ? '#swap-issue' : '#pool-issue');
    await field.focus();
    await page.keyboard.press('0');
    const message = COPY['err.zeroAmount.main'];
    await expect(warning).toHaveText(message);
    await expect(action).toBeDisabled();
    await expect(action).toHaveAccessibleDescription(message);
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await warning.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expectUncovered(warning);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await info.attach(`zero-${card}-${width}-${size}x.png`, {
        body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png',
      });
    }
    expect(watch.pageErrors).toEqual([]);
  });
}
