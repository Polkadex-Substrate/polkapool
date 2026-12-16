// #225. Delay only the test account's reads on the in-memory chain.
import type { Locator } from '@playwright/test';
import { COPY } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';

test.use({ blockTimeMs: 0 });

for (const card of ['swap', 'pool'] as const) {
  for (const [width, scale] of [[1280, 1], [320, 1], [320, 2]] as const) {
    test(`${card} waiting for balances and fee at ${width}px with ${scale}x text`, async ({ page, chain, wallet, watch }, info) => {
      await page.setViewportSize({ width, height: 900 });
      if (scale === 2) await enlarge(page, 2, false, true);
      const attach = chain.attach!;
      const pending = { balance: [] as Array<() => void>, fee: [] as Array<() => void> };
      const swap = card === 'swap';
      // Pool waits for the entire block read before checking the fee.
      const held = { balance: swap, fee: true };
      function release(kind: keyof typeof held) {
        held[kind] = false;
        for (const send of pending[kind].splice(0)) send();
      }
      chain.attach = send => {
        const served = attach(send);
        return { close: () => served.close(), message(text) {
          const { method, params } = JSON.parse(text);
          if (held.balance && ['state_queryStorageAt', 'state_getStorage'].includes(method) && text.includes(wallet.publicKey.slice(2))) {
            pending.balance.push(() => served.message(text));
          } else if (held.fee && method === 'state_call' && params[0] === 'TransactionPaymentApi_query_info') {
            pending.fee.push(() => served.message(text));
          } else served.message(text);
        } };
      };
      await open(page, swap ? '/' : '/pool', COPY[swap ? 'nav.swap' : 'nav.pool']);
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
      await connectWallet(page, wallet);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const amount = page.locator(swap ? '#swap-pay' : '#pool-add-PDEX');
      const review = page.locator('.swap-form .cta-bar button');
      const issue = page.locator('#' + card + '-issue');
      async function capture(name: string, message: Locator) {
        await message.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await expectUncovered(message);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
        await info.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
      }
      try {
        await amount.fill('10');
        for (const kind of ['balance', 'fee'] as const) {
          if (!held[kind]) continue;
          const message = issue.getByText(COPY[kind === 'balance' ? 'swap.readingBalances' : 'swap.estimatingFee'], { exact: true });
          await expect(message).toBeVisible();
          await expect.poll(() => pending[kind].length).toBeGreaterThan(0);
          await expect(review).toBeDisabled();
          await capture(kind, message);
          if (kind === 'balance') {
            await page.locator('.chip-button').press('Enter');
            const panel = page.getByRole('region', { name: COPY['wallet.balances'] });
            await capture('wallet', panel.getByText(COPY['swap.readingBalances'], { exact: true }));
            await page.keyboard.press('Escape');
            await expect(panel).toBeHidden();
          }
          release(kind);
        }
        await expect(review).toBeEnabled();
        await expect(amount).toHaveValue('10');
        await expect(issue).toBeEmpty();
        expect(wallet.signed).toHaveLength(0);
        expect(watch.strayRequests).toEqual([]);
        expect(watch.pageErrors).toEqual([]);
      } finally {
        release('balance');
        release('fee');
      }
    });
  }
}
