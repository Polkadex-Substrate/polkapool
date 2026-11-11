import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { COPY } from '../src/copy/en.ts';
import { activityKey } from '../src/core/activity/activity.ts';
import { connection, cspViolations, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';

async function seed(page: Page, account: string, kind: 'swap' | 'poolAdd') {
  const record = { v: 1, id: 'abcd1234', network: NET.id, account, kind, createdMs: 1000, updatedMs: 1000, state: 'broadcast',
    legs: [{ chain: 'polkadex', kind, state: 'broadcast', txHash: `0x${'ab'.repeat(32)}`, sentBlock: 0 }],
    amounts: { in: '1000000000000', outMin: '1000000', pdex: '1000000000000', usdt: '1000000' },
    ...(kind === 'swap' ? { pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' } } : {}), appCommit: 'test', supportCode: '0xabcd1234' };
  await page.addInitScript(({ key, record }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify([record]));
  }, { key: activityKey(NET.id), record });
}
async function activity(page: Page) {
  await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
  await expect(page.getByRole('region', { name: COPY['activity.localTitle'] })).toBeVisible();
}
const check = (page: Page) => page.getByRole('button', { name: COPY['activity.verify'], exact: true });
const feedback = (page: Page) => page.getByRole('status', { name: COPY['activity.checkStatus'] });
const state = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!)[0].state, activityKey(NET.id));

test('a keyboard check joins a pending Activity scan at 320 px and reload clears only its feedback', async ({ page, wallet, node, chain, watch }) => {
  await seed(page, wallet.address, 'swap'); await page.setViewportSize({ width: 320, height: 700 });
  let held = false;
  const queued: (() => void)[] = [], attach = chain.attach!;
  chain.attach = (send) => {
    const served = attach(send);
    return { close: () => served.close(), message(text) {
      if (held && JSON.parse(text).method === 'chain_getFinalizedHead') queued.push(() => served.message(text));
      else served.message(text);
    } };
  };
  await open(page, '/', COPY['nav.swap']); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet); held = true;
  try {
    await activity(page); await expect.poll(() => queued.length).toBeGreaterThan(0);
    await check(page).focus(); await page.keyboard.press('Enter');
    await expect(check(page)).toBeDisabled(); await expect(feedback(page)).toHaveText(COPY['activity.checking']);
  } finally { held = false; for (const release of queued.splice(0)) release(); }
  await expect(feedback(page)).toHaveText(COPY['activity.notFound']); await expect(check(page)).toBeEnabled();
  expect(await state(page)).toBe('broadcast');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
  await page.reload(); await expect(feedback(page)).toHaveText(''); await expect(check(page)).toBeEnabled();
  expect(await state(page)).toBe('broadcast');
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]); expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
});

test('a pool check cannot prove absence with a missing block; a complete finalized scan after reload can', async ({ page, wallet, node, chain, watch }) => {
  await seed(page, wallet.address, 'poolAdd');
  for (let i = 0; i < NET.limits.mortalityBlocks + 5; i++) node.tick();
  let missing = true;
  const attach = chain.attach!;
  chain.attach = (send) => {
    const served = attach(send);
    return { close: () => served.close(), message(text) {
      const request = JSON.parse(text);
      if (missing && request.method === 'chain_getBlockHash' && Number(request.params[0]) === 1) {
        send(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: `0x${'00'.repeat(32)}` }));
      } else served.message(text);
    } };
  };
  await open(page, '/', COPY['nav.swap']); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet); await activity(page); await check(page).click();
  await expect(feedback(page)).toHaveText(COPY['activity.notFound']); expect(await state(page)).toBe('broadcast');
  await expect(page.getByText(COPY['activity.notFoundExpired'], { exact: true })).toHaveCount(0);
  missing = false; await page.reload(); await expect.poll(() => state(page)).toBe('dropped');
  await expect(feedback(page)).toHaveText('');
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]); expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
});
