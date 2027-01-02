// #225. Compare the estimate before a move and while a saved move awaits confirmation.
import type { Page } from '@playwright/test';
import { call, word } from '../src/bridge/abi.ts';
import { COPY, t } from '../src/copy/en.ts';
import { movesKey } from '../src/features/bridge/shared.ts';
import { activityFilterFixture } from './support/activityFilterFixture.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';
import { captureWarning } from './support/screenVisibility.ts';
import type { E2eWallet } from './support/wallet.ts';
import { pickDirection } from './support/direction.ts';

async function openPendingMove(page: Page, wallet: E2eWallet, ageMinutes: number, timeoutSeconds: number | null, receipt = () => 0n) {
  const record = {
    ...activityFilterFixture(wallet.address).move, state: 'delivery', commitment: `0x${'cd'.repeat(32)}`,
    created: Date.now() - ageMinutes * 60_000, timeoutSeconds,
  };
  await page.evaluate(({ key, record }) => localStorage.setItem(key, JSON.stringify([record])), { key: movesKey(NET.id), record });
  // Keep the receipt pending unless the test explicitly finalizes it.
  const bridge = NET.bridge!;
  await page.route(new URL(bridge.rpcUrl).href, async route => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const { method, id, params } = route.request().postDataJSON();
    if (method === 'eth_chainId') return route.fulfill({ headers, json: { jsonrpc: '2.0', id, result: '0x' + bridge.chainId.toString(16) } });
    expect(method).toBe('eth_call');
    expect(params).toEqual([{ to: bridge.host, data: call('requestReceipts(bytes32)', record.commitment.slice(2)) }, 'finalized']);
    await route.fulfill({ headers, json: { jsonrpc: '2.0', id, result: '0x' + word(receipt()) } });
  });
  await page.reload();
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet);
  await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
  const history = page.getByRole('region', { name: COPY['move.historyTitle'] });
  await expect(history.locator('.move-state')).toHaveAttribute('data-state', 'delivery');
  return history;
}

for (const [width, scale] of [[1280, 1], [1280, 2], [320, 1], [320, 2]] as const) {
  test(`outgoing estimate on the form and in Activity at ${width}px and ${scale}x text`, async ({ page, node, wallet, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await page.getByRole('button', { name: COPY['move.across'] }).click();
    await pickDirection(page, 'out');
    const summary = page.locator('.move-card .quote-summary');
    const estimate = summary.getByText(COPY['move.waitOut'], { exact: true });
    await expect(summary.getByText('Funds can arrive in about 5 minutes', { exact: true })).toBeVisible();
    await expect(estimate).toBeHidden();
    await summary.locator('.move-details > summary').click();
    await expect(estimate).toBeVisible();
    await expect(summary.getByText(COPY['move.expiryNoteNone'])).toBeVisible();
    await captureWarning(estimate, info, `outgoing-form-${width}-${scale}x.png`);

    let receipt = 0n;
    const history = await openPendingMove(page, wallet, 10, 0, () => receipt);
    const saved = history.getByText(COPY['move.waitOut'], { exact: true });
    await expect(saved).toBeVisible();
    await expect(history.getByText(COPY['move.state.delivered'])).toHaveCount(0);
    await captureWarning(saved, info, `outgoing-history-${width}-${scale}x.png`);
    const status = history.locator('.move-state');
    await expect(status).toContainText(COPY['move.state.delivery']);
    await captureWarning(status, info, `receipt-pending-${width}-${scale}x.png`);
    // Reload resumes the saved commitment. A manual check would restart at the source instead.
    receipt = 1n;
    await page.reload();
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await expect(status).toHaveAttribute('data-state', 'delivered');
    await expect(status).toContainText(COPY['move.state.delivered']);
    await expect(history.getByText(COPY['move.state.delivery'])).toHaveCount(0);
    await captureWarning(status, info, `receipt-confirmed-${width}-${scale}x.png`);

    // Addresses can break anywhere. Explorer names and wallet instructions should wrap at spaces.
    const addresses = history.locator('.address-line');
    await expect(addresses).toHaveCount(3);
    await expect(addresses.getByRole('link')).toHaveCount(2);
    await expect(history.getByRole('button', { name: COPY['move.addToWallet'] })).toBeDisabled();
    const instructions = history.getByText(t('move.importManually', { chain: NET.bridge!.chainName, mode: COPY['move.across'] }), { exact: true });
    await expect(instructions).toBeVisible();
    const split = await addresses.getByRole('link').or(instructions).evaluateAll(elements => {
      const range = document.createRange();
      return elements.flatMap(el => {
        const text = el.firstChild!;
        return [...text.textContent!.matchAll(/\S+/g)].flatMap(word => {
          range.setStart(text, word.index);
          range.setEnd(text, word.index + word[0].length);
          return range.getClientRects().length === 1 ? [] : [word[0]];
        });
      });
    });
    expect(split).toEqual([]);
    for (const line of await addresses.all()) {
      const address = await line.locator('.move-address').innerText();
      const copy = line.getByRole('button', { name: t('move.copyAddress', { address }), exact: true });
      await copy.focus();
      await expect(copy).toBeFocused();
      expect(await line.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    }
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]); expect(watch.pageErrors).toEqual([]);
  });

  for (const [kind, timeout, limit, message] of [
    ['delayed', 86400, '24 hours', COPY['move.delayed']],
    ['elapsed', 3600, '1 hour', t('move.expired', { window: '1 hour' })],
    ['missing', null, COPY['move.windowUnknown'], COPY['move.windowUnknownNote']],
  ] as const) {
    test(`saved move with ${kind} timing at ${width}px and ${scale}x text`, async ({ page, node, wallet, watch }, info) => {
      await page.setViewportSize({ width, height: 900 });
      if (scale > 1) await enlarge(page, scale, false, true);
      await open(page, '/', COPY['nav.swap']);
      const history = await openPendingMove(page, wallet, 120, timeout);
      const warning = history.getByText(message, { exact: true });
      const row = history.locator('.kv > div').filter({ has: page.getByText(COPY['move.reviewedWindow'], { exact: true }) });
      await expect(warning).toBeVisible();
      await expect(row.locator('dd')).toHaveText(limit);
      await expect(history.getByText(COPY['move.waitOut'])).toHaveCount(0);
      await expect(history.getByText(COPY['move.state.delivered'])).toHaveCount(0);
      if (kind === 'elapsed') await expect(history.getByRole('link', { name: COPY['help.q.noDeadline'] })).toBeVisible();
      await captureWarning(warning, info, `limit-${kind}-${width}-${scale}x.png`);
      await captureWarning(row, info, `label-${kind}-${width}-${scale}x.png`);
      // Keep a short duration together. A longer missing-value message may wrap between words.
      const broken = await row.locator('dd').evaluate(value => {
        const text = value.firstChild!;
        const range = document.createRange();
        return [...text.textContent!.matchAll(/\d+ \w+|\S+/g)].flatMap(match => {
          range.setStart(text, match.index);
          range.setEnd(text, match.index + match[0].length);
          return range.getClientRects().length === 1 ? [] : [match[0]];
        });
      });
      expect(broken).toEqual([]);
      expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
      expect(watch.strayRequests).toEqual([]); expect(watch.pageErrors).toEqual([]);
    });
  }
}
