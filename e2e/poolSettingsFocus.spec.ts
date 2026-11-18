import AxeBuilder from '@axe-core/playwright';
import { COPY, t } from '../src/copy/en.ts';
import { connection, cspViolations, expect, test } from './support/fixtures.ts';

for (const [mode, value] of [['add', '1.2'], ['remove', '9']] as const) {
  test(`Pool ${mode} settings retain protection and input after keyboard dismissal`, async ({ page, watch }) => {
    await page.setViewportSize({ width: 320, height: 700 }); await page.goto('/#/pool');
    await expect(page.getByRole('heading', { level: 1, name: COPY['nav.pool'] })).toBeVisible();
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    const deposit = page.getByRole('textbox', { name: /You add PDEX/ });
    const percent = page.getByRole('radio', { name: t('pool.remove.percentOf', { x: '25' }) });
    if (mode === 'add') await deposit.fill('10');
    else { await page.getByRole('radio', { name: COPY['pool.tab.remove'], exact: true }).check(); await percent.check(); }
    const gear = page.getByRole('button', { name: COPY['swap.settings'], exact: true });
    const panel = page.getByRole('group', { name: COPY['swap.settingsTitle'] });
    const field = panel.getByRole('textbox', { name: COPY['swap.protection.customLabel'] });
    const custom = panel.getByRole('radio', { name: COPY['swap.protection.custom'], exact: true });
    await gear.focus(); await page.keyboard.press('Enter'); await custom.check(); await field.fill(value);
    await field.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
    await expect(panel).toBeVisible(); await expect(field).toBeFocused(); await expect(field).toHaveValue(value);
    await page.keyboard.press('Tab'); await expect(panel).toHaveCount(0); await expect(gear).toHaveAttribute('aria-expanded', 'false');
    expect(await page.evaluate(() => document.activeElement !== document.body && !document.activeElement?.closest('.settings-anchor'))).toBe(true);
    await gear.click(); await expect(custom).toBeChecked(); await expect(custom).toBeFocused(); await expect(field).toHaveValue(value);
    if (value === '9') await expect(panel.getByText(t('protection.invalid', { protectionMax: '5%' }))).toBeVisible();
    else await expect(panel.getByText(t('protection.invalid', { protectionMax: '5%' }))).toHaveCount(0);
    expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await panel.getByRole('button', { name: COPY['wallet.close'] }).focus(); await page.keyboard.press('Shift+Tab');
    await expect(gear).toBeFocused(); await expect(panel).toBeVisible();
    await page.keyboard.press('Shift+Tab'); await expect(panel).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
    await gear.click(); await gear.click(); await expect(panel).toHaveCount(0);
    await gear.click(); await page.keyboard.press('Escape'); await expect(gear).toBeFocused();
    if (mode === 'add') await expect(deposit).toHaveValue('10'); else await expect(percent).toBeChecked();
    expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
  });
}
