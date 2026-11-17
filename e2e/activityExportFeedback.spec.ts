import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { encodeSs58 } from '../src/core/encoding/ss58.ts';
import { COPY, t } from '../src/copy/en.ts';
import { activityKey } from '../src/core/activity/activity.ts';
import { unreadableKey } from '../src/core/storage/unreadable.ts';
import { movesKey } from '../src/features/bridge/shared.ts';
import { connection, cspViolations, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';

const READ_FAILURE = 'e2e-m29-read-failure';
const CLICK_FAILURE = 'e2e-m29-click-failure';
const status = (page: Page) => page.getByRole('status', { name: COPY['activity.exportStatus'] });
const exporting = (page: Page) => page.getByRole('button', { name: COPY['activity.export'] });
async function seed(page: Page, account: string, partial = false) {
  const other = encodeSs58(new Uint8Array(32).fill(8), (b) => blake2AsU8a(b, 512));
  const local = { v: 1, id: 'aaaa1111', network: NET.id, account, kind: 'poolAdd', state: 'finalized', createdMs: 1000, updatedMs: 1000,
    legs: [{ chain: 'polkadex', kind: 'poolAdd', state: 'finalized' }], amounts: {}, appCommit: 'test', supportCode: '0xabcd1234' };
  const recipient = `0x${'11'.repeat(20)}`;
  const move = { id: 'firstmove', network: NET.genesisHash, form: { direction: 'out', asset: 'USDT', text: '1', recipient },
    sender: account, recipient, amount: '1000000', received: '1000000',
    route: { asset: 'USDT', assetId: NET.assets.USDT!.assetsPalletId, contract: NET.bridge!.tokens.USDT, localDecimals: 6, evmDecimals: 6, tokenFee: '0', collector: account, spec: 394 },
    created: 1000, firstBlock: 0, hash: null, commitment: null, callHex: '0x4800', evmTx: null, approval: false, state: 'unknown', timeoutSeconds: 3600 };
  const locals = [local, { ...local, id: 'bbbb2222', account: other }];
  const unreadable = [{ key: 'future', raw: '{"unknown":true}', reason: 'invalid', firstSeen: 1 }];
  await page.addInitScript(({ localKey, moveKey, keptKey, locals, move, unreadable, partial, readFailure, clickFailure }) => {
    if (!localStorage.getItem(localKey)) localStorage.setItem(localKey, JSON.stringify(locals));
    if (!localStorage.getItem(moveKey)) localStorage.setItem(moveKey, JSON.stringify([move]));
    if (partial && !localStorage.getItem(keptKey)) localStorage.setItem(keptKey, JSON.stringify(unreadable));
    if (partial && sessionStorage.getItem(readFailure) === null) sessionStorage.setItem(readFailure, localKey);
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (this === localStorage && key === sessionStorage.getItem(readFailure)) throw new DOMException('test denied', 'SecurityError');
      return get.call(this, key);
    };
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download && sessionStorage.getItem(clickFailure) === '1') {
        sessionStorage.setItem(clickFailure, '0'); throw new DOMException('test blocked', 'NotAllowedError');
      }
      click.call(this);
    };
  }, { localKey: activityKey(NET.id), moveKey: movesKey(NET.id), keptKey: unreadableKey(NET.id), locals, move, unreadable, partial, readFailure: READ_FAILURE, clickFailure: CLICK_FAILURE });
  return { local, unreadable };
}

test('a blocked backup download can be retried by keyboard without losing filtered or other-account history', async ({ page, wallet, node, watch }) => {
  await seed(page, wallet.address); await page.setViewportSize({ width: 320, height: 700 });
  await open(page, '/', COPY['nav.swap']); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet);
  await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
  await expect(page.getByRole('region', { name: COPY['move.historyTitle'] })).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(2);
  await page.getByRole('searchbox', { name: COPY['activity.search'] }).fill('no-match');
  await expect(page.getByRole('listitem')).toHaveCount(0);
  await expect(exporting(page)).toHaveAccessibleDescription(`${COPY['activity.exportScope']} ${COPY['activity.exportRecovery']}`);
  await page.evaluate((key) => sessionStorage.setItem(key, '1'), CLICK_FAILURE);
  const downloads: string[] = []; page.on('download', (d) => downloads.push(d.suggestedFilename()));
  await exporting(page).focus(); await page.keyboard.press('Enter'); await expect(status(page)).toHaveText(COPY['activity.exportFailed']);
  expect(downloads).toEqual([]); await expect(exporting(page)).toBeFocused();
  const downloading = page.waitForEvent('download'); await page.keyboard.press('Enter'); const download = await downloading;
  expect(download.suggestedFilename()).toBe(`polkapool-activity-${NET.id}.json`);
  const backup = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(backup.network).toBe(NET.id); expect(backup.activity.map((r: { id: string }) => r.id).sort()).toEqual(['aaaa1111', 'bbbb2222']); expect(backup.moves).toHaveLength(1);
  expect(backup).not.toHaveProperty('journey'); expect(backup).not.toHaveProperty('checkpoint');
  await expect(status(page)).toHaveText(COPY['activity.exportRequested']); await expect(page.getByText(COPY['activity.exportFailed'], { exact: true })).toHaveCount(0);
  await expect(exporting(page)).toBeFocused(); expect(downloads).toHaveLength(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
  await page.reload(); await expect(page.getByRole('region', { name: COPY['move.historyTitle'] })).toBeVisible(); await expect(status(page)).toBeEmpty();
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]); expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
});

test('a partial backup keeps both recovery notices and preserved rows through a real download and reimport', async ({ page, wallet, node, watch }) => {
  const { local, unreadable } = await seed(page, wallet.address, true); await page.setViewportSize({ width: 320, height: 700 });
  await open(page, '/', COPY['nav.swap']); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible(); await connectWallet(page, wallet);
  await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
  await expect(page.getByText(COPY['activity.save.local.blocked'], { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: COPY['move.historyTitle'] })).toBeVisible();
  await page.evaluate((key) => sessionStorage.setItem(key, ''), READ_FAILURE);
  const incoming = JSON.stringify({ v: 2, network: NET.id, activity: [{ ...local, id: 'cccc3333' }], moves: [] });
  await page.getByLabel(COPY['activity.import'], { exact: true }).setInputFiles({ name: 'new.json', mimeType: 'application/json', buffer: Buffer.from(incoming) });
  await expect(page.getByRole('listitem')).toHaveCount(2);
  const downloading = page.waitForEvent('download'); await exporting(page).click(); const download = await downloading;
  const text = await readFile((await download.path())!, 'utf8'), backup = JSON.parse(text);
  expect(backup.activity.map((r: { id: string }) => r.id)).toEqual(['cccc3333']); expect(backup.moves).toHaveLength(1); expect(backup.otherUnreadable).toEqual(unreadable);
  await expect(status(page).getByText(COPY['activity.exportRequested'], { exact: true })).toBeVisible();
  await expect(status(page).getByText(COPY['activity.exportPartial'], { exact: true })).toBeVisible();
  await expect(status(page).getByText(t('activity.exportUnreadable', { n: '1' }), { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
  await page.reload(); await expect(page.getByRole('region', { name: COPY['move.historyTitle'] })).toBeVisible();
  await expect(status(page)).toBeEmpty(); await expect(page.getByText(COPY['activity.save.local.blocked'], { exact: true })).toHaveCount(0);
  await page.getByLabel(COPY['activity.import'], { exact: true }).setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await expect(page.getByRole('listitem')).toHaveCount(3);
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).map((r: { id: string }) => r.id).sort(), activityKey(NET.id))).toEqual(['aaaa1111', 'bbbb2222', 'cccc3333']);
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), unreadableKey(NET.id))).toEqual(unreadable);
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]); expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
});
