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
    await capture('estimate', line);
    await connectWallet(page, wallet);
    await expect(line).toContainText('1%');
    await capture('holding', line);
    await capture('value', page.locator('.pool-position .dd-note'));
    node.tick({ publicKey: wallet.publicKey, shares: 0n });
    await expect(page.getByText(COPY['pool.position.none'])).toBeVisible();
    await capture('tiny', line);
    await page.getByRole('button', { name: COPY['pool.cta.reviewAdd'], exact: true }).click();
    const sheet = page.getByRole('dialog', { name: COPY['pool.review.addTitle'] });
    await expect(sheet.locator('.hero-amount').last()).toContainText(count);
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
