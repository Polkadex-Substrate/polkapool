// The arrow between the two panels of the Other Networks card switches the direction (#540).
import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures.ts';

export const directionButton = (root: Page | Locator) => root.getByRole('button', { name: /^Send the other way: / });
export const movePanels = (root: Page | Locator) => root.locator('.move-panels');

export async function pickDirection(root: Page | Locator, next: 'in' | 'out'): Promise<void> {
  const button = directionButton(root), panels = movePanels(root);
  await expect(button).toBeVisible();
  if (await panels.getAttribute('data-direction') !== next) await button.click();
  await expect(panels).toHaveAttribute('data-direction', next);
}
