import { expect, type Locator } from '@playwright/test';

// Playwright visibility alone allows off-screen content and sticky overlays.
export async function expectUncovered(target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  expect(await target.evaluate((el) => {
    const { left, width, top, bottom } = el.getBoundingClientRect();
    return [top + 2, bottom - 2].every(y => el.contains(document.elementFromPoint(left + width / 2, y)));
  }), 'The top and bottom of the capture target must be readable').toBe(true);
}
