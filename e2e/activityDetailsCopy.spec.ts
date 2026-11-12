import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { COPY } from '../src/copy/en.ts';
import { activityKey } from '../src/core/activity/activity.ts';
import { connection, cspViolations, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';

const HASH = `0x${'ab'.repeat(32)}`;
const copy = (page: Page) => page.getByRole('button', { name: COPY['activity.copy'], exact: true });
const status = (page: Page) => page.getByRole('status', { name: COPY['activity.copyStatus'] });
async function seed(page: Page, account: string, denied: boolean) {
  const record = { v: 1, id: 'aaaa1111', network: NET.id, account, kind: 'poolAdd', state: 'finalized', createdMs: 1000, updatedMs: 1000,
    legs: [{ chain: 'polkadex', kind: 'poolAdd', state: 'finalized', txHash: HASH, sentBlock: 10 }],
    amounts: { pdex: '1000000000000', usdt: '1000000', shares: '10' }, appCommit: 'test', supportCode: '0xaaaa1111' };
  await page.addInitScript(({ key, record, denied }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify([record]));
    if (denied) Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')),
    } });
  }, { key: activityKey(NET.id), record, denied });
  return record;
}

for (const denied of [false, true]) {
  test(`${denied ? 'manual' : 'keyboard'} Activity detail copying at 320 px resets after filtering and reload without changing history`, async ({ page, context, wallet, node, watch }) => {
    const record = await seed(page, wallet.address, denied);
    await page.setViewportSize({ width: 320, height: 700 });
    await open(page, '/', COPY['nav.swap']); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    if (!denied) await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
    await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
    await expect(copy(page)).toBeVisible(); await expect(status(page)).toHaveText('');
    await page.getByRole('button', { name: COPY['activity.verify'] }).focus();
    await page.keyboard.press('Tab'); await expect(copy(page)).toBeFocused(); await page.keyboard.press('Enter');
    let details: string;
    if (denied) {
      await expect(status(page)).toHaveText(COPY['activity.copyFailed']);
      const field = page.getByRole('textbox', { name: COPY['activity.details'] });
      await expect(field).toBeFocused(); await expect(field).toHaveAttribute('readonly', ''); details = await field.inputValue();
      expect(await field.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(details);
      await expect(field).toHaveAccessibleDescription(COPY['activity.copyFailed']);
      const width = await field.evaluate((el) => [el.scrollWidth, el.clientWidth]); expect(width[0]!).toBeLessThanOrEqual(width[1]!);
      await page.getByRole('button', { name: COPY['activity.verify'] }).focus();
      await page.keyboard.press('Tab'); await expect(copy(page)).toBeFocused();
      await page.keyboard.press('Tab'); await expect(field).toBeFocused();
      // The next attempt handles an unavailable clipboard too and restores manual selection.
      await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }));
      await copy(page).focus(); await page.keyboard.press('Enter'); await expect(field).toBeFocused();
      expect(await field.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(details);
    } else {
      await expect(status(page)).toHaveText(COPY['activity.copied']);
      details = await page.evaluate(() => navigator.clipboard.readText());
      await expect(copy(page)).toBeFocused();
    }
    for (const full of [wallet.address, HASH, record.supportCode, record.amounts.pdex, record.amounts.usdt]) expect(details).toContain(full);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);

    // A late rejection must preserve deliberate focus movement; then test row removal.
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: () => new Promise<void>((resolve, reject) => {
        (window as unknown as { finishDetailsCopy: (fail: boolean) => void }).finishDetailsCopy = (fail) => fail ? reject(new Error('denied')) : resolve();
      }),
    } }));
    await copy(page).click(); await expect(copy(page)).toBeDisabled(); await expect(status(page)).toHaveText(COPY['activity.copying']);
    const search = page.getByRole('searchbox', { name: COPY['activity.search'] });
    await search.focus();
    await page.evaluate(() => (window as unknown as { finishDetailsCopy: (fail: boolean) => void }).finishDetailsCopy(true));
    await expect(search).toBeFocused(); await expect(status(page)).toHaveText(COPY['activity.copyFailed']);
    await expect(page.getByRole('textbox', { name: COPY['activity.details'] })).toHaveValue(details);
    await copy(page).click(); await expect(status(page)).toHaveText(COPY['activity.copying']);
    await search.fill('no-match'); await expect(copy(page)).toHaveCount(0);
    await page.getByRole('button', { name: COPY['activity.clearFilters'] }).click(); await expect(status(page)).toHaveText('');
    await search.focus(); await page.evaluate((fail) => (window as unknown as { finishDetailsCopy: (fail: boolean) => void }).finishDetailsCopy(fail), denied);
    await expect(search).toBeFocused(); await expect(status(page)).toHaveText(''); await expect(copy(page)).toBeEnabled();
    await expect(page.getByRole('textbox', { name: COPY['activity.details'] })).toHaveCount(0);

    await page.reload(); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await expect(copy(page)).toBeVisible(); await expect(status(page)).toHaveText('');
    expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), activityKey(NET.id))).toEqual([record]);
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
  });
}
