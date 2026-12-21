// @vitest-environment happy-dom
// After a deploy, an open tab still runs the old index.html, which names chunk
// files that are no longer served (the not-found Worker answers them with a
// 404 nothing keeps, DECISIONS 128). "Try again" asks for the same missing
// name, so every place that says a lazy chunk could not load also offers to
// reload the page, which fetches the current index.html (served no-cache) and
// with it the current chunk names. Saved moves, journeys and pending swaps
// survive a reload (reload recovery), so the offer is safe.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../src/copy/en.ts';
import { loaders } from '../../src/features/bridge/loaders.ts';
import { pageReload } from '../../src/ui/reload.tsx';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const MISSING = () => Promise.reject(new Error('Failed to fetch dynamically imported module: https://swap-testnet.polkadex.ee/assets/BridgeSwap-old.js'));

test('the Move screen chunk is gone after a deploy: the page says the site may have been updated and Reload page reloads it', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(loaders, 'screen').mockImplementation(MISSING as never);
  const reload = vi.spyOn(pageReload, 'run').mockImplementation(() => {});
  const m = mountApp(); await settle(m); const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  expect(await screen.findByText(t('move.loadFailed'))).toBeTruthy();
  expect(t('move.loadFailed')).toMatch(/updated/);
  expect(screen.getByRole('button', { name: t('move.retryLoad') })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: t('move.reloadPage') }));
  expect(reload).toHaveBeenCalledOnce();
});

test('the Move controller chunk is gone: the Move screen offers Reload page next to Try again', async () => {
  vi.spyOn(loaders, 'controller').mockImplementation(MISSING as never);
  const reload = vi.spyOn(pageReload, 'run').mockImplementation(() => {});
  const m = mountApp(); await settle(m); const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  expect(await screen.findByText(t('move.loadFailed'))).toBeTruthy();
  expect(screen.getByRole('button', { name: t('move.retryLoad') })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: t('move.reloadPage') }));
  expect(reload).toHaveBeenCalledOnce();
});

test('Activity, when the Move chunk is gone, offers Reload page next to Try again', async () => {
  vi.spyOn(loaders, 'controller').mockImplementation(MISSING as never);
  const reload = vi.spyOn(pageReload, 'run').mockImplementation(() => {});
  const storage = memoryStorage(); storage.setItem('polkapool:v2:polkadex-testnet:moves', '[]');
  const m = mountApp({ storage }); await settle(m);
  await act(async () => { await m.router.navigate('/activity'); await flush(); });
  expect(await screen.findByText(t('activity.movesLoadFailed'))).toBeTruthy();
  expect(t('activity.movesLoadFailed')).toMatch(/updated/);
  const user = userEvent.setup();
  // Stored moves start a load before Activity requests its own attempt. Wait for the button to return.
  await user.click(await screen.findByRole('button', { name: t('move.reloadPage') }));
  expect(reload).toHaveBeenCalledOnce();
  await waitFor(() => expect(screen.getByRole('button', { name: t('move.retryLoad') })).toBeTruthy());
});

test('pageReload.run reloads the window location', () => {
  const real = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
  pageReload.run();
  expect(real).toHaveBeenCalledOnce();
});
