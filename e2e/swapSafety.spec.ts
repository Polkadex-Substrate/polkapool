// #225. The same warnings on both sides of the copy change. Never submit.
import type { Locator, TestInfo } from '@playwright/test';
import { COPY } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { PDEX_UNIT } from './support/fakeNode.ts';
import { open } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';
import { showWalletMinimum } from './support/walletMinimum.ts';

test.use({ blockTimeMs: 0, poolShares: false });

async function capture(target: Locator, info: TestInfo, name: string) {
  await expect(target).toBeVisible();
  await target.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await expect(target).toBeInViewport({ ratio: 0.98 });
  const sheet = target.page().locator('.sheet, .settings-panel');
  expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await info.attach(name, { body: await target.page().screenshot({ animations: 'disabled' }), contentType: 'image/png' });
}

for (const [width, scale] of [[1280, 1], [1280, 2], [320, 1], [320, 2]] as const) {
  test.describe(`Swap warnings at ${width}px and ${scale}x text`, () => {
    test.beforeEach(async ({ page, wallet }) => {
      await page.setViewportSize({ width, height: 850 });
      if (scale > 1) await enlarge(page, scale, false, true);
      await open(page, '/', COPY['nav.swap']);
      await connectWallet(page, wallet);
      await page.evaluate(() => document.fonts.ready);
    });

    test('selling below the wallet minimum', async ({ page, wallet, node }, info) => {
      await showWalletMinimum(page, false);
      const sheet = page.getByRole('dialog');
      await capture(sheet.locator('.note-warn').filter({ hasText: 'PDEX' }), info, 'loss');
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: COPY['swap.settings'], exact: true }).click();
      const settings = page.getByRole('group', { name: COPY['swap.settingsTitle'] });
      const title = settings.getByText(COPY['swap.advanced'], { exact: true });
      const toggle = settings.getByRole('checkbox');
      await expect(toggle).toBeChecked();
      await capture(title, info, `heading-on-${width}-${scale}x.png`);
      await expectUncovered(title);
      await capture(settings.getByRole('alert'), info, 'minimum-on');
      await toggle.uncheck();
      await expect(toggle).not.toBeChecked();
      await expect(settings.getByRole('alert')).toHaveCount(0);
      await capture(title, info, `heading-off-${width}-${scale}x.png`);
      await expectUncovered(title);
      await capture(settings.locator('.advanced .muted'), info, 'minimum-off');
      expect(wallet.signed).toHaveLength(0);
      expect(node.included).toHaveLength(0);
    });

    test.describe('high price impact', () => {
      test.use({ funds: { free: 500_000n * PDEX_UNIT } });
      test('acknowledgement and exact retype are both required', async ({ page, wallet, node }, info) => {
        const amount = '450000';
        await page.getByRole('textbox', { name: `${COPY['swap.pay']} PDEX` }).fill(amount);
        await page.getByRole('button', { name: COPY['swap.cta.impactHigh'], exact: true }).click();
        const sheet = page.getByRole('dialog');
        const confirm = sheet.getByRole('button', { name: COPY['swap.impactConfirm'], exact: true });
        const field = sheet.getByRole('textbox');
        await expect(field).toHaveAccessibleName(/450000/);
        await expect(sheet.locator('.impact .review-number')).toHaveText(amount);
        const checkLabel = async (state: string) => {
          await confirm.evaluate(el => el.scrollIntoView({ block: 'center' }));
          await expectUncovered(confirm);
          await info.attach(`impact-${state}-${width}-${scale}x.png`, {
            body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png',
          });
          expect(await confirm.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
        };
        await checkLabel('disabled');
        await capture(sheet.locator('.impact'), info, 'impact');
        await expect(confirm).toBeDisabled();
        await field.fill(amount);
        await expect(confirm).toBeDisabled();
        await field.fill('450001');
        await sheet.getByRole('checkbox').check();
        await expect(confirm).toBeDisabled();
        await field.fill(amount);
        await expect(confirm).toBeEnabled();
        await checkLabel('enabled');
        await capture(confirm, info, 'confirm');
        await page.keyboard.press('Escape');
        expect(wallet.signed).toHaveLength(0);
        expect(node.included).toHaveLength(0);
      });
    });
  });
}
