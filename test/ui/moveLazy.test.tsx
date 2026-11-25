// @vitest-environment happy-dom
// FR-W2: the Move controller, the Ethereum reader and the Move screen are
// separate chunks, loaded when a screen needs them. The Swap screen alone
// loads none of it; a saved move or journey (reload recovery) loads it at
// start, so an in-flight transfer is still tracked.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../src/copy/en.ts';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { loaders } from '../../src/features/bridge/loaders.ts';
import { hasStoredMoves } from '../../src/features/bridge/shared.ts';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { replaceMoveScreen } from '../../src/features/swap/SwapPage.tsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
// The screen is created once per page load; each test starts as a page that has not loaded it.
beforeEach(() => { replaceMoveScreen(); });

test('on the Swap screen nothing Ethereum is loaded, and the route buttons already follow the gates without the controller', async () => {
  const screenLoad = vi.spyOn(loaders, 'screen'), controllerLoad = vi.spyOn(loaders, 'controller');
  const m = mountApp(); await settle(m); await act(async () => { await flush(); });
  expect(screenLoad).not.toHaveBeenCalled(); expect(controllerLoad).not.toHaveBeenCalled();
  expect(m.services().move).toBeNull();
  expect((screen.getByRole('button', { name: t('route.buy') }) as HTMLButtonElement).disabled).toBe(false);
  expect((screen.getByRole('button', { name: t('route.sell') }) as HTMLButtonElement).disabled).toBe(false);
});

test('opening Across networks loads the screen and the controller, once', async () => {
  const screenLoad = vi.spyOn(loaders, 'screen'), controllerLoad = vi.spyOn(loaders, 'controller');
  const m = mountApp(); await settle(m); const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  await waitFor(() => expect(m.services().move).not.toBeNull());
  expect(await screen.findByRole('heading', { name: t('move.title') })).toBeTruthy();
  expect(screenLoad).toHaveBeenCalledTimes(1); expect(controllerLoad).toHaveBeenCalledTimes(1);
});

test('a saved move, legacy move record or journey loads the controller at start (reload recovery)', async () => {
  for (const key of ['polkapool:v2:polkadex-testnet:moves', 'polkapool:v1:polkadex-testnet:move', 'polkapool:v1:polkadex-testnet:journey']) {
    const storage = memoryStorage(); storage.setItem(key, '[]');
    const m = mountApp({ storage }); await settle(m);
    await waitFor(() => expect(m.services().move).not.toBeNull());
    cleanup();
  }
});

test('the Activity page loads the controller (it lists and exports moves)', async () => {
  const controllerLoad = vi.spyOn(loaders, 'controller');
  const m = mountApp(); await settle(m);
  expect(controllerLoad).not.toHaveBeenCalled();
  await act(async () => { await m.router.navigate('/activity'); await flush(); });
  await waitFor(() => expect(controllerLoad).toHaveBeenCalledTimes(1));
});

test('hasStoredMoves: false without storage, with empty storage or a storage that throws; true for each key', () => {
  expect(hasStoredMoves(null, TESTNET.id)).toBe(false);
  expect(hasStoredMoves(memoryStorage(), TESTNET.id)).toBe(false);
  expect(hasStoredMoves({ getItem: () => { throw new Error('denied'); } }, TESTNET.id)).toBe(false);
  for (const key of ['polkapool:v2:polkadex-testnet:moves', 'polkapool:v1:polkadex-testnet:move', 'polkapool:v1:polkadex-testnet:journey']) {
    const s = memoryStorage(); s.setItem(key, 'x'); expect(hasStoredMoves(s, TESTNET.id), key).toBe(true);
  }
  const other = memoryStorage(); other.setItem('polkapool:v2:polkadex:moves', 'x'); expect(hasStoredMoves(other, TESTNET.id)).toBe(false);
});

test('when the Move screen chunk cannot be fetched the page says so and Retry fetches it again', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const real = loaders.screen;
  vi.spyOn(loaders, 'screen').mockRejectedValueOnce(new Error('Failed to fetch dynamically imported module')).mockImplementation(real);
  const m = mountApp(); await settle(m); const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  expect(await screen.findByText(t('move.loadFailed'))).toBeTruthy();
  screen.getByRole('button', { name: t('move.retryLoad') }).focus();
  await user.keyboard('{Enter}');
  expect(document.activeElement).toBe(screen.getByRole('main'));
  expect(await screen.findByRole('heading', { name: t('move.title') })).toBeTruthy();
  expect(screen.queryByText(t('move.loadFailed'))).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('main'));
  expect(m.services().move).not.toBeNull();
});

test('when the controller chunk cannot be fetched the Move screen says so and Retry fetches it again', async () => {
  const real = loaders.controller;
  vi.spyOn(loaders, 'controller').mockRejectedValueOnce(new Error('Failed to fetch dynamically imported module')).mockImplementation(real);
  const m = mountApp(); await settle(m); const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  expect(await screen.findByText(t('move.loadFailed'))).toBeTruthy();
  expect(m.services().move).toBeNull();
  screen.getByRole('button', { name: t('move.retryLoad') }).focus();
  await user.keyboard('{Enter}');
  expect(document.activeElement).toBe(screen.getByRole('main'));
  await waitFor(() => expect(m.services().move).not.toBeNull());
  expect(screen.queryByText(t('move.loadFailed'))).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('main'));
});

test.each(['resolves', 'rejects'] as const)('leaving the app while the controller chunk is still loading, and then it %s, changes nothing', async (how) => {
  const real = loaders.controller;
  let settleLoad!: () => void;
  vi.spyOn(loaders, 'controller').mockImplementation(() => new Promise((resolve, reject) => {
    settleLoad = () => { if (how === 'rejects') reject(new Error('offline')); else void real().then(resolve); };
  }));
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const m = mountApp(); await settle(m); const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  cleanup();
  await act(async () => { settleLoad(); await flush(); });
  expect(errors).not.toHaveBeenCalled();
});

test('while the Move screen or its controller is still loading, the page says so, not that the network is connecting (M10 review L1)', async () => {
  const realScreen = loaders.screen;
  let releaseScreen!: () => void;
  vi.spyOn(loaders, 'screen').mockImplementation(() => new Promise((resolve) => { releaseScreen = () => { void realScreen().then(resolve); }; }));
  let releaseController!: () => void;
  const realController = loaders.controller;
  vi.spyOn(loaders, 'controller').mockImplementation(() => new Promise((resolve) => { releaseController = () => { void realController().then(resolve); }; }));
  const m = mountApp(); await settle(m); const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  expect(screen.getByText(t('move.loading'))).toBeTruthy();
  expect(screen.queryByText(t('conn.connecting'))).toBeNull();
  await act(async () => { releaseScreen(); await flush(); });
  expect(await screen.findByText(t('move.loading'))).toBeTruthy();
  expect(screen.queryByText(t('conn.connecting'))).toBeNull();
  await act(async () => { releaseController(); await flush(); });
  expect(await screen.findByRole('heading', { name: t('move.title') })).toBeTruthy();
  await waitFor(() => expect(screen.queryByText(t('move.loading'))).toBeNull());
});
