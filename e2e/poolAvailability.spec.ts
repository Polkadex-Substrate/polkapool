// #225. Compare the connected position and both forms on the same simulated block.
import type { Locator } from '@playwright/test';
import { COPY } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { open } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';

test.use({ blockTimeMs: 0, poolShares: false });

for (const [width, scale] of [[1280, 1], [320, 1], [320, 2]] as const) {
  test(`Pool availability at ${width}px and ${scale}x text`, async ({ page, node, wallet, watch }, info) => {
    let requests = 0;
    wallet.signPayload = () => { requests++; throw new Error('Unexpected wallet request'); };
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    await open(page, '/pool', COPY['nav.pool']);
    await connectWallet(page, wallet);
    await page.evaluate(() => document.fonts.ready);
    const position = page.locator('.pool-position');
    const issue = page.locator('#pool-issue');
    const action = page.locator('form .btn-cta');
    const capture = async (name: string, target: Locator) => {
      await target.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expectUncovered(target);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await info.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
    };
    const expectEmpty = async () => {
      await expect(position.locator('p')).toHaveText('The PDEX/USDT pool is empty.');
      await expect(issue.locator('p')).toHaveText([
        'The PDEX/USDT pool is empty.', 'The first deposit sets the price. You cannot make that deposit in this app. See Status.',
      ]);
      await expect(action).toBeDisabled();
    };
    const [pdex, usdt] = node.reserves()!;
    await page.locator('#pool-add-PDEX').fill('10');
    await expect(action).toBeEnabled();
    await expect(position).toContainText(COPY['pool.position.none']);
    const supply = node.lpSupply();
    node.tickWithShareSupply(0n);
    await expectEmpty();
    await expect(position.locator('dl')).toHaveCount(0);
    await capture('position', position);
    await capture('deposit', issue);
    await page.getByRole('radio', { name: COPY['pool.tab.remove'] }).check();
    await page.locator('input[name="shares"]').fill('10000');
    await expectEmpty();
    await capture('withdrawal', issue);
    // Zero reserves return no pair in this runtime API.
    node.tickWithReserves(0n, 0n);
    await expect(issue).toContainText(COPY['pool.none.main']);
    await expect(position).toContainText(COPY['pool.none.main']);
    await expect(action).toBeDisabled();
    await capture('missing', issue);
    node.tickWithShareSupply(supply);
    node.tickWithReserves(pdex, usdt);
    await expect(position).toContainText(COPY['pool.position.none']);
    await expect(action).toBeDisabled();
    await page.getByRole('radio', { name: COPY['pool.tab.add'] }).check();
    await page.locator('#pool-add-PDEX').fill('10');
    await expect(action).toBeEnabled();
    await expect(issue).not.toContainText(COPY['pool.empty.main']);
    expect(requests).toBe(0);
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]);
    expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]);
  });
}
