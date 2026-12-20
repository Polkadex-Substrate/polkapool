import { enlarge } from './support/enlarge.ts';
import { expectUncovered } from './support/screenVisibility.ts';
import AxeBuilder from '@axe-core/playwright';
import { bridgeAddressFixture, pendingEthereumAnswer, PENDING_ETHEREUM_READS } from './support/bridgeAddressFixture.ts';
import { COPY, t } from '../src/copy/en.ts';
import { movesKey } from '../src/features/bridge/shared.ts';
import { connection, cspViolations, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';

for (const [direction, scale] of [['in', 1], ['out', 1], ['out', 2]] as const) {
  test(`${direction} move address copying at 320 px (${scale}x text) supports keyboard, manual fallback and reload without a submission`, async ({ page, context, wallet, node, watch }, info) => {
    const record = bridgeAddressFixture(direction, wallet.address), recipient = record.recipient;
    // A valid incoming record is polled on load. Keep it pending on the fake
    // Ethereum chain: no receipt, and a reference whose nonce the node does not
    // know yet (audit MON-10, DECISIONS 205). Any other RPC fails the test.
    const asked: string[] = [];
    if (direction === 'in') await page.route(new URL(NET.bridge!.rpcUrl).href, async (route) => {
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type' };
      if (route.request().method() === 'OPTIONS') { await route.fulfill({ status: 204, headers: cors }); return; }
      expect(route.request().method()).toBe('POST');
      const request = route.request().postDataJSON() as { id: number; method: string };
      asked.push(request.method); expect(PENDING_ETHEREUM_READS).toContain(request.method);
      await route.fulfill({ status: 200, contentType: 'application/json', headers: cors,
        body: JSON.stringify({ jsonrpc: '2.0', id: request.id, result: pendingEthereumAnswer(request.method) }) });
    });
    await page.addInitScript(({ key, record }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify([record]));
    }, { key: movesKey(NET.id), record });
    await page.setViewportSize({ width: 320, height: 700 });
    if (scale > 1) await enlarge(page, scale, false, true);
    await open(page, '/', COPY['nav.swap']); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
    await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
    const history = page.getByRole('region', { name: COPY['move.historyTitle'] });
    const copy = history.getByRole('button', { name: t('move.copyAddress', { address: recipient }) });
    const status = history.getByRole('status', { name: t('move.addressCopyStatus', { address: recipient }) });
    await expect(copy).toBeVisible(); await expect(status).toHaveText('');
    if (direction === 'in') {
      const source = history.getByRole('link', { name: t('move.viewSource', { explorer: NET.bridge!.explorerName }) });
      await expect(source).toHaveAttribute('href', `${NET.bridge!.explorerUrl}/tx/${record.hash}`);
      await expect(source).toHaveAttribute('target', '_blank'); await expect(source).toHaveAttribute('rel', 'noopener noreferrer');
    } else {
      await expect(history.getByRole('link', { name: COPY['move.viewWalletReference'] })).toHaveCount(0);
      await expect(history.getByRole('link', { name: COPY['swap.viewRecord'] })).toHaveCount(0);
    }

    await copy.focus(); await page.keyboard.press('Enter'); await expect(status).toHaveText(COPY['move.copied']);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(recipient); await expect(copy).toBeFocused();

    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')),
    } }));
    await page.keyboard.press('Enter'); await expect(status).toHaveText(COPY['move.copyFailed']);
    const field = history.getByRole('textbox', { name: t('move.addressField', { address: recipient }) });
    await expect(field).toHaveValue(recipient); await expect(field).toHaveAttribute('readonly', ''); await expect(field).toBeFocused();
    expect(await field.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(recipient);
    await expect(field).toHaveAccessibleDescription(COPY['move.copyFailed']);
    const width = await field.evaluate((el) => [el.scrollWidth, el.clientWidth]); expect(width[0]!).toBeLessThanOrEqual(width[1]!);
    await page.keyboard.press('Tab'); await expect(copy).toBeFocused();
    const explorer = history.getByRole('link', { name: t('move.explorerLink', { address: recipient, explorer: NET.bridge!.explorerName }) });
    if (direction === 'out') {
      await page.keyboard.press('Tab'); await expect(explorer).toBeFocused();
      await expect(explorer).toHaveAttribute('href', `${NET.bridge!.explorerUrl}/address/${recipient}`);
    } else await expect(explorer).toHaveCount(0);
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }));
    await copy.focus(); await page.keyboard.press('Enter'); await expect(field).toBeFocused();
    expect(await field.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(recipient);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);

    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: () => new Promise<void>((resolve, reject) => {
        (window as unknown as { finishAddressCopy: (fail: boolean) => void }).finishAddressCopy = (fail) => fail ? reject(new Error('denied')) : resolve();
      }),
    } }));
    await copy.click(); await expect(copy).toBeDisabled(); await expect(status).toHaveText(COPY['move.copyingAddress']);
    await expect(copy).toBeFocused(); await page.keyboard.press('Enter'); await expect(copy).toBeFocused();
    if (direction === 'out') {
      for (const width of [1280, 320]) {
        await page.setViewportSize({ width, height: 700 });
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        await status.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await expectUncovered(status);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await info.attach(`address-pending-${width}-${scale}x.png`, {
          body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png',
        });
        await expect(copy).toBeFocused();
      }
    }
    const search = page.getByRole('searchbox', { name: COPY['activity.search'] });
    await search.fill('no-match'); await expect(copy).toHaveCount(0);
    await page.getByRole('button', { name: COPY['activity.clearFilters'] }).click(); await expect(status).toHaveText(''); await search.focus();
    await page.evaluate((fail) => (window as unknown as { finishAddressCopy: (fail: boolean) => void }).finishAddressCopy(fail), direction === 'in');
    await expect(search).toBeFocused(); await expect(field).toHaveCount(0); await expect(status).toHaveText(''); await expect(copy).toBeEnabled();
    await page.reload(); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await expect(copy).toBeVisible(); await expect(status).toHaveText(''); await expect(history.getByText(recipient, { exact: true })).toBeVisible();
    expect((await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), movesKey(NET.id)))[0]).toMatchObject({ id: record.id, sender: record.sender, recipient });
    // The waiting move was read on load, its nonce asked for by reference (DECISIONS 205).
    if (direction === 'in') await expect.poll(() => [...new Set(asked)].sort()).toEqual([...PENDING_ETHEREUM_READS].sort());
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
  });
}
