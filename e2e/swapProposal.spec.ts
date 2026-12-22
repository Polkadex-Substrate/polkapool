// The approved Swap design (#223 and #224) against the real form.
// Use the production bundle and a fake network. No wallet is injected.
import { COPY } from '../src/copy/en.ts';
import { connection, expect, open } from './support/fixtures.ts';
import { enlarge } from './support/enlarge.ts';
import { captureSwap } from './support/swapProposal.ts';
import { expectUncovered } from './support/screenVisibility.ts';
import { test } from './support/disconnected.ts';

for (const width of [320, 1280]) for (const size of [1, 2]) {
  test(`Swap design, no wallet, ${width}px, ${size * 100}% text`, async ({ page, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (size === 2) await enlarge(page, size, false);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    const primary = page.locator('.swap-form .btn-cta');
    await expect(primary).toHaveText(COPY['nav.swap']);
    await expect(primary).toBeDisabled();
    await expect(primary).toHaveAccessibleDescription(COPY['swap.cta.enterAmount']);
    await expect(page.getByRole('banner').getByRole('button', { name: COPY['wallet.connectWallet'] })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(page.locator('#swap-amount-hint')).toBeHidden();
    for (const field of ['#swap-pay', '#swap-receive']) {
      await expect(page.locator(field)).toHaveAccessibleDescription(/Enter either amount/);
    }
    await captureSwap(page, info, width, `empty-${size}x`);
    const routes = page.getByText(COPY['route.group'], { exact: true });
    const buy = page.getByRole('group', { name: 'From' }).getByRole('radio', { name: 'tUSDT on Sepolia' });
    await expect(buy).toBeHidden();
    await routes.focus(); await page.keyboard.press('Enter'); await expect(buy).toBeVisible();
    await page.keyboard.press('Enter'); await expect(buy).toBeHidden();
    await page.locator('#swap-pay').fill('10');
    await expect(primary).toHaveText(COPY['swap.cta.connect']);
    const background = () => primary.evaluate(button => getComputedStyle(button).backgroundColor);
    const pink = await background();
    await primary.focus(); await page.keyboard.press('Enter');
    await expect(page.getByText(COPY['wallet.get'], { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Refresh page' })).not.toHaveCSS('background-color', pink);
    expect(await background()).not.toBe(pink);
    await page.keyboard.press('Escape');
    await expect(primary).toHaveCSS('background-color', pink);
    await expect(page.locator('#swap-pay')).toHaveValue('10');
    await expect(primary).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await captureSwap(page, info, width, `disconnected-${size}x`);
    expect(watch.pageErrors).toEqual([]);
  });
}

for (const height of [568, 320]) {
  test(`Swap at 320x${height} with doubled text keeps both amounts and the error clear of the action`, async ({ page, watch }, info) => {
    await page.setViewportSize({ width: 320, height });
    await enlarge(page, 2, false);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await page.locator('#swap-pay').focus();
    await page.keyboard.press('0');
    const warning = page.locator('#swap-issue');
    await expect(warning).toHaveText(COPY['err.zeroAmount.main']);
    await expect(page.locator('.swap-form .btn-cta')).toBeDisabled();
    await page.evaluate(() => document.fonts.ready.then(() => window.scrollTo({ top: 0, behavior: 'instant' })));
    const action = page.locator('.swap-form .cta-bar');
    for (const selector of ['#swap-pay', '#swap-receive', '#swap-issue']) {
      const target = page.locator(selector);
      await target.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expectUncovered(target);
      const bottom = await target.evaluate(el => el.getBoundingClientRect().bottom);
      expect(await action.evaluate(el => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(bottom);
      await info.attach(`${selector.slice(1)}-320x${height}.png`, {
        body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png',
      });
    }
    expect(watch.pageErrors).toEqual([]);
  });
}
