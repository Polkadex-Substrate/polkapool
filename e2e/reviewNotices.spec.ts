// #225. Compare the real review sheets on an idle, local fixture chain.
import { COPY, t } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';

test.use({ blockTimeMs: 0 });

for (const mode of ['swap', 'add', 'remove'] as const) {
  for (const [width, scale] of [[1280, 1], [320, 1], [320, 2]] as const) {
    test(`${mode} review fees and stalled check at ${width}px, ${scale}x`, async ({ page, wallet, watch }, info) => {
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
      await page.getByRole('button', { name: review, exact: true }).click();
      const sheet = page.getByRole('dialog');
      const fee = sheet.getByText(COPY[swap ? 'swap.networkFeeNote' : 'pool.networkFeeNote'], { exact: true });
      const capture = async (name: string) => {
        expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        await info.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
      };
      await expect(fee).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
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

      // Move only the monotonic clock beyond the stall limit, with no new blocks.
      const confirm = COPY[swap ? 'swap.confirm' : mode === 'add' ? 'pool.confirmAdd' : 'pool.confirmRemove'];
      await page.evaluate(() => {
        const now = performance.now.bind(performance);
        performance.now = () => now() + 120_000;
      });
      await sheet.getByRole('button', { name: confirm, exact: true }).click();
      const alert = sheet.getByRole('alert').filter({ hasText: COPY['review.notConfirmedStalled'] });
      await expect(alert).toBeVisible();
      await alert.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await capture('stalled');
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      expect(wallet.signed).toHaveLength(0);
      expect(watch.pageErrors).toEqual([]);
      expect(watch.consoleErrors).toEqual([]);
      expect(watch.strayRequests).toEqual([]);
    });
  }
}
