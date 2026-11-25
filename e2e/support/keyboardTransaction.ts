import type { Locator, Page } from '@playwright/test';
import { COPY, t } from '../../src/copy/en.ts';
import { expect } from './fixtures.ts';

export const KEYBOARD_TRANSACTIONS = [
  { kind: 'swap', route: '/', pageTitle: COPY['nav.swap'], title: COPY['tx.title'], call: 'assetConversion.swapExactTokensForTokens' },
  { kind: 'deposit', route: '/pool', pageTitle: COPY['nav.pool'], title: COPY['pool.tx.titleAdd'], call: 'assetConversion.addLiquidity' },
  { kind: 'withdrawal', route: '/pool', pageTitle: COPY['nav.pool'], title: COPY['pool.tx.titleRemove'], call: 'assetConversion.removeLiquidity' },
] as const;

async function activate(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeEnabled();
  await target.focus();
  await page.keyboard.press('Enter');
}

/** Existing transaction behavior, through a funded fake wallet only. */
export async function confirmByKeyboard(page: Page, kind: typeof KEYBOARD_TRANSACTIONS[number]['kind']): Promise<void> {
  if (kind === 'swap') {
    await page.getByRole('textbox', { name: `${COPY['swap.pay']} PDEX` }).fill('10');
    await activate(page, page.getByRole('button', { name: COPY['swap.review'], exact: true }));
    await activate(page, page.getByRole('dialog', { name: COPY['swap.reviewTitle'] }).getByRole('button', { name: COPY['swap.confirm'], exact: true }));
  } else if (kind === 'deposit') {
    await page.getByRole('textbox', { name: `${COPY['pool.add.label']} PDEX` }).fill('20');
    await activate(page, page.getByRole('button', { name: COPY['pool.cta.reviewAdd'], exact: true }));
    await activate(page, page.getByRole('dialog', { name: COPY['pool.review.addTitle'] }).getByRole('button', { name: COPY['pool.confirmAdd'], exact: true }));
  } else {
    await page.getByRole('radio', { name: COPY['pool.tab.remove'] }).focus();
    await page.keyboard.press('Space');
    await page.getByRole('radio', { name: t('pool.remove.percentOf', { x: '50' }) }).focus();
    await page.keyboard.press('Space');
    await activate(page, page.getByRole('button', { name: COPY['pool.cta.reviewRemove'], exact: true }));
    await activate(page, page.getByRole('dialog', { name: COPY['pool.review.removeTitle'] }).getByRole('button', { name: COPY['pool.confirmRemove'], exact: true }));
  }
}
