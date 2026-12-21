// #225. A large price gap with an old confirmed reference must block review.
import { COPY, t } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { open } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';

test.use({ blockTimeMs: 0 });

for (const card of ['swap', 'deposit', 'withdrawal']) for (const scale of [1, 2]) {
  test(`Stale price reference on ${card} at ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    // Keep the confirmed block fixed while the best head advances past
    // the 20-block limit and the pool price changes by more than 5%.
    const confirmed = node.finalizedBlock();
    const [pdex, usdt] = node.reserves()!;
    for (let i = 0; i < 20; i++) node.tick();
    node.tickWithReserves(pdex, usdt * 9n / 10n);
    node.finalizedBlock = () => confirmed;
    let requests = 0;
    wallet.signPayload = () => { requests++; throw new Error('Unexpected wallet request'); };
    if (scale > 1) await enlarge(page, scale, false, true);
    const swap = card === 'swap';
    await open(page, swap ? '/' : '/pool', swap ? COPY['nav.swap'] : COPY['nav.pool']);
    await connectWallet(page, wallet);
    if (swap) {
      await page.getByRole('button', { name: COPY['swap.flip'], exact: true }).press('Enter');
      await page.locator('#swap-pay').fill('1');
    } else if (card === 'deposit') {
      await page.locator('#pool-add-PDEX').fill('1');
    } else {
      await page.getByRole('radio', { name: COPY['pool.tab.remove'] }).check();
      await page.getByRole('radio', { name: t('pool.remove.percentOf', { x: '25' }) }).check();
    }
    const issue = page.locator(swap ? '#swap-issue' : '#pool-issue');
    const action = page.locator(swap ? '.swap-form .btn-cta' : 'form .btn-cta');
    const reason = COPY['quote.referenceStale.main'];
    const retry = COPY['quote.referenceStale.second'];
    await expect(issue.locator('p')).toHaveText([reason, retry]);
    await expect(action).toBeDisabled();
    await expect(action).toHaveAccessibleDescription(reason + ' ' + retry);
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await issue.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expectUncovered(issue);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await info.attach(`stale-price-${card}-${width}-${scale}x.png`, {
        body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png',
      });
    }
    expect(requests).toBe(0);
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]);
  });
}
