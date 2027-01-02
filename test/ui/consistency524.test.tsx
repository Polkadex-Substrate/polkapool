// @vitest-environment happy-dom
// Regression coverage for the small cross-page consistency fixes in #524.
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../src/copy/en.ts';
import { loaders } from '../../src/features/bridge/loaders.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';

beforeAll(async () => { await Promise.all([loaders.screen(), loaders.controller()]); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

test('the explicit /swap hash route opens the Swap page', async () => {
  const m = mountApp({ path: '/swap' });
  await settle(m);
  expect(screen.getByRole('link', { name: t('nav.swap') }).getAttribute('aria-current')).toBe('page');
  expect(await screen.findByRole('heading', { level: 1, name: t('nav.swap') })).toBeTruthy();
});

test('Other Networks exposes one token picker control with the move context', async () => {
  const m = mountApp();
  await settle(m);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  const fields = document.querySelectorAll('.move-token-field');
  expect(fields).toHaveLength(2);
  for (const [index, field] of Array.from(fields).entries()) {
    expect(field.querySelectorAll('button, select')).toHaveLength(1);
    expect(field.querySelector('select')?.getAttribute('aria-describedby')).toBeTruthy();
    expect(field.querySelector('.token-chip svg')).toBeTruthy();
    // The default direction is Sepolia to Polkadex testnet; the chip agrees with its own picker.
    expect(field.querySelector('.token-name')?.textContent).toBe(['Sepolia', 'Polkadex testnet'][index]);
  }
});
