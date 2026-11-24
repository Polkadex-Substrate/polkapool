import { COPY } from '../src/copy/en.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';
import { showWalletMinimum } from './support/walletMinimum.ts';

for (const poolShares of [false, true]) {
  test.describe(poolShares ? 'wallet holding pool shares' : 'wallet without consumers', () => {
    test.use({ poolShares });
    for (const width of [320, 1280]) {
      test(`below-minimum warning or refusal at ${width}px`, async ({ page, wallet, node, watch }) => {
        await page.setViewportSize({ width, height: 800 });
        await open(page, '/', COPY['nav.swap']);
        await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
        await connectWallet(page, wallet);
        await showWalletMinimum(page, poolShares);
        if (poolShares) {
          await page.getByRole('button', { name: COPY['swap.max'], exact: true }).click();
          await expect(page.getByRole('button', { name: COPY['swap.review'], exact: true })).toBeEnabled();
        }
        expect(wallet.signed).toHaveLength(0);
        expect(node.included).toHaveLength(0);
        expect(watch.pageErrors).toEqual([]);
        expect(watch.consoleErrors).toEqual([]);
        expect(watch.strayRequests).toEqual([]);
      });
    }
  });
}
