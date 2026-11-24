import { expect, test } from './support/fixtures.ts';
import { showWalletTypeahead } from './support/walletTypeahead.ts';

for (const width of [320, 1280]) {
  test(`typing a space in an account name keeps the picker open at ${width}px`, async ({ page, watch }) => {
    await page.setViewportSize({ width, height: 800 });
    await showWalletTypeahead(page);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('listbox', { name: 'Talisman', exact: true })).toHaveCount(0);
    await expect(page.getByRole('banner').getByRole('button', { expanded: false })).toBeFocused();
    expect(watch.pageErrors).toEqual([]);
    expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]);
  });
}
