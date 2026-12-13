// Real Pool forms on a simulated network, with no injected wallet.
import { COPY } from '../src/copy/en.ts';
import { test } from './support/disconnected.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, expect, open } from './support/fixtures.ts';

for (const width of [320, 1280]) for (const size of [1, 2]) for (const tab of ['deposit', 'withdrawal']) {
  test(`Pool card, ${tab}, ${width}px, ${size * 100}% text`, async ({ page, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (size === 2) await enlarge(page, size, false);
    await open(page, '/pool', COPY['nav.pool']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    const add = tab === 'deposit';
    if (!add) await page.getByRole('radio', { name: COPY['pool.tab.remove'] }).check();
    const action = page.locator('form .btn-cta');
    const amount = page.locator(add ? '#pool-add-PDEX' : 'input[name="shares"]');
    const reason = add ? COPY['swap.cta.enterAmount'] : COPY['pool.cta.chooseAmount'];
    const capture = async (state: string) => {
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const body = await page.screenshot({ fullPage: true, animations: 'disabled' });
      await info.attach(`${tab}-${width}-${size}x-${state}.png`, { body, contentType: 'image/png' });
    };
    await expect(amount).toBeVisible();
    await capture('empty');
    await expect(action).toHaveText(add ? 'Add liquidity' : COPY['pool.tab.remove']);
    await expect(action).toBeDisabled();
    await expect(action).toHaveAccessibleDescription(reason);
    await expect(amount).toHaveAccessibleDescription(reason);
    await expect(page.locator('#pool-issue')).toBeVisible();
    await expect(page.locator('.pool-position')).toBeHidden();
    if (add) await expect(page.getByText(COPY['pool.risk.title'])).toBeVisible();
    await amount.fill('10');
    await expect(action).toHaveText(COPY['wallet.connectWallet']);
    await action.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText(COPY['wallet.get'], { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(action).toBeFocused();
    await expect(amount).toHaveValue('10');
    await capture('disconnected');
    expect(watch.pageErrors).toEqual([]);
  });
}
