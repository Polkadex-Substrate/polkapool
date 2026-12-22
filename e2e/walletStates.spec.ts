import { COPY } from '../src/copy/en.ts';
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
