// #225. Compare the real review sheets on an idle, local fixture chain.
import type { Locator } from '@playwright/test';
import { shortAddress } from '../src/features/swap/format.ts';
import { E2E_ACCOUNT_NAME } from './support/wallet.ts';
import { COPY, t } from '../src/copy/en.ts';
import { expectUncovered } from './support/screenVisibility.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';

test.use({ blockTimeMs: 0 });

for (const mode of ['swap', 'add', 'remove'] as const) {
  for (const [width, scale] of [[1280, 1], [320, 1], [320, 2]] as const) {
    test(`${mode} review fees and stalled check at ${width}px, ${scale}x`, async ({ page, wallet, watch, node }, info) => {
      let requests = 0;
      wallet.signPayload = () => { requests++; throw new Error('Unexpected wallet request'); };
      const swap = mode === 'swap';
      await page.setViewportSize({ width, height: 850 });
      if (scale !== 1) await enlarge(page, scale, false, true);
      await open(page, swap ? '/' : '/pool', swap ? COPY['nav.swap'] : COPY['nav.pool']);
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
      await connectWallet(page, wallet);
      if (mode === 'remove') {
        await page.getByRole('radio', { name: COPY['pool.tab.remove'] }).check();
        await page.getByRole('radio', { name: t('pool.remove.percentOf', { x: '50' }) }).check();
      } else {
        const label = COPY[swap ? 'swap.pay' : 'pool.add.label'];
        await page.getByRole('textbox', { name: `${label} PDEX` }).fill('10');
      }
      const review = COPY[swap ? 'swap.review' : mode === 'add' ? 'pool.cta.reviewAdd' : 'pool.cta.reviewRemove'];
      const openReview = page.getByRole('button', { name: review, exact: true });
      await expect(openReview).toBeEnabled();
      if (!swap) {
        await page.evaluate(() => document.fonts.ready);
        await openReview.focus();
        await openReview.evaluate(el => el.scrollIntoView({ block: 'center' }));
        await expectUncovered(openReview);
        await expect(openReview).toBeFocused();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await info.attach('open-review', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
        await page.keyboard.press('Enter');
      } else await openReview.click();
      const sheet = page.getByRole('dialog');
      const fee = sheet.getByText(COPY[swap ? 'swap.networkFeeNote' : 'pool.networkFeeNote'], { exact: true });
      const capture = async (name: string) => {
        expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        await info.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
      };
      await expect(fee).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      if (!swap) {
        const title = COPY[mode === 'add' ? 'pool.review.addTitle' : 'pool.review.removeTitle'];
        await expect(sheet).toHaveAccessibleName(title);
        await expectUncovered(sheet.getByRole('heading', { name: title, exact: true }));
      }
      await capture('review');
      await fee.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await capture('fee');
      if (!swap) {
        const notes = mode === 'add'
          ? [COPY['pool.review.minAddedNote'], COPY['pool.review.risk']]
          : [COPY['pool.review.minReceivedNote'], COPY['pool.review.keepsMinimum']];
        for (const [index, text] of notes.entries()) {
          const note = sheet.getByText(text, { exact: true });
          await note.evaluate(el => el.scrollIntoView({ block: 'center' }));
          await expect(note).toBeInViewport({ ratio: 0.98 });
          await capture(index === 0 ? 'price-limit' : 'pool-note');
        }
      }

      const show = async (target: Locator, name: string) => {
        await target.evaluate(el => el.scrollIntoView({ block: 'center' }));
        await expectUncovered(target);
        await capture(name);
      };
      const limit = sheet.getByText(COPY['swap.protection'], { exact: true });
      await expect(limit.locator('..').locator('dd')).toHaveText('0.5%');
      await show(limit, 'protection');
      await show(sheet.getByText(t('swap.recipientSelf', {
        name: E2E_ACCOUNT_NAME, address: shortAddress(wallet.address),
      }), { exact: true }), 'recipient');
      await show(sheet.getByText(COPY['quote.singleSource.main'], { exact: true }), 'connection');
      const summary = sheet.locator('summary');
      await expect(summary).toHaveText(COPY['swap.details']);
      await summary.focus();
      await expect(summary).toBeFocused();
      await show(summary, 'details');
      await summary.press('Enter');
      const method = swap ? 'swapExactTokensForTokens' : mode === 'add' ? 'addLiquidity' : 'removeLiquidity';
      const call = 'assetConversion.' + method;
      const prompt = sheet.getByText(t('swap.details.call', { call }), { exact: true });
      await expect(prompt).toBeVisible();
      expect(await prompt.evaluate(el => el.scrollWidth - el.clientWidth), 'The full call name must fit').toBeLessThanOrEqual(1);
      await show(prompt, 'call');
      await show(sheet.getByText(COPY['swap.details.callData'], { exact: true }), 'data');
      await expect(sheet.locator('pre.call').last()).toHaveText(/^0x[0-9a-f]+$/i);
      await summary.press('Enter');
      await expect(sheet.locator('pre.call').last()).toBeHidden();

      // Move only the monotonic clock beyond the stall limit, with no new blocks.
      const confirm = COPY[swap ? 'swap.confirm' : mode === 'add' ? 'pool.confirmAdd' : 'pool.confirmRemove'];
      const action = sheet.getByRole('button', { name: confirm, exact: true });
      if (!swap) {
        await expect(action).toBeEnabled();
        await action.focus();
        await action.evaluate(el => el.scrollIntoView({ block: 'center' }));
        await expectUncovered(action);
        await expect(action).toBeFocused();
        await capture('confirm');
      }
      await page.evaluate(() => {
        const now = performance.now.bind(performance);
        performance.now = () => now() + 120_000;
      });
      await action.click();
      const alert = sheet.getByRole('alert').filter({ hasText: COPY['review.notConfirmedStalled'] });
      await expect(alert).toBeVisible();
      await alert.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await capture('stalled');
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      expect(requests).toBe(0);
      expect(node.included).toHaveLength(0);
      expect(wallet.signed).toHaveLength(0);
      expect(watch.pageErrors).toEqual([]);
      expect(watch.consoleErrors).toEqual([]);
      expect(watch.strayRequests).toEqual([]);
    });
  }
}
