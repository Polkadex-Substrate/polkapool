// @vitest-environment happy-dom
// Regression coverage for the small cross-page consistency fixes in #524.
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { t } from '../../src/copy/en.ts';
import { loaders } from '../../src/features/bridge/loaders.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';

beforeAll(async () => { await Promise.all([loaders.screen(), loaders.controller()]); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

test('the explicit /swap hash route opens the Swap page', async () => {
  const m = mountApp({ path: '/swap' });
  await settle(m);
  expect(await screen.findByRole('heading', { level: 1, name: t('nav.swap') })).toBeTruthy();
});
