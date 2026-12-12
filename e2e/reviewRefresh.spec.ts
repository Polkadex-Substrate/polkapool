import { COPY, t } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';

test.use({ blockTimeMs: 0 });

for (const mode of ['swap', 'add', 'remove'] as const) {
  test(`one Enter during a ${mode} refresh at 320px with double text`, async ({ page, wallet, chain, node, watch }, info) => {
    await page.setViewportSize({ width: 320, height: 850 });
    await enlarge(page, 2, false);
    const attach = chain.attach!, pending: Array<() => void> = [];
    let held = false;
    chain.attach = send => {
      const served = attach(send);
      return { close: () => served.close(), message(text) {
        if (held && JSON.parse(text).method.startsWith('state_')) pending.push(() => served.message(text));
        else served.message(text);
      } };
    };
    const swap = mode === 'swap';
    await open(page, swap ? '/' : '/pool', swap ? COPY['nav.swap'] : COPY['nav.pool']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    if (mode === 'remove') {
      await page.getByRole('radio', { name: COPY['pool.tab.remove'] }).check();
      await page.getByRole('radio', { name: t('pool.remove.percentOf', { x: '50' }) }).check();
    } else {
      const label = swap ? COPY['swap.pay'] : COPY['pool.add.label'];
      await page.getByRole('textbox', { name: `${label} PDEX` }).fill('10');
    }
    const review = page.getByRole('button', { name: COPY[swap ? 'swap.review' : mode === 'add' ? 'pool.cta.reviewAdd' : 'pool.cta.reviewRemove'], exact: true });
    await expect(review).toBeEnabled();
    await review.focus();
    held = true;
    try {
      node.tick();
      await expect.poll(() => pending.length).toBeGreaterThan(0);
      await expect(page.getByText(COPY['value.updating'], { exact: true }).first()).toBeVisible();
      await expect(review).toBeFocused();
      await page.keyboard.press('Enter');
      const checking = page.getByRole('button', { name: COPY['review.checkingPrice'] });
      await expect(checking).toBeFocused();
      await expect(checking).toBeDisabled();
      await expect(page.locator(swap ? '#swap-issue' : '#pool-issue')).toContainText(COPY['review.checkingPrice']);
      await expect(page.getByText(COPY['value.updating'], { exact: true }).first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      await info.attach(`${mode}-checking.png`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    } finally {
      held = false;
      for (const release of pending.splice(0)) release();
    }
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(review).toBeFocused();
    expect(wallet.signed).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]); expect(watch.strayRequests).toEqual([]);
  });
}
