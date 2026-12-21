// @vitest-environment happy-dom
// UI-6: the wallet-crypto chunk can fail. Every screen that needs it says so, with Try again and Reload page,
// and never says Connecting or "Looking for wallets" while the top bar says Connected.
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../src/copy/en.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { loaders } from '../../src/features/bridge/loaders.ts';
import { flush, memoryStorage, TX_HASH } from '../helpers/fakeSession.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { ALICE, BOB, CONTRACT, ETH, hash } from '../helpers/moveSetup.ts';
import { liveRegionBreaches } from '../helpers/liveRegions.ts';

beforeAll(async () => { await Promise.all([loaders.screen(), loaders.controller()]); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const failing = () => Promise.reject(new Error('chunk'));
const body = () => document.body.textContent ?? '';
async function go(m: ReturnType<typeof mountApp>, path: string) { await act(async () => { await m.router.navigate(path); await flush(); }); }
const retry = () => screen.getByRole('button', { name: t('move.retryLoad') });
const reload = () => screen.getByRole('button', { name: t('move.reloadPage') });

test.each([['/', 'nav.swap'], ['/pool', 'nav.pool']] as const)('%s with the chunk failed: the alert card with the button pair, no skeleton, no primary button, no Connecting', async (path, nav) => {
  const m = mountApp({ loadHash: failing }); await settle(m); await go(m, path); await settle(m);
  expect(screen.getByRole('heading', { level: 1, name: t(nav) })).toBeTruthy();
  const alert = await screen.findByRole('alert'); expect(alert.textContent).toBe(t('conn.appPartLoadFailed')); expect(alert.className).toContain('issue-block');
  expect(retry().className).toBe('btn btn-secondary'); expect(reload().className).toBe('btn btn-secondary');
  expect(retry().parentElement).toBe(reload().parentElement); expect(alert.contains(retry())).toBe(false);
  expect(document.querySelector('.skeleton-panel, .swap-loading-panels')).toBeNull(); expect(document.querySelector('.btn-cta')).toBeNull();
  expect(body()).not.toContain(t('conn.connecting')); expect(body()).not.toContain('Looking for wallets');
  expect(liveRegionBreaches(document.body)).toEqual([]);
});

test('the Move screen placeholder shows the same card', async () => {
  const m = mountApp({ loadHash: failing }); await settle(m);
  await userEvent.setup().click(screen.getByRole('button', { name: t('move.across') }));
  expect((await screen.findByRole('alert')).textContent).toBe(t('conn.appPartLoadFailed')); expect(body()).not.toContain(t('conn.connecting'));
});

test('the wallet menu shows wallet.loadFailed with the pair as siblings of the alert', async () => {
  const m = mountApp({ loadHash: failing }); await settle(m);
  await userEvent.setup().click(within(screen.getByRole('banner')).getByRole('button', { name: t('wallet.connectWallet') }));
  const panel = document.querySelector('.wallet-panel') as HTMLElement;
  const alert = within(panel).getByRole('alert'); expect(alert.textContent).toBe(t('wallet.loadFailed'));
  const buttons = within(panel).getAllByRole('button', { name: new RegExp(`${t('move.retryLoad')}|${t('move.reloadPage')}`) });
  expect(buttons).toHaveLength(2); for (const b of buttons) { expect(b.className).toBe('btn btn-secondary btn-sm'); expect(alert.contains(b)).toBe(false); }
  expect(within(panel).queryByText(t('wallet.loading'))).toBeNull();
});

test('Activity: the saved move still lists, the connect block shows the wallet failure, and it never says No activity yet', async () => {
  const storage = memoryStorage();
  storage.setItem('polkapool:v2:polkadex-testnet:moves', JSON.stringify([{
    id: 'record1', network: TESTNET.genesisHash, form: { direction: 'out', asset: 'USDT', text: '1', recipient: ETH }, sender: ALICE, recipient: ETH, amount: '1000000', received: '999900',
    route: { asset: 'USDT', assetId: '777001', contract: CONTRACT, localDecimals: 6, evmDecimals: 6, tokenFee: '100', collector: BOB, spec: 394 },
    created: 1000, firstBlock: 10, hash: TX_HASH, commitment: null, callHex: '0x4800', approval: false, evmTx: null, state: 'source', sell: null }]));
  const m = mountApp({ loadHash: failing, storage }); await settle(m); await go(m, '/activity'); await settle(m);
  await screen.findByRole('heading', { level: 1, name: t('nav.activity') }); await screen.findByText(t('wallet.loadFailed'));
  expect(document.querySelector('.move-progress')).not.toBeNull();
  expect(body()).toContain(t('wallet.loadFailed')); expect(body()).not.toContain(t('activity.emptyTitle')); expect(body()).not.toContain(t('wallet.loading'));
});

test('Try again: a second attempt that resolves brings up the form and focus is not on body', async () => {
  const load = vi.fn<() => Promise<typeof hash>>().mockImplementationOnce(failing).mockImplementation(async () => hash);
  const m = mountApp({ loadHash: load }); await settle(m);
  const user = userEvent.setup(); await user.click(retry());
  await act(async () => { await flush(); }); await settle(m);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(load).toHaveBeenCalledTimes(2);
  expect(await within(screen.getByRole('banner')).findByRole('button', { name: t('wallet.connectWallet') })).toBeTruthy();
  expect(document.activeElement).not.toBe(document.body); expect(document.activeElement).toBe(document.getElementById('main-content'));
});

test('Try again that fails again is a fresh alert and focus stays on main', async () => {
  const load = vi.fn<() => Promise<typeof hash>>().mockImplementation(failing);
  const m = mountApp({ loadHash: load }); await settle(m);
  const first = screen.getByRole('alert'); const user = userEvent.setup();
  await user.click(retry()); await act(async () => { await flush(); });
  const second = screen.getByRole('alert');
  expect(second).not.toBe(first); expect(second.textContent).toBe(t('conn.appPartLoadFailed'));
  expect(document.activeElement).toBe(document.getElementById('main-content'));
});

test('connected with no controller yet says Connected, preparing, never Connecting', async () => {
  const m = mountApp({ loadHash: () => new Promise(() => {}) }); await settle(m);
  expect(document.querySelector('.conn-line')!.textContent).toBe(t('conn.preparing'));
  expect(document.querySelector('.network-state')!.textContent).toBe(t('network.connection.connected'));
  expect(body()).not.toContain(t('conn.connecting'));
});

test('before the connection is up, Connecting stays', async () => {
  mountApp({ loadHash: () => new Promise(() => {}), connect: () => new Promise(() => {}) });
  await act(async () => { await flush(); });
  expect(document.querySelector('.conn-line')!.textContent).toBe(t('conn.connecting'));
});

test.each(['resolves', 'rejects'] as const)('leaving before the chunk %s changes nothing', async (outcome) => {
  let settle!: (ok: boolean) => void;
  const m = mountApp({ loadHash: () => new Promise((resolve, reject) => { settle = (ok) => (ok ? resolve(hash) : reject(new Error('chunk'))); }) });
  await act(async () => { await flush(); });
  cleanup();
  await act(async () => { settle(outcome === 'resolves'); await flush(); });
  expect(m.services().hash).toBeNull();
});
