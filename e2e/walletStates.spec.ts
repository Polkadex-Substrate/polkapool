import { COPY } from '../src/copy/en.ts';
import { test as disconnected } from './support/disconnected.ts';
import { connection, expect, open, test } from './support/fixtures.ts';

test.use({ viewport: { width: 320, height: 700 } });

for (const detected of [true, false]) {
  const state = detected ? 'wallet-present' : 'wallet-missing';
  test(`${state} shows a single-line title at 320px`, async ({ page }, info) => {
    if (detected) await page.addInitScript(() => {
      Object.assign(window, { injectedWeb3: {
        'polkadot-js': { enable: async () => ({ accounts: { get: async () => [] }, signer: {} }) },
      } });
    });
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    const trigger = page.getByRole('banner').getByRole('button', { name: COPY['wallet.connectWallet'] });
    await trigger.click();
    const name = detected ? 'Choose a wallet' : 'No Polkadex wallet detected';
    const menu = page.getByRole('group', { name });
    const title = menu.getByRole('heading', { name, exact: true });
    await expect(title).toBeVisible();
    if (detected) await expect(menu.getByRole('button', { name: /polkadot.js/i })).toBeVisible();
    else await expect(menu.getByRole('button', { name: 'Refresh page' })).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => true));
    expect(await title.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects().length === 1 && el.scrollWidth <= el.clientWidth;
    })).toBe(true);
    await info.attach(state, { body: await page.screenshot(), contentType: 'image/png' });
    await menu.getByRole('button', { name: COPY['wallet.close'] }).click();
    await expect(trigger).toBeFocused();
  });
}

test('wallet setup takes priority over the return link until dismissed', async ({ page }) => {
  await open(page, '/no-such-page', COPY['shell.notFound']);
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  const link = page.getByRole('link', { name: COPY['shell.backToSwap'] });
  const pink = await link.evaluate(el => getComputedStyle(el).backgroundColor);
  await page.getByRole('banner').getByRole('button', { name: COPY['wallet.connectWallet'] }).click();
  await expect(page.getByRole('button', { name: 'Refresh page' })).not.toHaveCSS('background-color', pink);
  await expect(link).not.toHaveCSS('background-color', pink);
  await page.keyboard.press('Escape');
  await expect(link).toHaveCSS('background-color', pink);
});

for (const width of [320, 1280]) {
  disconnected(`toolbar help and passive wallet discovery at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 800 });
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await page.getByRole('banner').getByRole('button', { name: COPY['wallet.connectWallet'] }).click();
    await expect(page.locator('.swap-form .btn-cta')).toHaveText(COPY['nav.swap']);
    const menu = page.locator('.wallet-panel');
    await expect(menu.getByText(/browser toolbar/)).toBeVisible();
    const refresh = menu.getByRole('button', { name: 'Refresh page' });
    await expect(refresh).toHaveCSS('text-decoration-line', 'underline');
    await expect(refresh).toBeInViewport();
    expect(await menu.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await info.attach(`toolbar-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    await page.evaluate(() => {
      Object.assign(window, { injectedWeb3: { talisman: { enable: () => { throw new Error('unexpected access'); } } } });
      window.dispatchEvent(new Event('focus'));
    });
    await expect(menu.getByRole('button', { name: /Connect Talisman/ })).toBeVisible();
    await expect(refresh).toHaveCount(0);
    await info.attach(`detected-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
  });
}
