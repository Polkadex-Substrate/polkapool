import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { COPY } from '../src/copy/en.ts';
import { activityKey } from '../src/core/activity/activity.ts';
import { unreadableKey } from '../src/core/storage/unreadable.ts';
import { movesKey } from '../src/features/bridge/shared.ts';
import { connection, cspViolations, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';

declare global { interface Window { releaseActivityFile(name: string): Promise<void> } }

// Hold real File.text reads in the browser; no application hooks or wall-clock sleeps.
async function holdFileReads(page: Page) {
  await page.addInitScript(() => {
    const read = File.prototype.text, pending = new Map<string, () => Promise<void>>();
    File.prototype.text = function () {
      if (!this.name.startsWith('held-')) return read.call(this);
      return new Promise<string>((resolve, reject) => {
        pending.set(this.name, async () => { try { resolve(await read.call(this)); } catch (error) { reject(error); } });
      });
    };
    window.releaseActivityFile = async (name) => {
      const release = pending.get(name); if (!release) throw new Error(`No pending read: ${name}`);
      pending.delete(name); await release();
    };
  });
}

function backup(account: string, id: string) {
  const recipient = `0x${'11'.repeat(20)}`;
  const local = { v: 1, id, network: NET.id, account, kind: 'poolAdd', state: 'finalized', createdMs: 1000, updatedMs: 1000,
    legs: [{ chain: 'polkadex', kind: 'poolAdd', state: 'finalized' }], amounts: {}, appCommit: 'test', supportCode: '0xabcd1234' };
  const move = { id: `move-${id}`, network: NET.genesisHash, form: { direction: 'out', asset: 'USDT', text: '1', recipient },
    sender: account, recipient, amount: '1000000', received: '1000000',
    route: { asset: 'USDT', assetId: NET.assets.USDT!.assetsPalletId, contract: NET.bridge!.tokens.USDT, localDecimals: 6, evmDecimals: 6, tokenFee: '0', collector: account, spec: 394 },
    created: 1000, firstBlock: 0, hash: null, commitment: null, callHex: '0x4800', evmTx: null, approval: false, state: 'unknown', timeoutSeconds: 3600 };
  return JSON.stringify({ v: 2, network: NET.id, activity: [local], moves: [move],
    otherUnreadable: [{ key: 'future', raw: JSON.stringify({ future: id }), reason: 'invalid', firstSeen: 1 }] });
}
const status = (page: Page) => page.getByRole('status', { name: COPY['activity.importStatus'] });
const expectImportedBackup = (page: Page) => expect(status(page).getByRole('paragraph')).toHaveText([
  'Added 3. Skipped 0.', '1 newly saved for recovery.',
]);
const navigate = (page: Page, name: string) => page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name, exact: true }).click();
const upload = (page: Page, text: string, name: string) => page.getByLabel(COPY['activity.import'], { exact: true }).setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
const release = (page: Page, name: string) => page.evaluate((name) => window.releaseActivityFile(name), name);
async function stored(page: Page) {
  return page.evaluate(({ local, move, unreadable }) => ({
    local: JSON.parse(localStorage.getItem(local) ?? '[]').map((r: { id: string }) => r.id),
    moves: JSON.parse(localStorage.getItem(move) ?? '[]').map((r: { id: string }) => r.id),
    unreadable: localStorage.getItem(unreadable),
  }), { local: activityKey(NET.id), move: movesKey(NET.id), unreadable: unreadableKey(NET.id) });
}

test('a file import can be cancelled by keyboard and superseded at 320 px without late writes', async ({ page, wallet, node, watch }) => {
  await holdFileReads(page); await page.setViewportSize({ width: 320, height: 700 });
  await open(page, '/', COPY['nav.swap']); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet); await navigate(page, COPY['nav.activity']);
  await expect(page.getByRole('status', { name: COPY['activity.importStatus'] })).toBeAttached();
  const old = backup(wallet.address, 'aaaa1111'), latest = backup(wallet.address, 'bbbb2222');
  await upload(page, old, 'held-cancel.json'); await expect(status(page)).toHaveText(COPY['activity.importReading']);
  const cancel = page.getByRole('button', { name: COPY['activity.cancelImport'] }); await cancel.focus();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
  await page.keyboard.press('Enter'); await expect(status(page)).toHaveText(COPY['activity.importCancelled']);
  await expect(page.getByLabel(COPY['activity.import'], { exact: true })).toBeFocused();
  await release(page, 'held-cancel.json'); expect(await stored(page)).toEqual({ local: [], moves: [], unreadable: null });
  await expect(status(page)).toHaveText(COPY['activity.importCancelled']);
  await upload(page, old, 'held-old.json'); await upload(page, latest, 'latest.json');
  await expectImportedBackup(page); await release(page, 'held-old.json');
  const saved = await stored(page); expect(saved.local).toEqual(['bbbb2222']); expect(saved.moves).toEqual(['move-bbbb2222']);
  expect(saved.unreadable).toContain('bbbb2222'); expect(saved.unreadable).not.toContain('aaaa1111');
  await expectImportedBackup(page); await expect(cancel).toHaveCount(0);
  await page.reload(); await expect(page.getByRole('region', { name: COPY['move.historyTitle'] })).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(2); expect(await stored(page)).toEqual(saved);
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]); expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
});

test('leaving Activity discards a delayed file and returning permits a fresh import', async ({ page, wallet, node, watch }) => {
  await holdFileReads(page); await open(page, '/', COPY['nav.swap']);
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible(); await connectWallet(page, wallet);
  await navigate(page, COPY['nav.activity']); await expect(page.getByRole('status', { name: COPY['activity.importStatus'] })).toBeAttached();
  await upload(page, backup(wallet.address, 'aaaa1111'), 'held-navigation.json'); await expect(status(page)).toHaveText(COPY['activity.importReading']);
  await navigate(page, COPY['nav.swap']); await release(page, 'held-navigation.json');
  expect(await stored(page)).toEqual({ local: [], moves: [], unreadable: null });
  await navigate(page, COPY['nav.activity']); await expect(status(page)).toBeEmpty();
  await upload(page, backup(wallet.address, 'bbbb2222'), 'fresh.json'); await expectImportedBackup(page);
  await page.reload(); await expect(page.getByRole('region', { name: COPY['move.historyTitle'] })).toBeVisible();
  const saved = await stored(page); expect(saved.local).toEqual(['bbbb2222']); expect(saved.moves).toEqual(['move-bbbb2222']);
  expect(saved.unreadable).not.toContain('aaaa1111'); await expect(page.getByRole('listitem')).toHaveCount(2);
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]); expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
});
