import { COPY } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, open } from './support/fixtures.ts';
import { expect, test } from './support/flowFixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';

for (const [width, scale] of [[375, 1], [320, 1], [320, 2], [768, 1], [1280, 1]] as const) {
  test(`Swap touch targets and quote at ${width}px, ${scale}x text`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 812 });
    if (scale === 2) await enlarge(page, scale, false, true);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const menu = page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link');
    const wallet = page.locator('.wallet-menu').getByRole('button', { name: COPY['wallet.connectWallet'], exact: true });
    await expect(wallet).toBeVisible();
    await expect(menu.first()).toBeVisible();
    for (const target of [...await menu.all(), wallet]) {
      const box = (await target.boundingBox())!;
      expect.soft(Math.min(box.width, box.height), await target.innerText()).toBeGreaterThanOrEqual(44);
    }
    const pay = page.getByRole('textbox', { name: `${COPY['swap.pay']} PDEX` });
    await pay.fill('10');
    await expect(page.locator('.quote-essentials')).toHaveAttribute('aria-busy', 'false');
    await expect(page.getByText(COPY['swap.minimumReceived'], { exact: true })).toBeVisible();
    await expect(page.getByText(COPY['swap.networkFeeLabel'], { exact: true })).toBeVisible();
    const action = page.locator('.swap-form .cta-bar button');
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await info.attach(`swap-${width}-${scale}x.png`, { body: await page.screenshot(), contentType: 'image/png' });
    if (width === 375) await expect(action).toBeInViewport({ ratio: 1, timeout: 3000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    // The page scrolls in whole pixels, so a button brought just to the edge can keep a fraction of a pixel outside.
    await action.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await expect(action).toBeInViewport({ ratio: 1 });
    await expectUncovered(action);
  });
}
