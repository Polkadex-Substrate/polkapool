// #225. Exercise both Move wallet buttons with local providers only.
import type { Locator } from '@playwright/test';
import { COPY, t } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, open } from './support/fixtures.ts';
import { expect, NET, test } from './support/flowFixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';

for (const [width, scale] of [[1280, 1], [1280, 2], [390, 1], [390, 2], [320, 1], [320, 2], [521, 2]] as const) {
  test(`Move wallet connections at ${width}px with ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    await page.addInitScript(chain => {
      const state = window as unknown as { requests: string[] };
      state.requests = [];
      const firstAccess = new Promise<void>(resolve => {
        window.addEventListener('test:grant-access', () => resolve(), { once: true });
      });
      const provider = {
        request: async ({ method }: { method: string }) => {
          state.requests.push(method);
          if (method === 'eth_chainId') return chain;
          if (method === 'eth_requestAccounts') await firstAccess;
          if (method === 'eth_requestAccounts' || method === 'eth_accounts') return ['0x' + '12'.repeat(20)];
          throw new Error('Unexpected provider call');
        },
        on(event: string, listener: (accounts: string[]) => void) {
          if (event === 'accountsChanged') window.addEventListener('test:lost-wallet', () => listener([]), { once: true });
        },
      };
      const info = { uuid: 'test', name: 'Test', rdns: 'app.test', icon: '' };
      window.addEventListener('eip6963:requestProvider', () =>
        window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info, provider } })));
    }, '0x' + NET.bridge!.chainId.toString(16));
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await page.getByRole('button', { name: COPY['move.across'], exact: true }).press('Enter');
    const buttons = page.locator('.move-card .move-wallets');
    const button = (name: string) => buttons.getByRole('button', { name, exact: true });
    const reconnect = (state: string) => buttons.locator('.move-wallet-choice').filter({ hasText: state })
      .getByRole('button', { name: COPY['wallet.connectWallet'], exact: true });
    const eth = button(COPY['move.connectEthereum']);
    const local = button(COPY['move.connectPolkadex']);
    const stop = button(COPY['move.disconnectEthereum']);
    async function capture(name: string, target: Locator) {
      await target.evaluate(el => {
        const top = Math.max(0, document.querySelector('header')!.getBoundingClientRect().bottom);
        const box = el.getBoundingClientRect();
        window.scrollBy({ top: box.top - top - (innerHeight - top - box.height) / 2, behavior: 'instant' });
      });
      const overflow = await buttons.evaluate(el => {
        const card = el.getBoundingClientRect();
        return [...el.querySelectorAll('.move-wallets button')].filter(b => {
          const box = b.getBoundingClientRect();
          return box.left < card.left - 1 || box.right > card.right + 1 ||
            b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1;
        }).map(b => b.textContent);
      });
      expect.soft(overflow, name + ' wallet labels must fit inside the row').toEqual([]);
      await expectUncovered(target);
      await info.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
    }
    await expect(eth).toBeEnabled();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await capture('connect', local);
    await local.press('Enter');
    await page.getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }).press('Enter');
    await expect(reconnect(COPY['move.polkadexLinked'])).toBeVisible();
    await eth.press('Enter');
    const primary = page.locator('form:has(.move-wallets) button[type=submit]');
    try {
      await expect.poll(() => page.evaluate(() => (window as unknown as { requests: string[] }).requests)).toEqual(['eth_requestAccounts']);
      await expect(eth).toBeDisabled();
      await expect(primary).toBeDisabled();
      await capture('waiting-for-wallet', primary);
      expect(await primary.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    } finally {
      await page.evaluate(() => window.dispatchEvent(new Event('test:grant-access')));
    }
    await expect(reconnect(COPY['move.polkadexLinked'])).toBeVisible();
    await expect(reconnect(COPY['move.ethereumLinked'])).toBeEnabled();
    await expect(stop).toBeEnabled();
    await capture('connected', stop);
    await page.evaluate(() => window.dispatchEvent(new Event('test:lost-wallet')));
    const alert = page.getByRole('alert').filter({ hasText: COPY['move.evmDisconnected'] });
    await expect(alert).toBeVisible();
    await expect(stop).toHaveCount(0);
    await capture('lost', alert);
    await eth.press('Enter');
    await expect(alert).toHaveCount(0);
    await stop.press('Enter');
    await expect(eth).toBeEnabled();
    await expect(alert).toHaveCount(0);
    await expect(reconnect(COPY['move.polkadexLinked'])).toBeVisible();
    const requests = await page.evaluate(() => (window as unknown as { requests: string[] }).requests);
    expect([...new Set(requests)].sort()).toEqual(['eth_accounts', 'eth_chainId', 'eth_requestAccounts']);
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]);
    expect(watch.pageErrors).toEqual([]);
  });
}

// A wallet appears after the missing-wallet message, declines access, returns a zero account, then connects.
for (const [width, scale] of [[1280, 1], [1280, 2], [320, 1], [320, 2]] as const) {
  test.describe(`Move wallet errors at ${width}px and ${scale}x text`, () => {
    if (width === 320) test.use({ userAgent: 'Mozilla/5.0 (iPhone) Mobile' });
    test('recover from missing access, cancellation and an invalid account', async ({ page, wallet, node, watch }, info) => {
      await page.setViewportSize({ width, height: 900 });
      if (scale > 1) await enlarge(page, scale, false, true);
      await page.addInitScript(chain => {
        const requests: string[] = [];
        let reads = 0;
        Object.assign(window, { requests });
        window.addEventListener('test:offer-wallet', () => {
          const provider = {
            request: async ({ method }: { method: string }) => {
              requests.push(method);
              if (method === 'eth_requestAccounts' && requests.length === 1) throw { code: 4001 };
              if (method === 'eth_chainId') return chain;
              if (method === 'eth_accounts' && ++reads === 1) return ['0x' + '0'.repeat(40)];
              if (method === 'eth_accounts' || method === 'eth_requestAccounts') return ['0x' + '12'.repeat(20)];
              throw new Error('Unexpected wallet request');
            },
          };
          const info = { uuid: 'test', name: 'Test', rdns: 'app.test', icon: '' };
          window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info, provider } }));
        }, { once: true });
      }, '0x' + NET.bridge!.chainId.toString(16));
      await open(page, '/', COPY['nav.swap']);
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
      await page.getByRole('button', { name: COPY['move.across'], exact: true }).press('Enter');
      const connect = page.getByRole('button', { name: COPY['move.connectEthereum'], exact: true });
      const alert = page.locator('.move-card form').getByRole('alert');
      const hint = page.getByText(COPY['move.noEvmWalletPhone'], { exact: true });
      async function capture(name: string, target: Locator) {
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        await target.evaluate(el => {
          const box = el.getBoundingClientRect(), top = document.querySelector('header')!.getBoundingClientRect().bottom;
          window.scrollBy({ top: box.top - top - (innerHeight - top - box.height) / 2, behavior: 'instant' });
        });
        await expectUncovered(target);
        expect(await target.evaluate(el => {
          const box = el.getBoundingClientRect(), tab = document.querySelector('.feedback-tab')?.getBoundingClientRect();
          return el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1 && box.left >= 0 && box.right <= innerWidth &&
            (!tab || box.right <= tab.left || box.bottom <= tab.top || box.top >= tab.bottom);
        })).toBe(true);
        await info.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
      }
      await connect.press('Enter');
      await expect(alert).toHaveText(COPY['move.noEvmWallet']);
      await capture('missing', alert);
      if (width === 320) await capture('phone', hint);
      else await expect(hint).toHaveCount(0);
      await page.evaluate(() => window.dispatchEvent(new Event('test:offer-wallet')));
      await connect.press('Enter');
      await expect(alert).toHaveText(COPY['move.walletCancelled']);
      await expect(hint).toHaveCount(0);
      await capture('cancelled', alert);
      await connect.press('Enter');
      await expect(alert).toHaveText(COPY['move.evmWalletAddress']);
      await expect(connect).toBeEnabled();
      const walletButtons = page.locator('.move-card .move-wallets');
      await expect(walletButtons.getByRole('button', { name: COPY['wallet.connectWallet'], exact: true })).toHaveCount(0);
      await capture('invalid-account', alert);
      await connect.press('Enter');
      await expect(walletButtons.getByRole('button', { name: COPY['wallet.connectWallet'], exact: true })).toBeVisible();
      await expect(alert).toHaveCount(0);
      const requests = await page.evaluate(() => (window as unknown as { requests: string[] }).requests);
      expect(requests).toEqual([
        'eth_requestAccounts',
        'eth_requestAccounts', 'eth_chainId', 'eth_accounts',
        'eth_requestAccounts', 'eth_chainId', 'eth_accounts',
      ]);
      expect(wallet.signed).toHaveLength(0);
      expect(node.included).toHaveLength(0);
      expect(watch.strayRequests).toEqual([]);
      expect(watch.pageErrors).toEqual([]);
    });
  });
}
