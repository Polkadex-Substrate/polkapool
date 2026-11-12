import AxeBuilder from '@axe-core/playwright';
import { fileURLToPath } from 'node:url';
import { COPY } from '../src/copy/en.ts';
import { connection, cspViolations } from './support/fixtures.ts';
import { expect, test } from './support/flowFixtures.ts';
import { loadFixture } from './support/fakeChain.ts';
import { recoveryFixture } from './support/recoveryFixture.ts';

// Synthetic declarations only allow the chooser screen to open; no bridge execution.
test.use({ chainFixture: recoveryFixture(loadFixture(fileURLToPath(new URL('../', import.meta.url)))) });

test('Ethereum chooser dismisses and reopens by keyboard without requesting a wallet', async ({ page, wallet, node, watch }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.addInitScript(() => {
    const state = window as unknown as { pickerRequests: number }; state.pickerRequests = 0;
    const wallets = ['Alpha', 'Beta'].map((name) => ({
      info: { uuid: name, name, rdns: `app.${name.toLowerCase()}`, icon: '' },
      provider: { request: async () => { state.pickerRequests++; throw new Error('Wallet must not be requested'); } },
    }));
    window.addEventListener('eip6963:requestProvider', () => {
      for (const detail of wallets) window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }));
    });
  });
  await page.goto('/'); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await page.getByRole('button', { name: COPY['move.across'], exact: true }).click();
  const trigger = page.getByRole('button', { name: COPY['move.connectEthereum'], exact: true });
  const picker = page.getByRole('group', { name: COPY['move.chooseEthereum'] });
  await expect(trigger).toHaveAttribute('aria-expanded', 'false'); await trigger.focus();
  for (const action of ['Escape', 'Close']) {
    await page.keyboard.press('Enter'); await expect(picker).toBeVisible(); await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(await trigger.getAttribute('aria-controls')).toBe(await picker.getAttribute('id'));
    await expect(picker.getByRole('option', { name: 'Alpha' })).toBeFocused();
    await page.keyboard.press('ArrowDown'); await expect(picker.getByRole('option', { name: 'Beta' })).toBeFocused();
    if (action === 'Escape') await page.keyboard.press('Escape');
    else { await page.keyboard.press('Tab'); await expect(picker.getByRole('button', { name: COPY['wallet.close'] })).toBeFocused(); await page.keyboard.press('Enter'); }
    await expect(picker).toHaveCount(0); await expect(trigger).toBeFocused(); await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  }
  await page.keyboard.press('Enter'); await expect(picker.getByRole('option', { name: 'Alpha' })).toBeFocused();
  expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { pickerRequests: number }).pickerRequests)).toBe(0);
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
  expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
});
