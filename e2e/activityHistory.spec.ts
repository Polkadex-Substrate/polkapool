import AxeBuilder from '@axe-core/playwright';
import { encodeSs58 } from '../src/core/encoding/ss58.ts';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { COPY, t } from '../src/copy/en.ts';
import { movesKey } from '../src/features/bridge/shared.ts';
import { connection, cspViolations, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';

test('bridge-only Activity identifies and orders this account’s transfers through reload at 320 px', async ({ page, wallet, node, watch }) => {
  const recipient = `0x${'11'.repeat(20)}`;
  const other = encodeSs58(new Uint8Array(32).fill(8), (b) => blake2AsU8a(b, 512));
  const saved = (id: string, created: number, amount: string, sender = wallet.address) => ({
    id, network: NET.genesisHash, form: { direction: 'out', asset: 'USDT', text: '1', recipient },
    sender, recipient, amount, received: amount,
    route: { asset: 'USDT', assetId: NET.assets.USDT!.assetsPalletId, contract: NET.bridge!.tokens.USDT, localDecimals: 6, evmDecimals: 6, tokenFee: '0', collector: sender, spec: 394 },
    created, firstBlock: 0, hash: `0x${'ab'.repeat(32)}`, commitment: null, callHex: '0x4800', evmTx: null,
    approval: false, state: 'delivered', timeoutSeconds: 3600,
  });
  const records = [saved('old', 1000, '1000000'), saved('new', 2000, '1234567'), saved('other', 3000, '999000000', other)];
  await page.addInitScript(({ key, records }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(records));
  }, { key: movesKey(NET.id), records });
  await page.setViewportSize({ width: 320, height: 700 });
  await open(page, '/', COPY['nav.swap']);
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet);
  await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
  const list = page.getByRole('list', { name: COPY['move.historyTitle'] });
  const amounts = list.locator('.activity-amounts');
  const expected = [t('move.reviewedAmount', { amount: '1.234567 tUSDT' }), t('move.reviewedAmount', { amount: '1 tUSDT' })];
  await expect(amounts).toHaveText(expected);
  await expect(list.getByRole('heading', { level: 3 })).toHaveText([
    'Move tUSDT from Polkadex testnet to Sepolia', 'Move tUSDT from Polkadex testnet to Sepolia',
  ]);
  // Own saved deliveries stay delivered (audit MON-8); the other account's move is counted, not listed (audit UI-4).
  await expect(list.getByText(COPY['move.state.delivered'], { exact: true })).toHaveCount(2);
  await expect(page.getByText(t('activity.otherMoves', { n: '1' }))).toBeVisible();
  await expect(list.getByText(COPY['move.polkadexAccount'], { exact: true })).toHaveCount(2);
  await expect(page.getByText(COPY['move.progressTitle'], { exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: COPY['activity.emptyTitle'] })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
  await page.reload();
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await expect(amounts).toHaveText(expected);
  await expect(page.getByRole('heading', { name: COPY['activity.emptyTitle'] })).toHaveCount(0);
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
  expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
});

test('Activity waits for saved moves to load before showing an empty account', async ({ page, wallet, node, watch }) => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  await page.route(/\/assets\/controller-[^/]+\.js$/, async (route) => { await gate; await route.continue(); });
  await open(page, '/', COPY['nav.swap']);
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet);
  await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
  try {
    await expect(page.getByText(COPY['activity.movesLoading'], { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: COPY['activity.emptyTitle'] })).toHaveCount(0);
  } finally { release(); }
  await expect(page.getByRole('heading', { name: COPY['activity.emptyTitle'] })).toBeVisible();
  await expect(page.getByText(COPY['activity.empty'], { exact: true })).toBeVisible();
  await expect(page.getByText(COPY['activity.movesLoading'], { exact: true })).toHaveCount(0);
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
  expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
});
