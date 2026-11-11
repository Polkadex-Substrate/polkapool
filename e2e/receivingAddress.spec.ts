import AxeBuilder from '@axe-core/playwright';
import { COPY } from '../src/copy/en.ts';
import { shortAddress } from '../src/features/swap/format.ts';
import { connection, cspViolations, open } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';

test('the receiving address is readable and keyboard-copyable in the wallet menu at 320 px', async ({ page, context, wallet, node, watch }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await open(page, '/', COPY['nav.swap']);
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet);
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
  const trigger = page.getByRole('banner').getByRole('button', { name: shortAddress(wallet.address) });
  await trigger.click();
  const menu = page.getByRole('group', { name: COPY['wallet.yourAccounts'] });
  const field = menu.getByRole('textbox', { name: COPY['wallet.receivingAddress'] });
  const copy = menu.getByRole('button', { name: COPY['wallet.copyAddress'] });
  await expect(field).toHaveValue(wallet.address);
  await expect(field).toHaveAttribute('readonly', '');
  // Opening starts on the account list. The copy control must be reachable
  // through the normal keyboard order without choosing another account.
  await page.keyboard.press('Shift+Tab');
  await expect(copy).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu.getByRole('status', { name: COPY['wallet.addressCopyStatus'] })).toHaveText(COPY['wallet.addressCopied']);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(wallet.address);
  await expect(copy).toBeFocused();
  const dimensions = await field.evaluate((el) => ({ width: el.clientWidth, contentWidth: el.scrollWidth, height: el.clientHeight, contentHeight: el.scrollHeight }));
  expect(dimensions.contentWidth).toBeLessThanOrEqual(dimensions.width);
  expect(dimensions.contentHeight).toBeLessThanOrEqual(dimensions.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
  expect(await cspViolations(page)).toEqual([]);
});

test('denied clipboard access leaves the full receiving address selected for manual copying', async ({ page, wallet, node, watch }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')),
    } });
  });
  await page.setViewportSize({ width: 320, height: 700 });
  await open(page, '/', COPY['nav.swap']);
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet);
  await page.getByRole('banner').getByRole('button', { name: shortAddress(wallet.address) }).click();
  const menu = page.getByRole('group', { name: COPY['wallet.yourAccounts'] });
  await menu.getByRole('button', { name: COPY['wallet.copyAddress'] }).click();
  await expect(menu.getByRole('status', { name: COPY['wallet.addressCopyStatus'] })).toHaveText(COPY['wallet.addressCopyFailed']);
  const field = menu.getByRole('textbox', { name: COPY['wallet.receivingAddress'] });
  await expect(field).toBeFocused();
  await expect(field).toHaveAccessibleDescription(COPY['wallet.addressCopyFailed']);
  expect(await field.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(wallet.address);
  await expect(menu.getByRole('button', { name: COPY['wallet.copyAddress'] })).toBeEnabled();
  expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
  expect(await cspViolations(page)).toEqual([]);
});
