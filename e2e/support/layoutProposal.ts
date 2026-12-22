import type { Page } from '@playwright/test';
import { COPY } from '../../src/copy/en.ts';
import { expect } from './fixtures.ts';

// The approved comparison now runs against the interactive form.
export async function checkMoveCard(page: Page) {
  await expect(page.locator('.trade-support')).toHaveCount(0);
  await expect(page.locator('.move-wallets button')).toHaveCount(2);
  const closed = page.locator('.move-details:not([open]) > summary');
  if (await closed.count()) await closed.click();
  await expect(page.getByText(COPY['move.separate'], { exact: true })).toBeVisible();
  await expect(page.locator('.move-card .token-panel')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
