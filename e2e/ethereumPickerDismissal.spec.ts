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
    const wallets = ['Alpha', 'Beta', 'Bravo'].map((name) => ({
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
    if (action === 'Escape') {
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: {
        info: { uuid: 'Gamma', name: 'Gamma', rdns: 'app.gamma', icon: '' },
        provider: { request: async () => { (window as unknown as { pickerRequests: number }).pickerRequests++; throw new Error('Must not request'); } },
      } })));
      await expect(picker.getByRole('option', { name: 'Gamma' })).toBeVisible();
      await expect(picker.getByRole('option', { name: 'Beta' })).toBeFocused();
      await expect(picker.getByRole('option', { name: 'Beta' })).toHaveAttribute('tabindex', '0');
      await expect(picker.getByRole('option', { name: 'Alpha' })).toHaveAttribute('tabindex', '-1');
    }
    await page.keyboard.press('Home');
    await page.keyboard.type('br'); await expect(picker.getByRole('option', { name: 'Bravo' })).toBeFocused();
    await expect(picker.getByRole('option', { name: 'Bravo' })).toHaveAttribute('aria-selected', 'false');
    await page.keyboard.press('Home');
    await page.keyboard.press('a'); await expect(picker.getByRole('option', { name: 'Alpha' })).toBeFocused();
    await page.keyboard.press('b'); await expect(picker.getByRole('option', { name: 'Beta' })).toBeFocused();
    await page.keyboard.press('Control+Home'); await expect(picker.getByRole('option', { name: 'Beta' })).toBeFocused();
    await page.keyboard.press('Control+End'); await expect(picker.getByRole('option', { name: 'Beta' })).toBeFocused();
    await picker.getByRole('option', { name: 'Beta' }).dispatchEvent('keydown', { key: 'Escape', isComposing: true });
    await expect(picker).toBeVisible(); await expect(picker.getByRole('option', { name: 'Beta' })).toBeFocused();
    if (action === 'Escape') await page.keyboard.press('Escape');
    else { await page.keyboard.press('Tab'); await expect(picker.getByRole('button', { name: COPY['wallet.close'] })).toBeFocused(); await page.keyboard.press('Enter'); }
    await expect(picker).toHaveCount(0); await expect(trigger).toBeFocused(); await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  }
  await page.keyboard.press('Enter'); await expect(picker.getByRole('option', { name: 'Alpha' })).toBeFocused();
  for (const departure of ['forward', 'backward', 'pointer']) {
    if (departure === 'forward') {
      await picker.getByRole('button', { name: COPY['wallet.close'] }).focus(); await page.keyboard.press('Tab');
    } else if (departure === 'backward') {
      await page.keyboard.press('Shift+Tab'); await expect(trigger).toBeFocused(); await expect(picker).toBeVisible();
      await page.keyboard.press('Shift+Tab');
    } else await page.getByPlaceholder('0.00', { exact: true }).click();
    await expect(picker).toHaveCount(0); await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
    await expect(trigger).not.toBeFocused();
    await trigger.click(); await expect(picker.getByRole('option', { name: 'Alpha' })).toBeFocused();
  }
  expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { pickerRequests: number }).pickerRequests)).toBe(0);
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
  expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
});

test('leaving Across networks cancels deferred wallet discovery and a later click can connect', async ({ page, wallet, node, watch }) => {
  await page.addInitScript(() => {
    const state = window as unknown as { ethereum: unknown; discoveryRequests: number; accountRequests: number };
    state.discoveryRequests = 0; state.accountRequests = 0;
    window.addEventListener('eip6963:requestProvider', () => { state.discoveryRequests++; });
    state.ethereum = { request: async () => { state.accountRequests++; throw { code: 4001, message: 'Test wallet declined' }; } };
  });
  await page.goto('/'); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  const across = page.getByRole('button', { name: COPY['move.across'], exact: true });
  const local = page.getByRole('button', { name: COPY['move.local'], exact: true });
  const connect = page.getByRole('button', { name: COPY['move.connectEthereum'], exact: true });
  await across.click(); await expect(connect).toBeVisible();
  const before = await page.evaluate(() => (window as unknown as { discoveryRequests: number }).discoveryRequests);
  // Dispatch in one task to exercise the interval before the discovery timer runs.
  await page.evaluate(({ connect, local }) => {
    (connect as HTMLButtonElement).click(); (connect as HTMLButtonElement).click(); (connect as HTMLButtonElement).click();
    (local as HTMLButtonElement).click();
  }, { connect: await connect.elementHandle(), local: await local.elementHandle() });
  await expect(connect).toHaveCount(0);
  await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  expect(await page.evaluate(() => (window as unknown as { discoveryRequests: number }).discoveryRequests)).toBe(before + 1);
  expect(await page.evaluate(() => (window as unknown as { accountRequests: number }).accountRequests)).toBe(0);
  await across.click(); await connect.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { accountRequests: number }).accountRequests)).toBe(1);
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
  expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
});
