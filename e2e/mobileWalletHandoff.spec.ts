import AxeBuilder from '@axe-core/playwright';
import { COPY } from '../src/copy/en.ts';
import { connection, cspViolations, expect, test } from './support/fixtures.ts';

test.use({ viewport: { width: 320, height: 700 }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148' });

for (const ethereumOnly of [false, true]) {
  test(`${ethereumOnly ? 'Ethereum-only' : 'plain'} mobile browser can copy its exact page link into a wallet browser`, async ({ page, context, watch }) => {
    await page.addInitScript((ethereumOnly) => {
      const state = window as unknown as { ethereum?: unknown; handoffRequests: number };
      state.handoffRequests = 0;
      if (ethereumOnly) {
        state.ethereum = { request: async () => { state.handoffRequests++; return null; } };
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
          writeText: () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')),
        } });
      }
    }, ethereumOnly);
    await page.goto('/?handoff=1#/pool');
    await expect(page.getByRole('heading', { level: 1, name: COPY['nav.pool'] })).toBeVisible();
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    if (!ethereumOnly) await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
    const trigger = page.getByRole('banner').getByRole('button', { name: COPY['wallet.connectWallet'] }); await trigger.click();
    const menu = page.getByRole('group', { name: COPY['wallet.chooseWallet'] });
    const copy = menu.getByRole('button', { name: COPY['wallet.copyLink'] });
    const status = menu.getByRole('status', { name: COPY['wallet.linkCopyStatus'] });
    const field = menu.getByRole('textbox', { name: COPY['wallet.pageLink'] });
    await expect(menu.getByText(COPY[ethereumOnly ? 'wallet.mobile.evmOnly' : 'wallet.mobile.openInApp'])).toBeVisible();
    await expect(menu.getByRole('button', { name: COPY['wallet.close'] })).toBeFocused();
    await menu.getByRole('button', { name: COPY['wallet.close'] }).dispatchEvent('keydown', { key: 'Escape', isComposing: true });
    await expect(menu).toBeVisible();
    await page.keyboard.press('Tab'); await expect(copy).toBeFocused(); await page.keyboard.press('Enter');
    if (ethereumOnly) {
      await expect(status).toHaveText(COPY['wallet.linkCopyFailed']); await expect(field).toHaveValue(page.url());
      await expect(field).toBeFocused(); await expect(field).toHaveAttribute('readonly', '');
      await expect(field).toHaveAccessibleDescription(COPY['wallet.linkCopyFailed']);
      expect(await field.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(page.url());
      const width = await field.evaluate((el) => [el.scrollWidth, el.clientWidth]); expect(width[0]!).toBeLessThanOrEqual(width[1]!);
    } else {
      await expect(status).toHaveText(COPY['wallet.copied']); await expect(copy).toBeFocused();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);

    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: () => new Promise<void>((resolve, reject) => {
        (window as unknown as { finishHandoff: (fail: boolean) => void }).finishHandoff = (fail) => fail ? reject(new Error('denied')) : resolve();
      }),
    } }));
    await copy.click(); await expect(status).toHaveText(COPY['wallet.copyingLink']); await expect(copy).toBeDisabled(); await expect(copy).toBeFocused();
    await page.keyboard.press('Escape'); await expect(menu).toHaveCount(0); await expect(trigger).toBeFocused();
    await trigger.click(); const close = menu.getByRole('button', { name: COPY['wallet.close'] }); await expect(close).toBeFocused();
    await page.evaluate((fail) => (window as unknown as { finishHandoff: (fail: boolean) => void }).finishHandoff(fail), ethereumOnly);
    await expect(status).toHaveText(''); await expect(field).toHaveCount(0); await expect(close).toBeFocused();

    await page.evaluate(() => { window.location.hash = '/help'; });
    await expect(page.getByRole('heading', { level: 1, name: COPY['nav.help'] })).toBeVisible(); await expect(page.getByRole('heading', { level: 1, name: COPY['nav.help'] })).toBeFocused();
    // UI-12: the route change moves focus to the page heading, outside the menu, so the menu closes; reopening shows a clean status.
    await expect(menu).toHaveCount(0);
    await trigger.click(); await expect(status).toHaveText('');
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string) => { (window as unknown as { copiedHandoff: string }).copiedHandoff = text; },
    } }));
    await copy.click(); await expect(status).toHaveText(COPY['wallet.copied']);
    expect(await page.evaluate(() => (window as unknown as { copiedHandoff: string }).copiedHandoff)).toBe(page.url());
    expect(page.url()).toContain('?handoff=1#/help');
    expect(await page.evaluate(() => (window as unknown as { handoffRequests: number }).handoffRequests)).toBe(0);
    await page.reload(); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await trigger.click(); await expect(status).toHaveText(''); await expect(copy).toBeEnabled();
    expect(await page.evaluate(() => (window as unknown as { handoffRequests: number }).handoffRequests)).toBe(0);
    expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
  });
}
