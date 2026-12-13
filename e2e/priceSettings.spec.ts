// #225. Compare both price protection panels without connecting a wallet.
import type { Locator } from '@playwright/test';
import { COPY, t } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, open } from './support/fixtures.ts';
import { expect, test } from './support/flowFixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';

for (const mode of ['swap', 'pool'] as const) {
  for (const [width, scale] of [[1280, 1], [320, 1], [320, 2]] as const) {
    test(`${mode} protection at ${width}px and ${scale}x text`, async ({ page, watch, wallet, node }, info) => {
      await page.setViewportSize({ width, height: 850 });
      if (scale > 1) await enlarge(page, scale, false, true);
      await open(page, mode === 'pool' ? '/pool' : '/', COPY[mode === 'pool' ? 'nav.pool' : 'nav.swap']);
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(page.getByText(COPY['shell.configBlocked'])).toHaveCount(0);
      const gear = page.getByRole('button', { name: COPY['swap.settings'], exact: true });
      const panel = page.getByRole('group', { name: COPY['swap.settingsTitle'], exact: true });
      const capture = async (name: string, target: Locator) => {
        await target.evaluate(el => el.scrollIntoView({ block: 'center' }));
        await expectUncovered(target);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        if (name !== 'trigger') expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        await info.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
      };
      await gear.focus();
      await capture('trigger', gear);
      await gear.press('Enter');
      const preset = panel.getByRole('radio', { name: '0.5%', exact: true });
      await expect(preset).toBeChecked();
      await expect(preset).toBeFocused();
      const help = mode === 'pool' ? t('pool.settingsHelp', { protectionMax: '5%' }) : t('swap.protection.help', { max: '5%' });
      await capture('help', panel.getByText(help, { exact: true }));
      const group = panel.getByRole('radiogroup');
      await expect(group.locator('label')).toHaveText(['0.1%', '0.5%', '1%', COPY['swap.protection.custom']]);
      await capture('options', group);
      await panel.getByRole('radio', { name: COPY['swap.protection.custom'], exact: true }).check();
      const field = panel.getByRole('textbox', { name: COPY['swap.protection.customLabel'], exact: true });
      const warning = panel.getByText(t('protection.invalid', { protectionMax: '5%' }), { exact: true });
      for (const value of ['5.01', '0.001']) {
        await field.fill(value);
        await expect(warning).toBeVisible();
        await capture('invalid-' + value.replace('.', '-'), warning);
      }
      for (const value of ['0', '0.01', '5']) {
        await field.fill(value);
        await expect(field).toHaveValue(value);
        await expect(warning).toHaveCount(0);
      }
      await capture('maximum', field);
      await field.press('Escape');
      await expect(panel).toHaveCount(0);
      await expect(gear).toBeFocused();
      expect(wallet.signed).toHaveLength(0);
      expect(node.included).toHaveLength(0);
      expect(watch.pageErrors).toEqual([]);
      expect(watch.consoleErrors).toEqual([]);
      expect(watch.strayRequests).toEqual([]);
    });
  }
}
