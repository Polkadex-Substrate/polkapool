import { COPY } from '../src/copy/en.ts';
import { expect, test } from './support/flowFixtures.ts';
import { showKeptActivity } from './support/activityKept.ts';

for (const width of [320, 1280]) {
  test(`manual completion stays visible until filters change at ${width}px`, async ({ page, wallet, node, chain, watch }) => {
    await page.setViewportSize({ width, height: 800 });
    await showKeptActivity(page, wallet, chain);
    const status = page.getByRole('combobox', { name: COPY['activity.status'], exact: true });
    await expect(status).toHaveValue('pending');
    await status.selectOption('stopped');
    await expect(page.locator('ul.activity > li')).toHaveCount(0);
    await expect(page.getByText(COPY['activity.keptByCheck'], { exact: true })).toHaveCount(0);
    await status.selectOption('completed');
    await expect(page.locator('ul.activity > li')).toHaveCount(1);
    expect(wallet.signed).toHaveLength(1);
    expect(node.included).toHaveLength(1);
    expect(node.included[0]).toMatchObject({ call: 'assetConversion.swapExactTokensForTokens', ok: true });
    expect(watch.pageErrors).toEqual([]);
    expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]);
  });
}
