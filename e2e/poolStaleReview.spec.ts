// #225. A withdrawal that no longer fits must stop before the wallet opens.
import { COPY, t } from '../src/copy/en.ts';
import { sharesOf } from '../src/features/pool/view.ts';
import { amountText } from '../src/features/swap/format.ts';
import { enlarge } from './support/enlarge.ts';
import { open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';

test.use({ blockTimeMs: 0 });

for (const [width, scale] of [[1280, 1], [320, 1], [320, 2]] as const) {
  test(`withdrawal after a holding shrinks at ${width}px and ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    let requests = 0;
    wallet.signPayload = () => { requests++; throw new Error('Unexpected wallet request'); };
    await page.setViewportSize({ width, height: 850 });
    if (scale > 1) await enlarge(page, scale, false, true);
    await open(page, '/pool', COPY['nav.pool']);
    await connectWallet(page, wallet);
    await page.getByRole('radio', { name: COPY['pool.tab.remove'] }).check();
    await page.getByRole('radio', { name: t('pool.remove.percentOf', { x: '100' }) }).check();
    await page.getByRole('button', { name: COPY['pool.cta.reviewRemove'], exact: true }).click();
    const sheet = page.getByRole('dialog', { name: COPY['pool.review.removeTitle'] });
    const amounts = sheet.locator('.review-hero .hero-amount');
    const [pdex, usdt] = node.reserves()!;
    const supply = node.lpSupply();
    const figures = (shares: bigint) => [
      t('pool.shares', { shares: sharesOf(shares) }),
      amountText(NET, pdex * shares / supply, 'PDEX', 'down'),
      amountText(NET, usdt * shares / supply, 'USDT', 'down'),
    ];
    const original = node.account(wallet.publicKey).lp;
    const remaining = original / 2n;
    await expect(amounts).toHaveText(figures(original));
    await page.evaluate(() => document.fonts.ready);

    // The next snapshot has fewer shares, with the same pool price.
    node.tick({ publicKey: wallet.publicKey, shares: remaining });
    expect(node.account(wallet.publicKey).lp).toBe(remaining);
    await expect(page.getByText(t('pool.remove.max', { max: sharesOf(remaining) }), { exact: true })).toBeAttached();
    await expect(amounts).toHaveText(figures(original));
    const confirm = sheet.getByRole('button', { name: COPY['pool.confirmRemove'], exact: true });
    await confirm.focus();
    await page.keyboard.press('Enter');
    const alert = sheet.getByRole('alert').filter({ hasText: COPY['pool.review.wouldFail'] });
    await expect(alert).toBeVisible();
    await expect(amounts).toHaveText(figures(remaining));
    await expect(confirm).toBeEnabled();
    expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    for (const [index, target] of [alert, ...await amounts.all()].entries()) {
      await target.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await expect(target).toBeInViewport({ ratio: 0.98 });
      await info.attach(['warning', 'shares', 'pdex', 'usdt'][index]!, {
        body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png',
      });
    }
    // Long share counts stay on one line. Check access to the last digit too.
    const digits = amounts.first().locator('.review-number');
    await expect(digits).toHaveText(sharesOf(remaining));
    const overflow = await digits.evaluate(el => el.scrollWidth - el.clientWidth);
    if (overflow > 1) {
      await expect(digits).toHaveAttribute('tabindex', '0');
      await digits.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await digits.focus();
      await expect(digits).toBeFocused();
      await expect.poll(async () => {
        await digits.press('ArrowRight');
        return digits.evaluate(el => el.scrollWidth - el.clientWidth - el.scrollLeft);
      }, { intervals: [100] }).toBeLessThanOrEqual(1);
      await expect(digits).toBeInViewport({ ratio: 0.98 });
      await info.attach('last-share-digits', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
    }
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    expect(requests).toBe(0);
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]);
    expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]);
  });
}
