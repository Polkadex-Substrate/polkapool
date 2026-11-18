import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { COPY } from '../src/copy/en.ts';
import { movesKey } from '../src/features/bridge/shared.ts';
import { connection, cspViolations, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';

for (const legacy of [false, true]) {
  test(`${legacy ? 'a legacy unknown' : 'a saved one-hour'} delivery window survives Activity, export and reload at 320 px`, async ({ page, wallet, node, watch }) => {
    const recipient = `0x${'11'.repeat(20)}`, hash = `0x${'ab'.repeat(32)}`;
    const record = {
      id: 'savedwindow', network: NET.genesisHash, form: { direction: 'out', asset: 'USDT', text: '1', recipient },
      sender: wallet.address, recipient, amount: '1000000', received: '1000000',
      route: { asset: 'USDT', assetId: NET.assets.USDT!.assetsPalletId, contract: NET.bridge!.tokens.USDT, localDecimals: 6, evmDecimals: 6, tokenFee: '0', collector: wallet.address, spec: 394 },
      created: Date.now() - 48 * 3600_000, firstBlock: 0, hash, commitment: hash, callHex: '0x4800', evmTx: null,
      approval: false, state: 'delivered', ...(legacy ? {} : { timeoutSeconds: 3600 }),
    };
    await page.addInitScript(({ key, record }) => {
      // A reload must exercise what the app kept, without replacing it with this fixture again.
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify([record]));
    }, { key: movesKey(NET.id), record });
    await page.setViewportSize({ width: 320, height: 700 });
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
    const history = page.getByRole('region', { name: COPY['move.historyTitle'] });
    const row = history.locator('.kv > div').filter({ has: page.getByText(COPY['move.reviewedWindow'], { exact: true }) });
    const label = legacy ? COPY['move.windowUnknown'] : COPY['move.windowHour'];
    await expect(row).toContainText(label);
    // This app's own saved delivery is kept and not read again (audit MON-8); an old timestamp changes nothing.
    await expect(history.getByText(COPY['move.state.delivered'], { exact: true })).toBeVisible();
    await expect(history.getByText(COPY['move.state.source'], { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);

    const pendingDownload = page.waitForEvent('download');
    await page.getByRole('button', { name: COPY['activity.export'] }).click();
    const download = await pendingDownload;
    const backup = JSON.parse(await readFile((await download.path())!, 'utf8'));
    expect(backup.moves).toHaveLength(1);
    expect(backup.moves[0]).toMatchObject({ id: record.id, hash, timeoutSeconds: legacy ? null : 3600, state: 'delivered' });
    await page.reload();
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await expect(row).toContainText(label);
    await expect(history.getByText(COPY['move.state.delivered'], { exact: true })).toBeVisible();
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
  });
}
