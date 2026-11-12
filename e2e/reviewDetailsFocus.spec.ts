import AxeBuilder from '@axe-core/playwright';
import { COPY } from '../src/copy/en.ts';
import { connection, cspViolations } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';

test('swap review retains keyboard wrapping while Details opens and closes', async ({ page, wallet, watch }) => {
  await page.setViewportSize({ width: 320, height: 700 }); await page.goto('/');
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible(); await connectWallet(page, wallet);
  await page.getByRole('textbox', { name: `${COPY['swap.pay']} PDEX` }).fill('10');
  await page.getByRole('button', { name: COPY['swap.review'], exact: true }).click();
  const dialog = page.getByRole('dialog', { name: COPY['swap.reviewTitle'] });
  const heading = dialog.getByRole('heading');
  const confirm = dialog.getByRole('button', { name: COPY['swap.confirm'], exact: true });
  const close = dialog.getByRole('button', { name: COPY['wallet.close'], exact: true });
  const summary = dialog.locator('summary');
  await expect(heading).toBeFocused(); await expect(confirm).toBeEnabled();
  for (const key of ['Escape', 'Tab']) {
    await heading.dispatchEvent('keydown', { key, isComposing: true });
    await expect(dialog).toBeVisible(); await expect(heading).toBeFocused();
  }
  // Exercise unavailable boundaries in the real review focus trap. These fixtures
  // never activate a control or submit a transaction.
  for (const state of ['hidden', 'inert', 'negative tabindex', 'disabled tabindex', 'disabled fieldset']) {
    await dialog.evaluate((box, kind) => {
      for (const position of ['start', 'end']) {
        const wrapper = document.createElement('fieldset'); wrapper.dataset.focusFixture = '';
        const button = document.createElement('button'); button.textContent = 'Unavailable'; wrapper.append(button);
        if (kind === 'hidden' || kind === 'inert') wrapper.setAttribute(kind, '');
        if (kind === 'negative tabindex') button.tabIndex = -2;
        if (kind === 'disabled tabindex') { button.disabled = true; button.tabIndex = 0; }
        if (kind === 'disabled fieldset') wrapper.disabled = true;
        if (position === 'start') box.prepend(wrapper); else box.append(wrapper);
      }
    }, state);
    await heading.focus(); await page.keyboard.press('Tab'); await expect(close).toBeFocused();
    await heading.focus(); await page.keyboard.press('Shift+Tab'); await expect(confirm).toBeFocused();
    await dialog.locator('[data-focus-fixture]').evaluateAll((elements) => elements.forEach((element) => element.remove()));
  }
  await heading.focus();
  await page.keyboard.press('Shift+Tab'); await expect(confirm).toBeFocused();
  await page.keyboard.press('Tab'); await expect(close).toBeFocused();
  await summary.focus(); await page.keyboard.press('Enter'); await expect(dialog.locator('details')).toHaveAttribute('open', '');
  await heading.focus(); await page.keyboard.press('Shift+Tab'); await expect(confirm).toBeFocused();
  await summary.focus(); await page.keyboard.press('Enter'); await expect(dialog.locator('details')).not.toHaveAttribute('open', '');
  await heading.focus(); await page.keyboard.press('Tab'); await expect(close).toBeFocused();
  expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
  const reviewButton = page.getByRole('button', { name: COPY['swap.review'], exact: true });
  await expect(reviewButton).toBeFocused();
  for (const action of [COPY['swap.cancel'], COPY['wallet.close']]) {
    await page.keyboard.press('Enter'); await expect(heading).toBeFocused();
    await dialog.getByRole('button', { name: action, exact: true }).click();
    await expect(dialog).toHaveCount(0); await expect(reviewButton).toBeFocused();
    await expect(page.getByRole('textbox', { name: `${COPY['swap.pay']} PDEX` })).toHaveValue('10');
  }
  expect(wallet.signed).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
  expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
});
