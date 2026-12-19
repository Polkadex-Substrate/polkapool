import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { enlarge } from './support/enlarge.ts';
import { captureWarning } from './support/screenVisibility.ts';
import { unreadableKey } from '../src/core/storage/unreadable.ts';
import { COPY } from '../src/copy/en.ts';
import { activityKey } from '../src/core/activity/activity.ts';
import { movesKey } from '../src/features/bridge/shared.ts';
import { connection, cspViolations, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';

const FAILURE_KEY = 'e2e-m25-failed-key';
async function seed(page: Page, account: string, failedKey: string) {
  const recipient = `0x${'11'.repeat(20)}`;
  const move = { id: 'firstmove', network: NET.genesisHash, form: { direction: 'out', asset: 'USDT', text: '1', recipient },
    sender: account, recipient, amount: '1000000', received: '1000000',
    route: { asset: 'USDT', assetId: NET.assets.USDT!.assetsPalletId, contract: NET.bridge!.tokens.USDT, localDecimals: 6, evmDecimals: 6, tokenFee: '0', collector: account, spec: 394 },
    created: 1000, firstBlock: 0, hash: null, commitment: null, callHex: '0x4800', evmTx: null, approval: false, state: 'unknown', timeoutSeconds: 3600 };
  const local = { v: 1, id: 'abcd1234', network: NET.id, account, kind: 'poolAdd', createdMs: 1000, updatedMs: 1000, state: 'finalized',
    legs: [{ chain: 'polkadex', kind: 'poolAdd', state: 'finalized' }], amounts: { pdex: '1000000000000', usdt: '1000000' }, appCommit: 'test', supportCode: '0xabcd1234' };
  await page.addInitScript(({ localKey, moveKey, local, move, failureKey, failedKey }) => {
    if (!localStorage.getItem(localKey)) localStorage.setItem(localKey, JSON.stringify([local]));
    if (!localStorage.getItem(moveKey)) localStorage.setItem(moveKey, JSON.stringify([move]));
    if (sessionStorage.getItem(failureKey) === null) sessionStorage.setItem(failureKey, failedKey);
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (this === localStorage && key === sessionStorage.getItem(failureKey)) throw new DOMException('test quota', 'QuotaExceededError');
      set.call(this, key, value);
    };
  }, { localKey: activityKey(NET.id), moveKey: movesKey(NET.id), local, move, failureKey: FAILURE_KEY, failedKey });
  return { v: 2, network: NET.id, activity: [{ ...local, id: 'bbbb1111', createdMs: 2000 }], moves: [{ ...move, id: 'secondmove', created: 2000 }] };
}

for (const kind of ['local', 'moves'] as const) {
  test(`${kind} save failure keeps an exportable backup, retries at 320 px and survives reload`, async ({ page, wallet, node, watch }) => {
    const key = kind === 'local' ? activityKey(NET.id) : movesKey(NET.id), backup = await seed(page, wallet.address, key);
    await page.setViewportSize({ width: 320, height: 700 });
    await open(page, '/', COPY['nav.swap']); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
    await expect(page.getByRole('region', { name: COPY['move.historyTitle'] })).toBeVisible();
    await page.getByLabel(COPY['activity.import'], { exact: true }).setInputFiles({ name: 'activity.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
    await expect(page.getByText(COPY[`activity.save.${kind}.warning`], { exact: true })).toBeVisible();
    expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).length, key)).toBe(1);
    await page.getByRole('searchbox', { name: COPY['activity.search'] }).fill('no-match');
    const downloading = page.waitForEvent('download'); await page.getByRole('button', { name: COPY['activity.export'] }).click();
    const file = await downloading, exported = JSON.parse(await readFile((await file.path())!, 'utf8'));
    expect(exported.activity).toHaveLength(2); expect(exported.moves).toHaveLength(2);
    const retry = page.getByRole('button', { name: COPY[`activity.save.${kind}.retry`] });
    const feedback = page.getByRole('status', { name: COPY[`activity.save.${kind}.status`] });
    await retry.focus(); await page.keyboard.press('Enter'); await expect(feedback).toHaveText(COPY[`activity.save.${kind}.failed`]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
    await page.evaluate((key) => sessionStorage.setItem(key, ''), FAILURE_KEY);
    await retry.click(); await expect(feedback).toHaveText(COPY[`activity.save.${kind}.success`]);
    await expect(page.getByText(COPY[`activity.save.${kind}.warning`], { exact: true })).toHaveCount(0);
    expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).length, key)).toBe(2);
    await page.reload(); await expect(page.getByRole('region', { name: COPY['move.historyTitle'] })).toBeVisible();
    await expect(page.getByRole('listitem')).toHaveCount(4); await expect(retry).toHaveCount(0); await expect(feedback).toHaveCount(0);
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]); expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
  });
}

// #225. Exercise the Move card through storage failures, without starting a transfer.
for (const problem of ['read', 'preserve', 'save'] as const) {
  for (const [width, scale] of [[1280, 1], [1280, 2], [320, 1], [320, 2]] as const) {
    test(`Move storage warning for ${problem} at ${width}px with ${scale}x text`, async ({ page, context, wallet, node, watch }, info) => {
      const key = movesKey(NET.id), kept = unreadableKey(NET.id);
      const backup = problem === 'save' ? await seed(page, wallet.address, key) : null;
      if (!backup) {
        await page.addInitScript(({ key, kept, problem }) => {
          localStorage.setItem(key, 'unreadable move fixture');
          const get = Storage.prototype.getItem, set = Storage.prototype.setItem;
          Storage.prototype.getItem = function (name) {
            if (problem === 'read' && this === localStorage && name === key) throw new DOMException('denied', 'SecurityError');
            return get.call(this, name);
          };
          Storage.prototype.setItem = function (name, value) {
            if (problem === 'preserve' && this === localStorage && name === kept) throw new DOMException('test quota', 'QuotaExceededError');
            set.call(this, name, value);
          };
        }, { key, kept, problem });
      }
      await page.setViewportSize({ width, height: 900 });
      if (scale === 2) await enlarge(page, 2, false, true);
      await open(page, '/', COPY['nav.swap']);
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
      await connectWallet(page, wallet);
      const stored = async () => (await context.storageState()).origins.flatMap(o => o.localStorage).filter(row => row.name === key || row.name === kept);
      const before = await stored();
      if (backup) {
        const nav = page.getByRole('navigation', { name: COPY['nav.main'] });
        await nav.getByRole('link', { name: COPY['nav.activity'], exact: true }).press('Enter');
        await expect(page.getByRole('region', { name: COPY['move.historyTitle'] })).toBeVisible();
        await page.getByLabel(COPY['activity.import'], { exact: true }).setInputFiles({
          name: 'activity.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
        });
        await expect(page.getByText(COPY['activity.save.moves.warning'], { exact: true })).toBeVisible();
        await nav.getByRole('link', { name: COPY['nav.swap'], exact: true }).press('Enter');
      } else {
        expect(before).toEqual([{ name: key, value: 'unreadable move fixture' }]);
      }
      await page.getByRole('button', { name: COPY['move.across'], exact: true }).press('Enter');
      const messages = { read: 'move.historyInvalid', preserve: 'move.unreadableNotKept', save: 'move.notSaved' } as const;
      const alert = page.getByText(COPY[messages[problem]], { exact: true });
      await expect(alert).toBeVisible();
      await expect(alert).toHaveAttribute('role', 'alert');
      await captureWarning(alert, info, `move-storage-${problem}-${width}-${scale}x.png`);
      expect(await stored()).toEqual(before);
      expect(wallet.signed).toHaveLength(0);
      expect(node.included).toHaveLength(0);
      expect(watch.pageErrors).toEqual([]);
      expect(watch.consoleErrors).toEqual([]);
      expect(watch.strayRequests).toEqual([]);
      expect(await cspViolations(page)).toEqual([]);
    });
  }
}
