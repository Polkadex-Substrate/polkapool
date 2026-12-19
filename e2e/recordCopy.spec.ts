import { COPY, t } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, cspViolations, open } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';
import { confirmByKeyboard } from './support/keyboardTransaction.ts';
import { captureReference } from './support/referenceCapture.ts';

for (const [width, scale] of [[320, 1], [320, 2], [1280, 1], [1280, 2]] as const) {
  test(`Swap tracker offers the exact record after copy refusal at ${width}px with ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    await page.setViewportSize({ width, height: 800 });
    if (scale === 2) await enlarge(page, 2, false, true);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: (text: string) => new Promise<void>((_, reject) => {
          Object.assign(window, { denyCopy: () => { reject(new DOMException('Denied', 'NotAllowedError')); return text; } });
        }),
      } });
    });
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await confirmByKeyboard(page, 'swap');
    await expect(page.getByText(COPY['tx.done'], { exact: true })).toBeVisible();
    const hash = node.included[0]!.txHash;
    const reference = COPY['details.txHash'];
    await expect(page.getByText(reference, { exact: true })).toBeVisible();
    await expect(page.getByText(hash, { exact: true })).toBeVisible();
    const copy = page.getByRole('button', { name: t('reference.copy', { reference }), exact: true });
    const status = page.getByRole('status', { name: t('reference.status', { reference }), exact: true });
    await expect(copy).toHaveText(COPY['tx.copyRecord']);
    await expect(page.getByRole('heading', { name: COPY['tx.title'], exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(copy).toBeFocused();
    await captureReference(copy, info, `record-ready-${width}-${scale}x`);
    await page.keyboard.press('Enter');
    await expect(status).toHaveText(COPY['reference.copying']);
    await captureReference(status, info, `record-pending-${width}-${scale}x`);
    expect(await page.evaluate(() => (window as Window & { denyCopy?(): string }).denyCopy?.())).toBe(hash);
    await expect(status).toHaveText(COPY['reference.failed']);
    const field = page.getByRole('textbox', { name: reference, exact: true });
    await expect(field).toHaveValue(hash);
    await expect(field).toHaveAttribute('readonly', '');
    await expect(field).toBeFocused();
    await expect(field).toHaveAccessibleDescription(COPY['reference.failed']);
    expect(await field.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(hash);
    await captureReference(status, info, `record-denied-${width}-${scale}x`);
    expect(wallet.signed).toHaveLength(1); expect(node.included).toHaveLength(1);
    expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
  });
}
