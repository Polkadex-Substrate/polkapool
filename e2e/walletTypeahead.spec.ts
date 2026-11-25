import { expect, test } from './support/fixtures.ts';
import { shortAddress } from '../src/features/swap/format.ts';
import { TYPEAHEAD_ACCOUNTS } from './support/walletTypeaheadAccounts.ts';
import { showWalletTypeahead } from './support/walletTypeahead.ts';

for (const width of [320, 1280]) {
  test(`typing a space in an account name keeps the picker open at ${width}px`, async ({ page, watch }) => {
    await page.setViewportSize({ width, height: 800 });
    await showWalletTypeahead(page);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('listbox', { name: 'Talisman', exact: true })).toHaveCount(0);
    const selected = page.getByRole('banner').getByRole('button', { name: shortAddress(TYPEAHEAD_ACCOUNTS[1]!.address), exact: true });
    await expect(selected).toHaveAttribute('aria-expanded', 'false');
    await expect(selected).toBeFocused();
    expect(watch.pageErrors).toEqual([]);
    expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]);
  });
}
