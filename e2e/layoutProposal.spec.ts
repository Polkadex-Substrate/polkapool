// #225. Exercise the working form with simulated wallets and networks.
import { COPY } from '../src/copy/en.ts';
import { test } from './support/disconnected.ts';
import { connection, expect, open } from './support/fixtures.ts';
import { checkMoveCard } from './support/layoutProposal.ts';

for (const width of [320, 390, 1280]) for (const state of ['incoming', 'outgoing'] as const) {
  test(`Move card, ${state}, ${width}px`, async ({ page, watch }, info) => {
    await page.setViewportSize({ width, height: 800 });
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await page.getByRole('button', { name: COPY['move.across'], exact: true }).click();
    await page.getByRole('combobox', { name: COPY['move.direction'], exact: true }).selectOption(state === 'incoming' ? 'in' : 'out');
    const action = page.locator('form .btn-cta');
    await expect(action).toHaveText(COPY['move.review']);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const capture = async (stage: string) => {
      const body = await page.screenshot({ fullPage: true, animations: 'disabled' });
      await info.attach(`${state}-${width}-${stage}.png`, { body, contentType: 'image/png' });
    };
    await expect(page.locator('.move-details > summary')).toBeVisible();
    await expect(page.locator('.move-steps')).toBeHidden();
    await expect(page.locator('.recipient-choice input')).toBeHidden();
    const wallets = page.locator('.move-fields > .move-wallets');
    await expect(wallets.getByRole('button')).toHaveCount(2);
    const first = page.locator('.move-fields .token-panel').first();
    expect(await wallets.evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThan(
      await first.evaluate(el => el.getBoundingClientRect().top));
    const eta = page.locator('.move-card .quote-summary > .small');
    await expect(eta).toHaveText(state === 'incoming' ? 'Most moves take about 20 minutes' : 'Funds can arrive in about 5 minutes');
    if (width === 390) {
      expect(await eta.evaluate(el => {
        const r = document.createRange(); r.selectNodeContents(el);
        return r.getClientRects().length;
      })).toBe(1);
    }
    await expect(page.locator('.move-card .quote-summary > .row span')).toHaveText('-');
    await expect(page.getByText(COPY['move.enterAmount'], { exact: true })).toHaveCSS('position', 'absolute');
    await capture('compact');
    await checkMoveCard(page);
    await expect(page.getByRole('button', { name: COPY['move.connectEthereum'] })).toBeVisible();
    await expect(page.getByRole('button', { name: COPY['move.connectPolkadex'] })).toBeVisible();
    await expect(action).toBeDisabled();
    await expect(action).toHaveAccessibleDescription(COPY['move.enterAmount']);
    await expect(action).toHaveText(COPY['move.review']);
    await expect(page.getByText(COPY['move.separate'], { exact: true })).toBeVisible();
    await expect(page.getByRole('combobox', { name: COPY['move.direction'], exact: true })).toHaveValue(state === 'incoming' ? 'in' : 'out');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await capture('working');
    expect(watch.pageErrors).toEqual([]);
  });
}
