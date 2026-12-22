import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { activityFilterFixture, ACTIVITY_FILTER_HASH, BRIDGE_STATUS_COUNTS } from './support/activityFilterFixture.ts';
import { COPY, t } from '../src/copy/en.ts';
import { activityKey } from '../src/core/activity/activity.ts';
import { movesKey } from '../src/features/bridge/shared.ts';
import { connection, cspViolations, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';

const HASH = ACTIVITY_FILTER_HASH;
async function seed(page: Page, account: string, pools = false, bridgeActions = false) {
  const { move, records, moves } = activityFilterFixture(account, pools, bridgeActions);
  await page.addInitScript(({ moveKey, localKey, moves, records }) => {
    if (!localStorage.getItem(moveKey)) localStorage.setItem(moveKey, JSON.stringify(moves));
    if (!localStorage.getItem(localKey)) localStorage.setItem(localKey, JSON.stringify(records));
  }, { moveKey: movesKey(NET.id), localKey: activityKey(NET.id), moves, records });
  return move;
}

test('Activity filters at 320 px are keyboard reachable, keep complete backups and reset on reload', async ({ page, wallet, node, watch }) => {
  const move = await seed(page, wallet.address);
  await page.setViewportSize({ width: 320, height: 700 });
  await open(page, '/', COPY['nav.swap']); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet);
  await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
  const search = page.getByRole('searchbox', { name: COPY['activity.search'] });
  const type = page.getByRole('combobox', { name: COPY['activity.type'] });
  const count = page.getByRole('status', { name: COPY['activity.results'] });
  await expect(count).toHaveText(t('activity.resultCount', { n: '2' }));
  await expect(search).toHaveAttribute('placeholder', COPY['activity.searchHint']);
  await search.fill(`${NET.bridge!.chainName.toUpperCase()} USDT`);
  await expect(count).toHaveText(t('activity.resultCount', { n: '1' }));
  await expect(page.getByText(HASH, { exact: true })).toBeVisible();
  await search.fill(NET.label); await expect(count).toHaveText(t('activity.resultCount', { n: '2' }));
  await search.fill('');

  await search.focus(); await page.keyboard.press('Tab'); await expect(type).toBeFocused();
  await type.selectOption('move'); await search.fill(HASH.toUpperCase());
  await expect(count).toHaveText(t('activity.resultCount', { n: '1' })); await expect(page.getByText(HASH, { exact: true })).toBeVisible();

  const newest = { ...move, id: 'newest', hash: `0x${'cd'.repeat(32)}`, created: 9000 };
  await search.fill(newest.hash);
  await expect(page.getByRole('heading', { name: COPY['activity.noMatches'] })).toBeVisible();
  await expect(page.getByRole('heading', { name: COPY['activity.emptyTitle'] })).toHaveCount(0);
  await page.getByLabel(COPY['activity.import'], { exact: true }).setInputFiles({ name: 'activity.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ v: 2, network: NET.id, activity: [], moves: [newest] })) });
  await expect(page.getByText(newest.hash, { exact: true })).toBeVisible(); await expect(count).toHaveText(t('activity.resultCount', { n: '1' }));
  await search.fill('');
  const order = page.getByRole('combobox', { name: COPY['activity.order'] });
  const moveRows = page.locator('.move-history > li');
  await expect(moveRows.first()).toContainText(newest.hash);
  await order.selectOption('oldest'); await expect(moveRows.first()).toContainText(HASH);
  await expect(moveRows.last()).toContainText(newest.hash);
  await search.fill('no-matches');
  const downloaded = page.waitForEvent('download'); await page.getByRole('button', { name: COPY['activity.export'] }).click();
  const download = await downloaded, backup = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(backup.activity).toHaveLength(1); expect(backup.moves).toHaveLength(2);
  await type.focus(); await page.keyboard.press('Tab'); await expect(page.getByRole('combobox', { name: COPY['activity.status'] })).toBeFocused();
  await page.keyboard.press('Tab'); await expect(order).toBeFocused();
  await page.keyboard.press('Tab'); await expect(page.getByRole('button', { name: COPY['activity.clearFilters'] })).toBeFocused();
  await page.keyboard.press('Enter'); await expect(search).toHaveValue(''); await expect(type).toHaveValue('all'); await expect(order).toHaveValue('newest');
  await expect(count).toHaveText(t('activity.resultCount', { n: '3' }));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
  await type.selectOption('pool'); await search.fill('something'); await page.getByRole('combobox', { name: COPY['activity.status'] }).selectOption('stopped'); await order.selectOption('oldest'); await page.reload();
  await expect(order).toHaveValue('newest');
  await expect(page.getByRole('combobox', { name: COPY['activity.status'] })).toHaveValue('all');
  await expect(count).toHaveText(t('activity.resultCount', { n: '3' })); await expect(search).toHaveValue(''); await expect(type).toHaveValue('all');
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]); expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
});

test('a filtered result updates when delayed bridge history arrives without clearing the search', async ({ page, wallet, node, watch }) => {
  await seed(page, wallet.address);
  let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
  await page.route(/\/assets\/controller-[^/]+\.js$/, async (route) => { await gate; await route.continue(); });
  await open(page, '/', COPY['nav.swap']); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet);
  await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
  const search = page.getByRole('searchbox', { name: COPY['activity.search'] });
  const type = page.getByRole('combobox', { name: COPY['activity.type'] });
  try {
    await type.selectOption('move'); await search.fill(HASH);
    await expect(page.getByText(COPY['activity.movesLoading'], { exact: true })).toBeVisible();
    // The saved move is listed as stored, read-only, while its history loads (audit UI-10).
    await expect(page.getByText(HASH, { exact: true })).toBeVisible();
    await expect(page.getByText(COPY['move.check.offline'], { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: COPY['activity.emptyTitle'] })).toHaveCount(0);
  } finally { release(); }
  await expect(page.getByText(COPY['move.check.offline'], { exact: true })).toHaveCount(0);
  await expect(page.getByText(HASH, { exact: true })).toBeVisible();
  await expect(search).toHaveValue(HASH); await expect(type).toHaveValue('move');
  await expect(page.getByRole('status', { name: COPY['activity.results'] })).toHaveText(t('activity.resultCount', { n: '1' }));
  await expect(page.getByRole('heading', { name: COPY['activity.noMatches'] })).toHaveCount(0);
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]); expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
});


test('pool deposit and withdrawal filters at 320 px retain complete backups', async ({ page, wallet, node, watch }) => {
  await seed(page, wallet.address, true);
  await page.setViewportSize({ width: 320, height: 700 });
  await open(page, '/', COPY['nav.swap']); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet);
  await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
  const type = page.getByRole('combobox', { name: COPY['activity.type'] });
  const search = page.getByRole('searchbox', { name: COPY['activity.search'] });
  const count = page.getByRole('status', { name: COPY['activity.results'] });
  await expect(count).toHaveText(t('activity.resultCount', { n: '4' }));
  for (const [kind, reference] of [['poolAdd', 'dddd1111'], ['poolRemove', 'eeee2222']]) {
    await type.selectOption(kind!); await expect(count).toHaveText(t('activity.resultCount', { n: '1' }));
    await search.fill(`${NET.label} ${reference}`); await expect(count).toHaveText(t('activity.resultCount', { n: '1' }));
    await search.fill('');
  }
  const downloaded = page.waitForEvent('download'); await page.getByRole('button', { name: COPY['activity.export'] }).click();
  const download = await downloaded, backup = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(backup.activity).toHaveLength(3); expect(backup.moves).toHaveLength(1);
  await type.selectOption('pool'); await expect(count).toHaveText(t('activity.resultCount', { n: '2' }));
  expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]); expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
});


test('bridge action filters at 320 px distinguish approvals and retain all records in export', async ({ page, wallet, node, watch }) => {
  await seed(page, wallet.address, false, true);
  await page.setViewportSize({ width: 320, height: 700 });
  await open(page, '/', COPY['nav.swap']); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet);
  await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
  const type = page.getByRole('combobox', { name: COPY['activity.type'] });
  const search = page.getByRole('searchbox', { name: COPY['activity.search'] });
  const count = page.getByRole('status', { name: COPY['activity.results'] });
  await expect(count).toHaveText(t('activity.resultCount', { n: '4' }));
  const status = page.getByRole('combobox', { name: COPY['activity.status'] });
  for (const [value, n] of BRIDGE_STATUS_COUNTS) {
    await status.selectOption(value); await expect(count).toHaveText(t('activity.resultCount', { n }));
  }
  await status.selectOption('all');

  for (const [kind, id] of [['moveIn', 'incoming'], ['moveOut', 'filtermove'], ['approval', 'approval']] as const) {
    await type.selectOption(kind); await expect(count).toHaveText(t('activity.resultCount', { n: '1' }));
    await search.fill(`${NET.bridge!.chainName} ${id}`); await expect(count).toHaveText(t('activity.resultCount', { n: '1' }));
    await search.fill('');
  }
  // The loop leaves Token approvals selected: the approval alone is completed,
  // then with every type the delivery too, both kept after a reload (audit MON-8, DECISIONS 194).
  await status.selectOption('completed');
  await expect(count).toHaveText(t('activity.resultCount', { n: '1' }));
  await type.selectOption('all'); await expect(count).toHaveText(t('activity.resultCount', { n: '2' }));
  await search.fill('nomatchanywhere');
  await expect(count).toHaveText(t('activity.resultCount', { n: '0' }));
  await expect(page.getByRole('heading', { name: COPY['activity.noMatches'] })).toBeVisible();
  await search.fill('');
  const downloaded = page.waitForEvent('download'); await page.getByRole('button', { name: COPY['activity.export'] }).click();
  const download = await downloaded, backup = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(backup.activity).toHaveLength(1); expect(backup.moves).toHaveLength(3);
  await status.selectOption('all');
  await type.selectOption('move'); await expect(count).toHaveText(t('activity.resultCount', { n: '3' }));
  expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]); expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
});

test('an open Activity tab lists and exports the swap and Move saved in another tab', async ({ page, wallet }) => {
  await open(page, '/', COPY['nav.swap']);
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet);
  await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
  await expect(page.getByRole('heading', { name: COPY['activity.emptyTitle'] })).toBeVisible();
  const writer = await page.context().newPage();
  await writer.route('**/history-writer', route => route.fulfill({ contentType: 'text/html', body: '<title>Writer</title>' }));
  await writer.goto(new URL('/history-writer', page.url()).href);
  const { moves, records } = activityFilterFixture(wallet.address);
  await writer.evaluate(({ localKey, moveKey, records, moves }) => {
    localStorage.setItem(localKey, JSON.stringify(records));
    localStorage.setItem(moveKey, JSON.stringify(moves));
  }, { localKey: activityKey(NET.id), moveKey: movesKey(NET.id), records, moves });
  await writer.close();
  await expect(page.getByRole('status', { name: COPY['activity.results'] })).toHaveText(t('activity.resultCount', { n: '2' }));
  await expect(page.getByText(HASH, { exact: true })).toBeVisible();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: COPY['activity.export'] }).click();
  const backup = JSON.parse(await readFile(await (await downloaded).path(), 'utf8'));
  expect(backup.activity).toMatchObject([{ id: records[0]!.id }]);
  expect(backup.moves).toMatchObject([{ id: moves[0]!.id }]);
});
