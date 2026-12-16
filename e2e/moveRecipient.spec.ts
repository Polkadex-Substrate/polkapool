// #225. Open the real review, inspect the recipient and cancel without submitting.
import type { Locator, Page } from '@playwright/test';
import { addressWord, asciiHex, bytesCall, call, word } from '../src/bridge/abi.ts';
import { COPY, t } from '../src/copy/en.ts';
import storage from '../test/fixtures/storage-394.json' with { type: 'json' };
import { enlarge } from './support/enlarge.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';

test.use({ blockTimeMs: 0 });

async function mockSepolia(page: Page) {
  const bridge = NET.bridge!;
  const token = '0x' + '34'.repeat(20);
  const replies = new Map([
    [call('host()'), addressWord(bridge.host)],
    [bytesCall('supportedChain(bytes)', asciiHex(bridge.stateMachine)), word(32n) + word(8n) + bridge.palletId.slice(2).padEnd(64, '0')],
    [call('paused()'), word(0n)], [call('frozen()'), word(0n)],
    [call('underlying()'), addressWord(token)], [call('decimals()'), word(6n)],
    [call('dailyCap()'), word(100_000_000n)], [call('usedToday()'), word(0n)],
  ]);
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
      const data = replies.get(params[0].data);
      expect(data).toBeDefined();
      result = '0x' + data;
    }
    await route.fulfill({ headers, json: { jsonrpc: '2.0', id, result } });
  });
}

for (const [width, scale] of [[1280, 1], [320, 1], [320, 2]] as const) {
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
    await page.getByLabel(t('move.recipient', { chain: 'Sepolia' })).fill(recipient);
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
