import type { Page } from '@playwright/test';
import { COPY, t } from '../../src/copy/en.ts';
import { connection, expect, open } from './fixtures.ts';

/** Two public test identities; this discovery-only fixture cannot sign. */
export async function showWalletTypeahead(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const accounts = [
      { address: `0x${'11'.repeat(32)}`, name: 'Alice', type: 'sr25519' },
      { address: `0x${'22'.repeat(32)}`, name: 'Main account', type: 'sr25519' },
    ];
    const w = window as unknown as { injectedWeb3: Record<string, unknown> };
    w.injectedWeb3 = { ...w.injectedWeb3, talisman: { version: 'e2e', enable: async () => ({
      accounts: { get: async () => accounts, subscribe: (cb: (a: typeof accounts) => void) => { cb(accounts); return () => {}; } },
      signer: { signPayload: async () => { throw new Error('discovery-only fixture cannot sign'); } },
    }) } };
  });
  await open(page, '/', COPY['nav.swap']);
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  const trigger = page.getByRole('banner').getByRole('button', { name: COPY['wallet.connectWallet'], exact: true });
  await trigger.focus(); await page.keyboard.press('Enter');
  const connect = page.getByRole('button', { name: t('wallet.connectWith', { name: 'Talisman' }), exact: true });
  await connect.focus(); await page.keyboard.press('Enter');
  const accounts = page.getByRole('listbox', { name: 'Talisman', exact: true });
  const alice = accounts.getByRole('option', { name: /^Alice/ });
  const main = accounts.getByRole('option', { name: /^Main account/ });
  await expect(accounts.getByRole('option')).toHaveCount(2);
  await alice.focus();
  // Freeze Date only so slow CI cannot expire the 700 ms typeahead buffer.
  await page.clock.setFixedTime(new Date());
  await page.keyboard.type('main a');
  await expect(main).toBeFocused();
  await expect(main).toHaveAttribute('aria-selected', 'false');
  await expect(accounts).toBeVisible();
}
