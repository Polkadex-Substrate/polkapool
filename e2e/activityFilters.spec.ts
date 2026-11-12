import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { COPY, t } from '../src/copy/en.ts';
import { activityKey } from '../src/core/activity/activity.ts';
import { movesKey } from '../src/features/bridge/shared.ts';
import { connection, cspViolations, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';

const HASH = `0x${'ab'.repeat(32)}`;
async function seed(page: Page, account: string, pools = false, bridgeActions = false) {
  const recipient = `0x${'11'.repeat(20)}`;
  const move = { id: 'filtermove', network: NET.genesisHash, form: { direction: 'out', asset: 'USDT', text: '1', recipient },
    sender: account, recipient, amount: '1000000', received: '1000000',
    route: { asset: 'USDT', assetId: NET.assets.USDT!.assetsPalletId, contract: recipient, localDecimals: 6, evmDecimals: 6, tokenFee: '0', collector: account, spec: 394 },
    created: 1000, firstBlock: 0, hash: HASH, commitment: null, callHex: '0x4800', evmTx: null, approval: false, state: 'source', timeoutSeconds: 3600 };
  const local = { v: 1, id: 'abcd1234', network: NET.id, account, kind: 'swap', createdMs: 1000, updatedMs: 1000,
    state: 'failed', legs: [{ chain: 'polkadex', kind: 'swap', state: 'failed' }],
    amounts: { in: '1000000000000', outMin: '1000000' }, pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' }, appCommit: 'test', supportCode: '0xabcd1234' };
  const records = [local, ...(pools ? ['poolAdd', 'poolRemove'].map((kind, i) => ({ ...local,
    id: i === 0 ? 'dddd1111' : 'eeee2222', kind, pair: undefined,
    legs: [{ chain: 'polkadex', kind, state: 'failed' }],
    amounts: { pdex: '1000000000000', usdt: '1000000', pdexMin: '1', usdtMin: '1', shares: '10' },
    supportCode: i === 0 ? '0xdddd1111' : '0xeeee2222',
  })) : [])];
  const incoming = { ...move, id: 'incoming', sender: recipient, recipient: account, hash: `0x${'cd'.repeat(32)}`,
    form: { ...move.form, direction: 'in', recipient: account }, state: 'delivered',
    evmTx: { from: recipient, to: recipient, data: move.callHex, value: '0x0' } };
  const approval = { ...incoming, id: 'approval', hash: `0x${'ef'.repeat(32)}`, approval: true, state: 'approved', timeoutSeconds: null };
  const moves = bridgeActions ? [move, incoming, approval] : [move];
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
  await search.fill('no-matches');
  const downloaded = page.waitForEvent('download'); await page.getByRole('button', { name: COPY['activity.export'] }).click();
  const download = await downloaded, backup = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(backup.activity).toHaveLength(1); expect(backup.moves).toHaveLength(2);
  await type.focus(); await page.keyboard.press('Tab'); await expect(page.getByRole('combobox', { name: COPY['activity.status'] })).toBeFocused();
  await page.keyboard.press('Tab'); await expect(page.getByRole('button', { name: COPY['activity.clearFilters'] })).toBeFocused();
  await page.keyboard.press('Enter'); await expect(search).toHaveValue(''); await expect(type).toHaveValue('all');
  await expect(count).toHaveText(t('activity.resultCount', { n: '3' }));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
  await type.selectOption('pool'); await search.fill('something'); await page.getByRole('combobox', { name: COPY['activity.status'] }).selectOption('stopped'); await page.reload();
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
    await expect(page.getByText(COPY['activity.noMatchesPartial'], { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: COPY['activity.emptyTitle'] })).toHaveCount(0);
  } finally { release(); }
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
  for (const [value, n] of [['pending', '1'], ['completed', '2'], ['stopped', '1']] as const) {
    await status.selectOption(value); await expect(count).toHaveText(t('activity.resultCount', { n }));
  }
  await status.selectOption('all');

  for (const [kind, id] of [['moveIn', 'incoming'], ['moveOut', 'filtermove'], ['approval', 'approval']] as const) {
    await type.selectOption(kind); await expect(count).toHaveText(t('activity.resultCount', { n: '1' }));
    await search.fill(`${NET.bridge!.chainName} ${id}`); await expect(count).toHaveText(t('activity.resultCount', { n: '1' }));
    await search.fill('');
  }
  await status.selectOption('completed');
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
