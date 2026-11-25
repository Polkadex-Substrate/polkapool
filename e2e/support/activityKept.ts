import type { Page } from '@playwright/test';
import { COPY } from '../../src/copy/en.ts';
import { activityKey } from '../../src/core/activity/activity.ts';
import { connection, open, type ChainControl } from './fixtures.ts';
import { connectWallet, expect, NET } from './flowFixtures.ts';
import { confirmByKeyboard } from './keyboardTransaction.ts';
import type { E2eWallet } from './wallet.ts';

/** Complete a real fake-chain swap, then simulate a saved record awaiting verification. */
export async function showKeptActivity(page: Page, wallet: E2eWallet, chain: ChainControl): Promise<void> {
  await open(page, '/', COPY['nav.swap']);
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet);
  await confirmByKeyboard(page, 'swap');
  await expect(page.getByText(COPY['tx.done'], { exact: true })).toBeVisible();
  await page.evaluate((key) => {
    const rows = JSON.parse(localStorage.getItem(key)!) as Array<{ state: string; legs: Array<{ state: string }> }>;
    if (rows.length !== 1) throw new Error('expected one completed fake-chain swap');
    rows[0]!.state = 'broadcast';
    for (const leg of rows[0]!.legs) leg.state = 'broadcast';
    localStorage.setItem(key, JSON.stringify(rows));
  }, activityKey(NET.id));

  // Hold only block-body verification reads. Connection, heads and balances
  // remain live. Manual Check joins the pending automatic scan before release.
  const attach = chain.attach!;
  let held = true;
  const queued: Array<() => void> = [];
  chain.attach = (send) => {
    const served = attach(send);
    return { close: () => served.close(), message(text) {
      if (held && JSON.parse(text).method === 'chain_getBlock') queued.push(() => served.message(text));
      else served.message(text);
    } };
  };
  try {
    await page.reload();
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
    await page.getByRole('combobox', { name: COPY['activity.status'], exact: true }).selectOption('pending');
    await expect(page.locator('ul.activity > li')).toHaveCount(1);
    await expect.poll(() => queued.length).toBeGreaterThan(0);
    const check = page.getByRole('button', { name: COPY['activity.verify'], exact: true });
    await check.focus(); await page.keyboard.press('Enter');
    await expect(page.getByRole('status', { name: COPY['activity.checkStatus'] })).toHaveText(COPY['activity.checking']);
  } finally {
    held = false;
    for (const release of queued.splice(0)) release();
    chain.attach = attach;
  }
  await expect(page.getByRole('status', { name: COPY['activity.checkStatus'] })).toHaveText(COPY['activity.found']);
  await expect(page.getByText(COPY['activity.keptByCheck'], { exact: true })).toBeVisible();
  await expect(page.locator('ul.activity > li')).toHaveCount(1);
  await expect(page.getByText(COPY['tx.done'], { exact: true })).toBeVisible();
}
