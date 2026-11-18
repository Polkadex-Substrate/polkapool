import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { COPY } from '../src/copy/en.ts';
import { activityKey } from '../src/core/activity/activity.ts';
import { movesKey } from '../src/features/bridge/shared.ts';
import { connection, cspViolations, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';

const FAILURE_KEY = 'e2e-m26-read-failure';
for (const kind of ['local', 'moves'] as const) {
  test(`${kind} inaccessible history survives export, reload and reimport without a signing request`, async ({ page, wallet, node, watch }) => {
    const recipient = `0x${'11'.repeat(20)}`;
    const local = { v: 1, id: 'abcd1234', network: NET.id, account: wallet.address, kind: 'poolAdd', createdMs: 1000, updatedMs: 1000, state: 'finalized',
      legs: [{ chain: 'polkadex', kind: 'poolAdd', state: 'finalized' }], amounts: { pdex: '1000000000000', usdt: '1000000' }, appCommit: 'test', supportCode: '0xabcd1234' };
    const move = { id: 'firstmove', network: NET.genesisHash, form: { direction: 'out', asset: 'USDT', text: '1', recipient },
      sender: wallet.address, recipient, amount: '1000000', received: '1000000',
      route: { asset: 'USDT', assetId: NET.assets.USDT!.assetsPalletId, contract: NET.bridge!.tokens.USDT, localDecimals: 6, evmDecimals: 6, tokenFee: '0', collector: wallet.address, spec: 394 },
      created: 1000, firstBlock: 0, hash: null, commitment: null, callHex: '0x4800', evmTx: null, approval: false, state: 'unknown', timeoutSeconds: 3600 };
    const localKey = activityKey(NET.id), moveKey = movesKey(NET.id), failedKey = kind === 'local' ? localKey : moveKey;
    await page.addInitScript(({ localKey, moveKey, local, move, failedKey, failureKey }) => {
      if (!localStorage.getItem(localKey)) localStorage.setItem(localKey, JSON.stringify([local]));
      if (!localStorage.getItem(moveKey)) localStorage.setItem(moveKey, JSON.stringify([move]));
      if (sessionStorage.getItem(failureKey) === null) sessionStorage.setItem(failureKey, failedKey);
      const get = Storage.prototype.getItem;
      Storage.prototype.getItem = function (key) {
        if (this === localStorage && key === sessionStorage.getItem(failureKey)) throw new DOMException('test read denied', 'SecurityError');
        return get.call(this, key);
      };
    }, { localKey, moveKey, local, move, failedKey, failureKey: FAILURE_KEY });
    await page.setViewportSize({ width: 320, height: 700 });
    await open(page, '/', COPY['nav.swap']); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
    const warning = page.getByText(COPY[`activity.save.${kind}.blocked`], { exact: true });
    await expect(warning).toBeVisible();
    await expect(page.getByRole('status', { name: COPY['activity.importStatus'] })).toBeAttached();
    await expect(page.getByRole('button', { name: COPY[`activity.save.${kind}.retry`] })).toHaveCount(0);
    await page.evaluate((key) => sessionStorage.setItem(key, ''), FAILURE_KEY);
    const original = await page.evaluate((key) => localStorage.getItem(key), failedKey);
    const incoming = { v: 2, network: NET.id, activity: kind === 'local' ? [{ ...local, id: 'bbbb1111', createdMs: 2000 }] : [],
      moves: kind === 'moves' ? [{ ...move, id: 'secondmove', created: 2000 }] : [] };
    await page.getByLabel(COPY['activity.import'], { exact: true }).setInputFiles({ name: 'activity.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(incoming)) });
    await expect(page.getByRole('listitem')).toHaveCount(2);
    await page.getByRole('searchbox', { name: COPY['activity.search'] }).fill('no-match');
    await expect(page.getByText(COPY['activity.noMatchesPartial'], { exact: true })).toBeVisible();
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: COPY['activity.export'] }).focus(); await page.keyboard.press('Enter');
    const file = await downloading, exported = await readFile((await file.path())!, 'utf8'), backup = JSON.parse(exported);
    expect(backup[kind === 'local' ? 'activity' : 'moves'].map((r: { id: string }) => r.id)).toEqual([kind === 'local' ? 'bbbb1111' : 'secondmove']);
    await expect(page.getByText(COPY['activity.exportPartial'], { exact: true })).toBeVisible(); await expect(warning).toBeVisible();
    expect(await page.evaluate((key) => localStorage.getItem(key), failedKey)).toBe(original);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
    await page.reload(); await expect(page.getByRole('listitem')).toHaveCount(2); await expect(warning).toHaveCount(0);
    await page.getByLabel(COPY['activity.import'], { exact: true }).setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(exported) });
    await expect(page.getByRole('listitem')).toHaveCount(3);
    await page.reload(); await expect(page.getByRole('listitem')).toHaveCount(3);
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]); expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
  });
}
