import { blake2AsU8a } from '@polkadot/util-crypto';
import { encodeSs58 } from '../src/core/encoding/ss58.ts';
import { COPY, t } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { expectUncovered } from './support/screenVisibility.ts';
import { connection, expect, open, test } from './support/fixtures.ts';

for (const [width, scale] of [[1280, 1], [320, 1], [320, 2]] as const) {
  test(`hidden accounts keep one network instruction at ${width}px and ${scale * 100}% text`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 800 });
    if (scale === 2) await enlarge(page, scale, false);
    await page.addInitScript(account => {
      let reads = 0;
      Object.assign(window, { injectedWeb3: { 'polkadot-js': {
        enable: async () => ({ accounts: { get: async () => [++reads === 1 ? account : { ...account, genesisHash: '0x' + '22'.repeat(32) }] }, signer: {} }),
      } } });
    }, {
      address: encodeSs58(new Uint8Array(32).fill(1), d => blake2AsU8a(d, 512)),
      genesisHash: '0x3920bcb4960a1eef5580cd5367ff3f430eef052774f78468852f7b9cb39f8a3c',
    });
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    const trigger = page.getByRole('banner').getByRole('button', { name: COPY['wallet.connectWallet'] });
    await trigger.focus(); await page.keyboard.press('Enter');
    const menu = page.getByRole('group', { name: COPY['wallet.chooseWallet'] });
    await menu.getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }).focus();
    await page.keyboard.press('Enter');
    const refresh = menu.getByRole('button', { name: COPY['wallet.refresh'] });
    await expect(refresh).toBeVisible();
    await info.attach('wallet-guidance', { body: width === 1280 ? await menu.screenshot() : await page.screenshot(), contentType: 'image/png' });
    await expect(menu).toContainText('one account set to Polkadex mainnet');
    await expect(menu.getByText(COPY['wallet.notListed'])).toHaveCount(0);
    await expect(menu.getByRole('option')).toHaveCount(0);
    expect(await menu.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.keyboard.press('Tab');
    await expect(refresh).toBeFocused();
    await expectUncovered(refresh);
    if (scale === 2) await info.attach('wallet-refresh', { body: await page.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Enter');
    await expect(menu).toContainText('one account set to another network');
    await page.keyboard.press('Escape'); await expect(trigger).toBeFocused();
  });
}
