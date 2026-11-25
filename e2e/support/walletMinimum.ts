import type { Page } from '@playwright/test';
import { COPY, t } from '../../src/copy/en.ts';
import { ED, FEE, PDEX_UNIT } from './fakeNode.ts';
import { expect, pdex } from './flowFixtures.ts';

/** Characterize the warning or refusal without requesting a signature. */
export async function showWalletMinimum(page: Page, poolShares: boolean): Promise<void> {
  const settings = page.getByRole('button', { name: COPY['swap.settings'], exact: true });
  await settings.focus();
  await page.keyboard.press('Enter');
  const toggle = page.getByRole('checkbox', { name: t('swap.keepMinToggle', { walletMin: pdex(ED) }) });
  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(toggle).toBeChecked();
  await page.keyboard.press('Escape');
  await page.getByRole('textbox', { name: `${COPY['swap.pay']} PDEX` }).fill('999.5');
  if (poolShares) {
    await expect(page.getByText(t('err.cannotEmpty.main', { walletMin: pdex(ED) }), { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: COPY['swap.review'], exact: true })).toBeDisabled();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  } else {
    const review = page.getByRole('button', { name: COPY['swap.review'], exact: true });
    await expect(review).toBeEnabled();
    await review.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: COPY['swap.reviewTitle'] });
    const amount = pdex(PDEX_UNIT / 2n - FEE);
    await expect(dialog.getByText(t('swap.leftAfterRemoved', { amount }), { exact: true })).toBeVisible();
    await expect(dialog.getByText(t('swap.review.removedWarn', { amount, walletMin: pdex(ED) }), { exact: true })).toBeVisible();
  }
}
