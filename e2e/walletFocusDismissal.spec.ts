import AxeBuilder from '@axe-core/playwright';
import { COPY } from '../src/copy/en.ts';
import { connection, cspViolations, expect, test } from './support/fixtures.ts';

test.use({ viewport: { width: 320, height: 700 }, userAgent: 'Mozilla/5.0 (iPhone) Mobile' });

for (const fail of [false, true]) {
  test(`keyboard dismissal preserves outside focus after clipboard ${fail ? 'failure' : 'success'}`, async ({ page, watch }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: () => new Promise<void>((resolve, reject) => {
          (window as unknown as { finishCopy: (fail: boolean) => void }).finishCopy = (fail) => fail ? reject(new Error('denied')) : resolve();
        }),
      } });
    });
    await page.goto('/#/help');
    await expect(page.getByRole('heading', { level: 1, name: COPY['nav.help'] })).toBeVisible();
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    const trigger = page.getByRole('banner').getByRole('button', { name: COPY['wallet.connectWallet'] });
    const menu = page.getByRole('group', { name: COPY['wallet.none'] });
    const close = menu.getByRole('button', { name: COPY['wallet.close'] });
    const copy = menu.getByRole('button', { name: COPY['wallet.copyLink'] });
    const status = menu.getByRole('status', { name: COPY['wallet.linkCopyStatus'] });
    await trigger.click(); await expect(close).toBeFocused();
    // When the header wraps, the panel must still start below its own trigger.
    const triggerBox = (await trigger.boundingBox())!, panelBox = (await menu.boundingBox())!;
    expect(panelBox.y).toBeGreaterThanOrEqual(triggerBox.y + triggerBox.height);
    expect(panelBox.x).toBeGreaterThanOrEqual(0);
    expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(320);
    await page.keyboard.press('Tab'); await expect(copy).toBeFocused();
    await page.keyboard.press('Enter'); await expect(status).toHaveText(COPY['wallet.copyingLink']);
    await page.keyboard.press('Tab'); await expect(menu.getByRole('button', { name: 'Refresh page' })).toBeFocused();
    await page.keyboard.press('Tab'); await expect(menu).toHaveCount(0); await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(await page.evaluate(() => {
      const active = document.activeElement;
      return active !== document.body && active !== null && !active.closest('.wallet-menu');
    })).toBe(true);
    const destination = await page.locator(':focus').elementHandle();
    await page.evaluate((fail) => (window as unknown as { finishCopy: (fail: boolean) => void }).finishCopy(fail), fail);
    expect(await destination!.evaluate((el) => el === document.activeElement)).toBe(true);
    await expect(menu).toHaveCount(0);
    await trigger.click(); await expect(close).toBeFocused(); await expect(status).toHaveText('');
    await expect(menu.getByRole('textbox', { name: COPY['wallet.pageLink'] })).toHaveCount(0);
    expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
    await page.keyboard.press('Shift+Tab'); await expect(trigger).toBeFocused(); await expect(menu).toBeVisible();
    await page.keyboard.press('Shift+Tab'); await expect(menu).toHaveCount(0);
    await expect(connection(page, COPY['network.connection.connected'])).toBeFocused();
    await trigger.click(); await expect(close).toBeFocused(); await trigger.click(); await expect(menu).toHaveCount(0);
    await trigger.click(); await expect(close).toBeFocused(); await page.keyboard.press('Escape'); await expect(trigger).toBeFocused();
    expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
  });
}
