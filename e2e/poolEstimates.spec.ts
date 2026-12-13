// #225. Compare the same deposit with and without an existing stake.
import type { Locator } from '@playwright/test';
import { COPY } from '../src/copy/en.ts';
import { sharesOf } from '../src/features/pool/view.ts';
import { enlarge } from './support/enlarge.ts';
import { PDEX_UNIT } from './support/fakeNode.ts';
import { open } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';

test.use({ blockTimeMs: 0 });

for (const [width, scale] of [[1280, 1], [320, 1], [320, 2]] as const) {
  test(`Pool estimates at ${width}px and ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    let requests = 0;
    wallet.signPayload = () => { requests++; throw new Error('Unexpected wallet request'); };
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    await open(page, '/pool', COPY['nav.pool']);
    const capture = async (name: string, target: Locator) => {
      await expect(target).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await target.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expectUncovered(target);
      expect(await target.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await info.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
    };
    const count = sharesOf(10n * PDEX_UNIT * node.lpSupply() / node.reserves()![0]);
    const line = page.locator('form .pool-line').filter({ hasText: count });
    await page.locator('#pool-add-PDEX').fill('10');
    await expect.soft(line).toHaveText(`You get about ${count} pool shares. Those shares would be less than 0.01% of the pool.`);
    await capture('estimate', line);
    await connectWallet(page, wallet);
    await expect.soft(line).toHaveText(`You get about ${count} pool shares. You would then hold about 1% of the pool.`);
    await capture('holding', line);
    const digits = page.locator('.pool-position .review-number, form .pool-line .review-number');
    await expect.soft(digits).toHaveText([sharesOf(node.account(wallet.publicKey).lp), '19,999.999999', '9,999.999999', count]);
    for (const number of await digits.all()) {
      expect(await number.evaluate(el => getComputedStyle(el).whiteSpace === 'nowrap' && (el.scrollWidth <= el.clientWidth || el.tabIndex === 0))).toBe(true);
    }
    await capture('value', page.locator('.pool-position .dd-note'));
    node.tick({ publicKey: wallet.publicKey, shares: 0n });
    await expect(page.getByText(COPY['pool.position.none'])).toBeVisible();
    await expect.soft(line).toHaveText(`You get about ${count} pool shares. You would then hold less than 0.01% of the pool.`);
    await capture('tiny', line);
    await page.getByRole('button', { name: COPY['pool.cta.reviewAdd'], exact: true }).click();
    const sheet = page.getByRole('dialog', { name: COPY['pool.review.addTitle'] });
    await expect(sheet.locator('.hero-amount').last()).toContainText(count);
    await expect.soft(sheet.locator('dl.summary dd').first()).toHaveText('less than 0.01% of the pool');
    await capture('review', sheet.locator('dl.summary dd').first());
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
