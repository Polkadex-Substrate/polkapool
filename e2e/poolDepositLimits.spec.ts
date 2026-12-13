// #225. The scarce token need not be the one being typed.
import { COPY, t } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { PDEX_UNIT, USDT_UNIT } from './support/fakeNode.ts';
import { open } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';

test.use({ blockTimeMs: 0 });

for (const scarce of ['PDEX', 'tUSDT'] as const) test.describe(`Low ${scarce}`, () => {
  const native = scarce === 'PDEX';
  test.use({ funds: native ? { free: 3n * PDEX_UNIT } : { usdt: 5n * USDT_UNIT } });
  for (const [width, scale] of [[1280, 1], [320, 1], [320, 2]] as const) {
    test(`Pool deposit limits at ${width}px and ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
      let requests = 0;
      wallet.signPayload = () => { requests++; throw new Error('Unexpected wallet request'); };
      await page.setViewportSize({ width, height: 900 });
      if (scale > 1) await enlarge(page, scale, false, true);
      await open(page, '/pool', COPY['nav.pool']);
      await connectWallet(page, wallet);
      await page.evaluate(() => document.fonts.ready);
      const issue = page.locator('#pool-issue');
      const action = page.locator('form .btn-cta');
      const capture = async (name: string) => {
        await expect(action).toBeDisabled();
        await issue.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await expectUncovered(issue);
        for (const figure of await issue.locator('.review-number').all()) {
          expect(await figure.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        await info.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
      };
      const pdex = page.locator('#pool-add-PDEX');
      const usdt = page.locator('#pool-add-USDT');
      if (native) {
        await pdex.fill('0.000001');
        await expect(issue.locator('p')).toHaveText(['This amount is too small to get pool shares.', 'Check what you typed. Add at least 0.000002 PDEX.']);
        await expect(issue.locator('.review-number')).toHaveText('0.000002');
        await capture('minimum');
      }
      for (const [field, max] of [[pdex, native ? '1.98152 PDEX' : '9.999999 PDEX'], [usdt, native ? '0.99076 tUSDT' : '4.999999 tUSDT']] as const) {
        await field.fill('20');
        await expect(action).toHaveText(t('pool.cta.notEnough', { asset: scarce }));
        const min = native ? '1 PDEX' : '0.000001 tUSDT';
        await expect(issue.locator('p')).toHaveText([
          `Not enough ${scarce} for this deposit.`,
          (native ? '' : 'Check what you typed. ') + `Add at most ${max}. Keep ${min} in your wallet. You pay the network fee in PDEX.` +
            (native ? ' You cannot use staked or locked PDEX.' : ''),
        ]);
        await expect(issue.locator('.review-number')).toHaveText([max.split(' ')[0]!, min.split(' ')[0]!]);
        await capture(scarce + '-' + max.split(' ')[1]);
      }
      await page.locator('.token-panel').filter({ has: usdt }).getByRole('button', { name: COPY['swap.max'] }).click();
      await expect(usdt).toHaveValue(native ? '0.99076' : '4.999999');
      await expect(action).toHaveText(COPY['pool.cta.reviewAdd']);
      await expect(action).toBeEnabled();
      expect(requests).toBe(0);
      expect(wallet.signed).toHaveLength(0);
      expect(node.included).toHaveLength(0);
      expect(watch.pageErrors).toEqual([]);
      expect(watch.consoleErrors).toEqual([]);
      expect(watch.strayRequests).toEqual([]);
    });
  }
});
