// #225. Compare the estimate before a move and while a saved move awaits confirmation.
import { COPY } from '../src/copy/en.ts';
import { movesKey } from '../src/features/bridge/shared.ts';
import { activityFilterFixture } from './support/activityFilterFixture.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';
import { captureWarning } from './support/screenVisibility.ts';

for (const [width, scale] of [[1280, 1], [1280, 2], [320, 1], [320, 2]] as const) {
  test(`outgoing estimate on the form and in Activity at ${width}px and ${scale}x text`, async ({ page, node, wallet, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await page.getByRole('button', { name: COPY['move.across'] }).click();
    await page.getByLabel(COPY['move.direction'], { exact: true }).selectOption('out');
    const summary = page.locator('.move-card .quote-summary');
    const estimate = summary.getByText(COPY['move.waitOut'], { exact: true });
    await expect(estimate).toBeVisible();
    await expect(summary.getByText(COPY['move.expiryNoteNone'])).toBeVisible();
    await captureWarning(estimate, info, `outgoing-form-${width}-${scale}x.png`);

    const record = {
      ...activityFilterFixture(wallet.address).move, state: 'delivery', commitment: `0x${'cd'.repeat(32)}`,
      created: Date.now() - 10 * 60_000, timeoutSeconds: 0,
    };
    await page.evaluate(({ key, record }) => localStorage.setItem(key, JSON.stringify([record])), { key: movesKey(NET.id), record });
    await page.reload();
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
    const history = page.getByRole('region', { name: COPY['move.historyTitle'] });
    await expect(history.locator('.move-state')).toHaveAttribute('data-state', 'delivery');
    const saved = history.getByText(COPY['move.waitOut'], { exact: true });
    await expect(saved).toBeVisible();
    await expect(history.getByText(COPY['move.state.delivered'])).toHaveCount(0);
    await captureWarning(saved, info, `outgoing-history-${width}-${scale}x.png`);
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]); expect(watch.pageErrors).toEqual([]);
  });
}
