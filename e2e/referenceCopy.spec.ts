import type { BrowserContext, Page } from '@playwright/test';
import type { E2eWallet } from './support/wallet.ts';
import { captureReference } from './support/referenceCapture.ts';
import AxeBuilder from '@axe-core/playwright';
import { COPY, t } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { expectUncovered } from './support/screenVisibility.ts';
import { movesKey } from '../src/features/bridge/shared.ts';
import { connection, cspViolations, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';

async function openMove({ page, context, wallet }: { page: Page; context: BrowserContext; wallet: E2eWallet },
  width: number, scale: number, denied: boolean, commitment: string | null) {
  const recipient = `0x${'11'.repeat(20)}`, reference = `0x${'ab'.repeat(32)}`;
  const record = {
    id: 'copyreference', network: NET.genesisHash, form: { direction: 'out', asset: 'USDT', text: '1', recipient },
    sender: wallet.address, recipient, amount: '1000000', received: '1000000',
    route: { asset: 'USDT', assetId: NET.assets.USDT!.assetsPalletId, contract: NET.bridge!.tokens.USDT, localDecimals: 6, evmDecimals: 6, tokenFee: '0', collector: wallet.address, spec: 394 },
    created: 1000, firstBlock: 0, hash: reference, commitment, callHex: '0x4800', evmTx: null,
    approval: false, state: commitment ? 'delivered' : 'source', timeoutSeconds: 3600,
  };
  await page.addInitScript(({ key, record, denied }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify([record]));
    if (denied) Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')),
    } });
  }, { key: movesKey(NET.id), record, denied });
  await page.setViewportSize({ width, height: 700 });
  if (scale === 2) await enlarge(page, 2, false, true);
  await open(page, '/', COPY['nav.swap']);
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet);
  if (!denied) await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
  await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
  const history = page.getByRole('region', { name: COPY['move.historyTitle'] });
  return { history, recipient, reference };
}

for (const [width, denied, scale] of [
  [320, false, 1], [320, true, 1], [320, false, 2], [320, true, 2], [1280, true, 1], [1280, true, 2],
] as const) {
  test(`${denied ? 'manual' : 'keyboard'} reference copying in Activity at ${width} px with ${scale}x text preserves tracking and survives reload`, async ({ page, context, wallet, node, watch }, info) => {
    const { history, recipient, reference } = await openMove({ page, context, wallet }, width, scale, denied, null);
    const copy = history.getByRole('button', { name: t('reference.copy', { reference: COPY['move.reference'] }) });
    const status = history.getByRole('status', { name: t('reference.status', { reference: COPY['move.reference'] }) });
    await expect(copy).toBeVisible(); await expect(status).toHaveText('');
    // Reach the reference through the normal order: address Copy, explorer link, reference Copy.
    await history.getByRole('button', { name: t('move.copyAddress', { address: recipient }) }).focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(copy).toBeFocused();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await expectUncovered(copy);
    await expect(copy).toHaveText(COPY['tx.copyRecord']);
    if (denied) await captureReference(copy, info, `activity-ready-${width}-${scale}x`);
    await expect(history.getByText(reference, { exact: true })).toBeVisible();
    expect(await copy.evaluate(button => {
      const label = document.createRange();
      label.selectNodeContents(button);
      return label.getClientRects().length;
    }), 'Copy must fit on one line').toBe(1);
    await page.keyboard.press('Enter');
    if (denied) {
      await expect(status).toHaveText(COPY['reference.failed']);
      const field = history.getByRole('textbox', { name: COPY['move.reference'] });
      await expect(field).toHaveValue(reference); await expect(field).toHaveAttribute('readonly', ''); await expect(field).toBeFocused();
      await expect(field).toHaveAccessibleDescription(COPY['reference.failed']);
      expect(await field.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(reference);
      await captureReference(status, info, `activity-denied-${width}-${scale}x`);
      const fieldWidth = await field.evaluate((el) => [el.scrollWidth, el.clientWidth]); expect(fieldWidth[0]!).toBeLessThanOrEqual(fieldWidth[1]!);
    } else {
      await expect(status).toHaveText(COPY['activity.copied']);
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(reference);
      await expect(copy).toBeFocused();
    }
    await expect(copy).toBeEnabled();
    await expect(history.getByText(COPY['move.state.source'])).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
    await page.reload();
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await expect(copy).toBeVisible(); await expect(status).toHaveText('');
    await expect(history.getByText(reference, { exact: true })).toBeVisible();
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
  });
}

// The sending hash and the bridge commitment are both valid hex. Check the value behind each button.
for (const [width, scale] of [[320, 1], [320, 2], [1280, 1], [1280, 2]] as const) {
  test(`Activity copies both Move references at ${width}px with ${scale}x text`, async ({ page, context, wallet, node, watch }, info) => {
    const commitment = `0x${'cd'.repeat(32)}`;
    const { history, reference } = await openMove({ page, context, wallet }, width, scale, false, commitment);
    for (const [key, value] of [['move.reference', reference], ['move.deliveryReference', commitment]] as const) {
      const label = COPY[key];
      await expect(history.getByText(label, { exact: true })).toBeVisible();
      await expect(history.getByText(value, { exact: true })).toBeVisible();
      const button = history.getByRole('button', { name: t('reference.copy', { reference: label }), exact: true });
      await button.focus();
      await captureReference(button, info, `${key}-${width}-${scale}x`);
      await page.keyboard.press('Enter');
      await expect(history.getByRole('status', { name: t('reference.status', { reference: label }) })).toHaveText(COPY['activity.copied']);
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(value);
    }
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
  });
}
