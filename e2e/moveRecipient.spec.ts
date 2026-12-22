// #225. Open the real review, inspect the recipient and cancel without submitting.
import type { Locator, Page, TestInfo } from '@playwright/test';
import { addressWord, asciiHex, bytesCall, call, word } from '../src/bridge/abi.ts';
import { COPY, t } from '../src/copy/en.ts';
import storage from '../test/fixtures/storage-394.json' with { type: 'json' };
import { enlarge } from './support/enlarge.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';
import { captureWarning, expectUncovered } from './support/screenVisibility.ts';

test.use({ blockTimeMs: 0 });

async function mockSepolia(page: Page, invalidPdexUnit = false) {
  const bridge = NET.bridge!;
  const token = '0x' + '34'.repeat(20);
  const replies = new Map([
    [call('host()'), addressWord(bridge.host)],
    [bytesCall('supportedChain(bytes)', asciiHex(bridge.stateMachine)), word(32n) + word(8n) + bridge.palletId.slice(2).padEnd(64, '0')],
    [call('paused()'), word(0n)], [call('frozen()'), word(0n)],
    [call('underlying()'), addressWord(token)], [call('decimals()'), word(6n)],
    [call('dailyCap()'), word(100_000_000n)], [call('usedToday()'), word(0n)],
  ]);
  const fee = bytesCall('feeOf(bytes)', asciiHex(bridge.stateMachine));
  let quotes = 0;
  if (invalidPdexUnit) {
    replies.set(call('decimals()'), word(18n));
    // Fee enabled, but the required amount unit cannot be zero.
    replies.set(fee, word(1n) + word(1n) + word(0n));
  }
  await page.route(new URL(bridge.rpcUrl).href, async route => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const { method, id, params } = route.request().postDataJSON();
    let result: string;
    if (method === 'eth_chainId') result = '0x' + bridge.chainId.toString(16);
    else if (method === 'eth_getCode') result = '0x01';
    else if (method === 'eth_blockNumber') result = '0x10';
    else {
      expect(method).toBe('eth_call');
      if (params[0].data === fee) quotes++;
      const data = replies.get(params[0].data);
      expect(data).toBeDefined();
      result = '0x' + data;
    }
    await route.fulfill({ headers, json: { jsonrpc: '2.0', id, result } });
  });
  return () => quotes;
}

for (const [width, scale] of [[1280, 1], [1280, 2], [320, 1], [320, 2]] as const) {
  test(`Move recipient at ${width}px and ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    node.seedReviewStorage(storage.entries);
    await mockSepolia(page);
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await page.getByRole('button', { name: COPY['move.across'] }).click();
    await page.getByLabel(COPY['move.direction'], { exact: true }).selectOption('out');
    await page.getByRole('combobox', { name: 'To Sepolia' }).selectOption('USDT');
    await page.getByLabel('Amount of tUSDT').fill('2');
    const recipient = '0x' + '12'.repeat(20);
    await page.getByRole('button', { name: 'Send to another address' }).click();
    await page.getByLabel(t('move.recipient', { chain: 'Sepolia' })).fill(recipient);
    const minimum = page.getByRole('status', { name: 'You get at least (estimate)', exact: true });
    await expect(minimum).toHaveText('2 tUSDT');
    const costs = page.locator('.move-card .quote-summary > .row');
    await expect(costs).toContainText('1 tUSDT + 0.01848 PDEX');
    await expect(costs).toContainText('Fees to pay (estimate)');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await costs.scrollIntoViewIfNeeded();
    await info.attach('direct-estimate', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    const review = page.locator('.move-card .btn-cta');
    await review.click();
    const dialog = page.getByRole('dialog', { name: COPY['move.reviewTitle'] });
    await expect(dialog).toBeVisible();
    const tick = dialog.getByRole('checkbox');
    const confirm = dialog.getByRole('button', { name: COPY['move.confirm'] });
    for (const [label, amount] of [
      [COPY['move.sendAmount'], '2 tUSDT'], [COPY['move.tokenFee'], '1 tUSDT'],
      [COPY['move.totalToken'], '3 tUSDT'], [COPY['move.receiveAmount'], '2 tUSDT'],
      [COPY['move.deliveryFee'], '0 PDEX'], [t('move.networkFeeLabel', { network: NET.label }), '0.0154 PDEX'],
    ] as const) {
      await expect(dialog.getByText(label, { exact: true }).locator('..').locator('dd')).toHaveText(amount);
    }
    await expect(dialog).toContainText(recipient);
    await expect(tick).not.toBeChecked();
    await expect(tick).toHaveAccessibleName('This is my address on Sepolia. If I send tokens to the wrong address, I cannot get them back.');
    await expect(dialog).toContainText('You typed or pasted this address. It does not match a connected wallet.');
    await expect(confirm).toBeDisabled();
    await page.evaluate(() => document.fonts.ready);
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    const capture = async (name: string, target: Locator) => {
      await target.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expectUncovered(target);
      await info.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
    };
    await capture('fees', dialog.getByText(COPY['move.totalToken'], { exact: true }));
    await capture('recipient', dialog.getByText(recipient, { exact: true }));
    await capture('warning', dialog.locator('label.check'));
    await capture('issuer', dialog.getByText(COPY['move.blockList.notChecked'], { exact: true }));
    const details = dialog.locator('details');
    const summary = details.locator('summary');
    await summary.focus();
    await expect(summary).toBeFocused();
    await capture(`details-${width}-${scale}x.png`, summary);
    await summary.press('Enter');
    for (const key of ['contract', 'detailsToken', 'detailsHost', 'sourceWallet'] as const) {
      const label = details.getByText(COPY[`move.${key}`], { exact: true });
      await capture(`${key}-${width}-${scale}x.png`, label);
    }
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect(confirm).toBeDisabled();
    await summary.press('Space');
    await expect(details.locator('dl')).toBeHidden();
    await tick.focus();
    await expect(tick).toBeFocused();
    await page.keyboard.press('Space');
    await expect(confirm).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await review.click();
    await expect(dialog.getByRole('heading')).toBeFocused();
    await expect(tick).not.toBeChecked();
    await expect(confirm).toBeDisabled();
    await page.keyboard.press('Escape');
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]);
    expect(watch.pageErrors).toEqual([]);
    expect(watch.consoleErrors).toEqual([]);
  });
}

test.describe('Move warnings', () => {
  // Four tokens cover a smaller move, but sending all four leaves no room for the fee.
  test.use({ funds: { usdt: 4_000_000n } });
  for (const [width, scale] of [[1280, 1], [320, 1], [320, 2]] as const) {
    test(`retry at ${width}px and ${scale}x text`, async ({ page, wallet, node, watch, chain }, info) => {
      node.seedReviewStorage(storage.entries);
      await mockSepolia(page);
      await page.setViewportSize({ width, height: 900 });
      if (scale > 1) await enlarge(page, scale, false, true);
      await open(page, '/', COPY['nav.swap']);
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
      await connectWallet(page, wallet);
      await page.getByRole('button', { name: COPY['move.across'] }).press('Enter');
      await page.getByLabel(COPY['move.direction'], { exact: true }).selectOption('out');
      await page.getByRole('combobox', { name: 'To Sepolia' }).selectOption('USDT');
      const amount = page.getByLabel('Amount of tUSDT');
      await amount.fill('4');
      await page.getByRole('button', { name: 'Send to another address' }).click();
      await page.getByLabel(t('move.recipient', { chain: 'Sepolia' })).fill('0x' + '12'.repeat(20));
      const review = page.getByRole('button', { name: COPY['move.review'], exact: true });
      const dialog = page.getByRole('dialog', { name: COPY['move.reviewTitle'] });
      const alert = page.locator('.move-card form').getByRole('alert');
      async function capture(name: string, target: Locator) {
        await expect(dialog).toHaveCount(0);
        await expect(target).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        // Include the retry action above the alert without putting it under the sticky header.
        await target.evaluate(el => {
          const box = el.getBoundingClientRect();
          const top = el.closest('form')?.querySelector('button[type=submit]')?.getBoundingClientRect().top ?? box.top;
          const header = document.querySelector('header')!.getBoundingClientRect().bottom;
          window.scrollBy({ top: (top + box.bottom - header - innerHeight) / 2, behavior: 'instant' });
        });
        if (name === 'balance') await expectUncovered(review);
        await expectUncovered(target);
        expect(await target.evaluate(el => {
          const box = el.getBoundingClientRect(), tab = document.querySelector('.feedback-tab')?.getBoundingClientRect();
          return el.scrollWidth <= el.clientWidth + 1 && box.left >= 0 && box.right <= innerWidth &&
            (!tab || tab.left >= box.right || tab.top >= box.bottom || tab.bottom <= box.top);
        })).toBe(true);
        await info.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
      }
      await review.press('Enter');
      await expect(alert).toHaveText(COPY['move.balance']);
      await capture('balance', alert);
      await amount.fill('2');
      await expect(alert).toHaveCount(0);
      chain.mode = 'refuse';
      chain.drop();
      try {
        await expect(connection(page, COPY['network.connection.reconnecting'])).toBeVisible({ timeout: 30_000 });
        const mode = page.getByRole('button', { name: COPY['move.across'], exact: true });
        await expect(mode).toBeDisabled();
        await expect(mode).toHaveAccessibleDescription(t('move.offline', { network: NET.label }));
        await capture('offline', page.locator('.move-tabs p'));
      } finally {
        chain.mode = 'ok';
      }
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible({ timeout: 30_000 });
      await expect(review).toBeEnabled();
      await expect(amount).toHaveValue('2');
      await review.press('Enter');
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('checkbox')).not.toBeChecked();
      await expect(dialog.getByRole('button', { name: COPY['move.confirm'] })).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(alert).toHaveCount(0);
      expect(wallet.signed).toHaveLength(0);
      expect(node.included).toHaveLength(0);
      expect(watch.strayRequests).toEqual([]);
      expect(watch.pageErrors).toEqual([]);
    });
  }
});

async function captureAlert(page: Page, alert: Locator, info: TestInfo, error: string) {
  await alert.evaluate(el => {
    const box = el.getBoundingClientRect(), bar = document.querySelector('header')!.getBoundingClientRect();
    window.scrollBy({ top: (box.top + box.bottom - bar.bottom - innerHeight) / 2, behavior: 'instant' });
  });
  await expectUncovered(alert);
  expect(await alert.evaluate(el => {
    const box = el.getBoundingClientRect(), tab = document.querySelector('.feedback-tab')?.getBoundingClientRect();
    return el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1 &&
      box.left >= 0 && box.right <= innerWidth &&
      (!tab || tab.left >= box.right || tab.top >= box.bottom || tab.bottom <= box.top);
  })).toBe(true);
  const path = info.outputPath(error + '.png');
  await page.screenshot({ path, animations: 'disabled' });
  await info.attach(error, { path, contentType: 'image/png' });
}

test.describe('Incoming Move', () => {
  test.use({ funds: { free: 0n, usdt: 0n }, poolShares: false });
  for (const [width, scale] of [[1280, 1], [1280, 2], [320, 1], [320, 2]] as const) {
    test(`receiving minimum and invalid fee unit at ${width}px and ${scale}x text`, async ({ page, node, wallet, watch }, info) => {
      node.seedReviewStorage(storage.entries);
      const quotes = await mockSepolia(page, true);
      await page.addInitScript(chain => {
        const state = window as unknown as { requests: string[] };
        state.requests = [];
        const provider = {
          request: async ({ method }: { method: string }) => {
            state.requests.push(method);
            if (method === 'eth_chainId') return chain;
            if (method === 'eth_requestAccounts' || method === 'eth_accounts') return ['0x' + '12'.repeat(20)];
            throw new Error('Unexpected provider call');
          },
        };
        const info = { uuid: 'test', name: 'Test', rdns: 'app.test', icon: '' };
        window.addEventListener('eip6963:requestProvider', () =>
          window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info, provider } })));
      }, '0x' + NET.bridge!.chainId.toString(16));
      await page.setViewportSize({ width, height: 900 });
      if (scale > 1) await enlarge(page, scale, false, true);
      await open(page, '/', COPY['nav.swap']);
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
      await connectWallet(page, wallet);
      await page.getByRole('button', { name: COPY['move.across'] }).press('Enter');
      const form = page.locator('.move-card form');
      await form.getByLabel(COPY['move.direction'], { exact: true }).selectOption('in');
      await form.getByRole('combobox', { name: /^From / }).selectOption('PDEX');
      await form.getByRole('button', { name: COPY['move.connectEthereum'], exact: true }).press('Enter');
      await expect(form.getByText(COPY['move.ethereumConnected'], { exact: true })).toBeVisible();
      const amount = form.getByLabel('Amount of PDEX');
      const review = form.getByRole('button', { name: COPY['move.review'], exact: true });
      const alert = form.getByRole('alert');
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      for (const [value, error, count] of [['0.1', 'move.receivingBalance', 0], ['2', 'move.feeUnavailable', 1]] as const) {
        await amount.fill(value);
        await expect(alert).toHaveCount(0);
        await review.press('Enter');
        await expect(alert).toHaveText(COPY[error]);
        expect(quotes()).toBe(count);
        await expect(amount).toHaveValue(value);
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await captureAlert(page, alert, info, error);
      }
      expect(await page.evaluate(() => (window as unknown as { requests: string[] }).requests)).toEqual(['eth_requestAccounts', 'eth_chainId', 'eth_accounts']);
      expect(wallet.signed).toHaveLength(0);
      expect(node.included).toHaveLength(0);
      expect(watch.pageErrors).toEqual([]);
      expect(watch.strayRequests).toEqual([]);
    });
  }
});

for (const [width, scale] of [[1280, 1], [1280, 2], [320, 1], [320, 2]] as const) {
  test(`Move address errors at ${width}px and ${scale}x text`, async ({ page, node, wallet, watch }, info) => {
    node.seedReviewStorage(storage.entries);
    const quotes = await mockSepolia(page);
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await page.getByRole('button', { name: COPY['move.across'], exact: true }).press('Enter');
    const form = page.locator('.move-card form');
    const alert = form.getByRole('alert');
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    for (const [direction, address, error] of [
      ['in', 'es', 'move.pastedInvalid'],
      ['out', '0x' + '0'.repeat(40), 'move.evmAddress'],
      ['out', NET.bridge!.host, 'move.evmRecipientContract'],
    ] as const) {
      await form.getByLabel(COPY['move.direction'], { exact: true }).selectOption(direction);
      await form.getByRole('combobox', { name: /^From / }).selectOption('USDT');
      const amount = form.getByLabel('Amount of tUSDT');
      await amount.fill('2');
      if (error !== 'move.evmRecipientContract') await page.getByRole('button', { name: 'Send to another address' }).click();
      const label = direction === 'in' ? COPY['move.pasteRecipient'] : t('move.recipient', { chain: 'Sepolia' });
      const recipient = form.getByLabel(label, { exact: true });
      if (error === 'move.evmAddress') {
        await recipient.focus();
        await expect(recipient).toBeFocused();
        await expect(recipient).toHaveAccessibleName(label);
        await captureWarning(form.getByText(label, { exact: true }), info, `outgoing-address-${width}-${scale}x.png`);
      }
      await recipient.fill(address);
      await expect(alert).toHaveCount(0);
      await form.locator('button[type=submit]').press('Enter');
      await expect(alert).toHaveText(COPY[error]);
      await expect(recipient).toHaveValue(address);
      await expect(amount).toHaveValue('2');
      await expect(page.locator('.wallet-panel')).toHaveCount(0);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await captureAlert(page, alert, info, error);
    }
    expect(quotes()).toBe(0);
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]);
    expect(watch.pageErrors).toEqual([]);
  });
}
