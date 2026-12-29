// #515-517: capture the next step with the same in-memory fixtures as the release inventory.
import { fileURLToPath } from 'node:url';
import { COPY, t } from '../src/copy/en.ts';
import { movesKey } from '../src/features/bridge/shared.ts';
import { bridgeAddressFixture } from './support/bridgeAddressFixture.ts';
import { enlarge } from './support/enlarge.ts';
import { loadFixture } from './support/fakeChain.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';
import { recoveryFixture } from './support/recoveryFixture.ts';
import { captureWarning } from './support/screenVisibility.ts';

test.use({ chainFixture: recoveryFixture(loadFixture(fileURLToPath(new URL('../', import.meta.url)))) });

for (const scale of [1, 2]) for (const width of [320, 390, 1280]) {
  test(`Import retry and Status at ${width}px with ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    const nav = page.getByRole('navigation', { name: COPY['nav.main'] });
    await nav.getByRole('link', { name: COPY['nav.activity'], exact: true }).press('Enter');
    const input = page.getByLabel(COPY['activity.import'], { exact: true });
    await expect(page.getByText(COPY['activity.emptyTitle'])).toBeVisible();
    await input.setInputFiles({ name: 'big.json', mimeType: 'application/json', buffer: Buffer.alloc(2_000_001) });
    const error = page.getByText(t('activity.import.tooLarge', { size: '2 MB' }), { exact: true });
    await expect(error).toBeVisible();
    await expect(page.getByText(COPY['activity.emptyTitle'])).toHaveCount(0);
    await expect(page.getByText(COPY['activity.exportScope'])).toHaveCount(0);
    await captureWarning(error, info, 'import-retry.png');
    await input.focus();
    await expect(input).toBeFocused();
    await input.setInputFiles({ name: 'empty.json', mimeType: 'application/json', buffer: Buffer.from('[]') });
    await expect(page.getByText(t('activity.imported', { added: '0', skipped: '0' }))).toBeVisible();
    await nav.getByRole('link', { name: COPY['nav.status'], exact: true }).press('Enter');
    const actions = page.getByText(COPY['status.row.newOps'], { exact: true });
    await expect(actions).toBeVisible();
    await expect(page.locator('.status-row dt').nth(1)).toHaveText(COPY['status.row.newOps']);
    await captureWarning(actions, info, 'status-actions.png');

    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]);
  });

  test(`Guided Buy after arrival at ${width}px with ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    const now = Date.now();
    await page.clock.setFixedTime(now);
    const record = { ...bridgeAddressFixture('in', wallet.address, now), state: 'delivered' };
    await page.addInitScript(({ key, record }) => localStorage.setItem(key, JSON.stringify([record])), { key: movesKey(NET.id), record });
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await page.getByText(COPY['route.group'], { exact: true }).press('Enter');
    await page.getByRole('group', { name: 'From', exact: true }).getByRole('radio', { name: 'tUSDT on Sepolia' }).press('Space');
    await page.getByRole('button', { name: COPY['move.continueSwap'] }).press('Enter');
    await expect(page.getByRole('heading', { level: 2, name: COPY['nav.swap'], exact: true })).toBeFocused();
    await expect(page.getByText(COPY['move.separate'])).toHaveCount(0);
    await captureWarning(page.getByText(COPY['route.buyApproval']), info, 'buy-arrived.png');
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]);
  });
}
