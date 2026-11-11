import AxeBuilder from '@axe-core/playwright';
import { COPY, t } from '../src/copy/en.ts';
import { movesKey } from '../src/features/bridge/shared.ts';
import { connection, cspViolations, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';

for (const direction of ['in', 'out'] as const) {
  test(`${direction} move address copying at 320 px supports keyboard, manual fallback and reload without a submission`, async ({ page, context, wallet, node, watch }) => {
    const evm = `0x${'aB'.repeat(20)}`, recipient = direction === 'in' ? wallet.address : evm;
    const record = {
      id: 'copyaddress', network: NET.genesisHash, form: { direction, asset: 'USDT', text: '1', recipient },
      sender: direction === 'in' ? evm : wallet.address, recipient, amount: '1000000', received: '1000000',
      route: { asset: 'USDT', assetId: NET.assets.USDT!.assetsPalletId, contract: evm, localDecimals: 6, evmDecimals: 6, tokenFee: '0', collector: wallet.address, spec: 394 },
      created: 1000, firstBlock: 0, hash: `0x${'ab'.repeat(32)}`, commitment: null, callHex: '0x4800', evmTx: null,
      approval: false, state: 'source', timeoutSeconds: 3600,
    };
    await page.addInitScript(({ key, record }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify([record]));
    }, { key: movesKey(NET.id), record });
    await page.setViewportSize({ width: 320, height: 700 });
    await open(page, '/', COPY['nav.swap']); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
    await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
    const history = page.getByRole('region', { name: COPY['move.historyTitle'] });
    const copy = history.getByRole('button', { name: t('move.copyAddress', { address: recipient }) });
    const status = history.getByRole('status', { name: t('move.addressCopyStatus', { address: recipient }) });
    await expect(copy).toBeVisible(); await expect(status).toHaveText('');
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
    const search = page.getByRole('searchbox', { name: COPY['activity.search'] });
    await search.fill('no-match'); await expect(copy).toHaveCount(0);
    await page.getByRole('button', { name: COPY['activity.clearFilters'] }).click(); await expect(status).toHaveText(''); await search.focus();
    await page.evaluate((fail) => (window as unknown as { finishAddressCopy: (fail: boolean) => void }).finishAddressCopy(fail), direction === 'in');
    await expect(search).toBeFocused(); await expect(field).toHaveCount(0); await expect(status).toHaveText(''); await expect(copy).toBeEnabled();
    await page.reload(); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await expect(copy).toBeVisible(); await expect(status).toHaveText(''); await expect(history.getByText(recipient, { exact: true })).toBeVisible();
    expect((await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), movesKey(NET.id)))[0]).toMatchObject({ id: record.id, sender: record.sender, recipient });
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
  });
}
