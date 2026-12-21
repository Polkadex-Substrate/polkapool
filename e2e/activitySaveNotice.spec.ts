import type { Locator } from '@playwright/test';
import { activityKey } from '../src/core/activity/activity.ts';
import { COPY } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';

test.use({ blockTimeMs: 0 });

for (const card of ['swap', 'pool'] as const) for (const scale of [1, 2]) {
  test(`${card} shows a local save warning after wallet rejection at ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    const swap = card === 'swap';
    if (scale > 1) await enlarge(page, scale, false, true);
    await page.addInitScript(key => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, value) {
        if (this === localStorage && k === key) throw new DOMException('test quota', 'QuotaExceededError');
        set.call(this, k, value);
      };
    }, activityKey(NET.id));
    let requests = 0;
    wallet.signPayload = () => { requests++; throw new Error('User rejected'); };
    await open(page, swap ? '/' : '/pool', COPY[`nav.${card}`]);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await page.getByRole('textbox', { name: `${COPY[swap ? 'swap.pay' : 'pool.add.label']} PDEX` }).fill('10');
    await page.getByRole('button', { name: COPY[swap ? 'swap.review' : 'pool.cta.reviewAdd'] }).click();
    const review = page.getByRole('dialog', { name: COPY[swap ? 'swap.reviewTitle' : 'pool.review.addTitle'] });
    await review.getByRole('button', { name: COPY[swap ? 'swap.confirm' : 'pool.confirmAdd'] }).click();

    const capture = async (warning: Locator, name: string) => {
      await expect(warning).toBeVisible();
      for (const width of [1280, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        await warning.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await expectUncovered(warning);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        await info.attach(`${name}-${card}-${width}-${scale}x.png`, {
          body: await warning.screenshot({ animations: 'disabled' }), contentType: 'image/png',
        });
      }
    };
    const status = page.locator('.tracker-status[role="status"][aria-live="polite"]');
    await expect(status.getByText(COPY['err.walletRejected.main'], { exact: true })).toBeVisible();
    await capture(status, 'cancelled');
    expect(node.calls.filter(method => method === 'author_submitExtrinsic' || method === 'author_submitAndWatchExtrinsic')).toEqual([]);
    expect(requests).toBe(1);
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    await page.getByRole('button', { name: COPY[`${card}.again`] }).press('Enter');

    const warning = page.locator(`#${card}-issue[role="status"][aria-live="polite"]`).getByText(COPY['activity.notSaved'], { exact: true });
    await capture(warning, 'save');
    expect(watch.pageErrors).toEqual([]);
    expect(watch.consoleErrors).toEqual([]);
    expect(node.unknownCalls).toEqual([]);
  });
}
