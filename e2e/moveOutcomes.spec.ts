// #225. A token permission is a separate step. A failure alone cannot tell us whether a fee was charged.
import { COPY } from '../src/copy/en.ts';
import { movesKey } from '../src/features/bridge/shared.ts';
import { activityFilterFixture } from './support/activityFilterFixture.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';
import { captureWarning } from './support/screenVisibility.ts';

for (const [width, scale] of [[1280, 1], [1280, 2], [320, 1], [320, 2]] as const) {
  test(`saved permission and failed move at ${width}px and ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    const { move, moves } = activityFilterFixture(wallet.address, false, true);
    const approval = moves.find(row => row.approval)!;
    const records = [approval, { ...move, state: 'failed' }];
    await page.addInitScript(({ key, records }) => localStorage.setItem(key, JSON.stringify(records)), { key: movesKey(NET.id), records });
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
    const history = page.getByRole('region', { name: COPY['move.historyTitle'] });
    for (const state of ['approved', 'failed'] as const) {
      const status = history.locator(`.move-state[data-state="${state}"]`);
      await expect(status).toContainText(COPY[`move.state.${state}`]);
      await expect(status).toHaveAttribute('role', 'status');
      await captureWarning(status, info, `outcome-${state}-${width}-${scale}x.png`);
    }
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]); expect(watch.pageErrors).toEqual([]);
  });
}
