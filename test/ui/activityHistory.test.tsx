// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import * as services from '../../src/ui/AppServices.tsx';
import { ActivityPage } from '../../src/features/activity/ActivityPage.tsx';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { loaders } from '../../src/features/bridge/loaders.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { movesKey } from '../../src/features/bridge/shared.ts';
import { activityKey, type ActivityRecord } from '../../src/core/activity/activity.ts';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { DESKTOP } from '../../src/wallets/environment.ts';
import { shortAddress } from '../../src/features/swap/format.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { waitForActivityPage } from '../helpers/activityPage.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { ALICE, BOB, hash } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const empty = () => screen.queryByRole('heading', { name: t('activity.emptyTitle') });
async function open(m: ReturnType<typeof mountApp>) {
  await settle(m);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await m.router.navigate('/activity'); await flush(); });
  await waitForActivityPage();
}

test('an account with only a bridge transfer is not told it has no activity', async () => {
  const storage = memoryStorage(); storage.setItem(movesKey(TESTNET.id), encodeMoves([savedMove()]));
  const m = mountApp({ storage }); await open(m);
  const title = 'Moves to and from other networks';
  const history = await screen.findByRole('region', { name: title });
  expect(within(history).getByRole('heading', { level: 2, name: title })).toBeTruthy();
  expect(within(history).getByRole('list', { name: title })).toBeTruthy();
  expect(within(history).getByText(savedMove().hash!)).toBeTruthy();
  expect(empty()).toBeNull(); expect(screen.queryByText(t('activity.empty'))).toBeNull();
  expect(screen.getByText('Swaps, pool changes and moves saved in this browser.')).toBeTruthy();
  const account = screen.getByText(t('activity.forAccount', { address: shortAddress(ALICE) }));
  expect(account.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

test.each(['loading', 'failed', 'offline'] as const)('%s move history cannot be called an empty history', async (kind) => {
  vi.spyOn(loaders, 'controller').mockImplementation(() => kind === 'failed' ? Promise.reject(new Error('chunk unavailable')) : new Promise(() => {}));
  const m = mountApp(kind === 'offline' ? { connect: () => new Promise<never>(() => {}) } : {}); await open(m);
  const message = t(kind === 'failed' ? 'activity.movesLoadFailed' : kind === 'offline' ? 'activity.movesConnecting' : 'activity.movesLoading');
  await screen.findByText(message);
  expect(empty()).toBeNull();
});

test.each(['localRead', 'asideRead', 'localInvalid', 'moveInvalid'] as const)('%s keeps the history incomplete and does not show No activity yet', async (kind) => {
  const storage = memoryStorage(), get = storage.getItem.bind(storage);
  if (kind === 'localRead' || kind === 'asideRead') vi.spyOn(storage, 'getItem').mockImplementation((key) => {
    if (key === (kind === 'localRead' ? activityKey(TESTNET.id) : `polkapool:v2:${TESTNET.id}:unreadable`)) throw new Error('storage unavailable');
    return get(key);
  });
  else storage.setItem(kind === 'localInvalid' ? activityKey(TESTNET.id) : movesKey(TESTNET.id), '[{"future":"record"}]');
  const m = mountApp({ storage }); await open(m);
  await screen.findByRole('status', { name: t('activity.importStatus') }); await settle(m);
  expect(empty()).toBeNull();
  if (kind === 'asideRead') expect(screen.getByRole('alert').textContent).toContain('Some saved activity could not be read. The list may be incomplete.');
});

test('a failed import hides the empty state for the account it was made with, not for the next one', async () => {
  const m = mountApp({ polkadexAccounts: [{ address: ALICE, name: 'Alice' }, { address: BOB, name: 'Bob' }] }); await open(m);
  await act(async () => { m.services().wallet!.select(ALICE, 'polkadot-js'); await flush(); });
  await vi.waitFor(() => expect(empty()).toBeTruthy());
  await act(async () => { fireEvent.change(screen.getByLabelText(t('activity.import')), { target: { files: [new File(['not json'], 'a.json')] } }); await flush(); });
  expect(empty()).toBeNull();
  expect(m.services().wallet!.getSnapshot().selected!.address).toBe(ALICE);
  const error = () => screen.getByRole('status', { name: 'Activity import status' }).querySelector('p.note-error');
  expect(error()).toBeTruthy();
  await act(async () => { m.services().wallet!.select(BOB, 'polkadot-js'); await flush(); });
  expect(empty()).toBeTruthy();
  expect(error()).toBeTruthy(); // the message is about the file, so it stays an error
});

test('a fully loaded empty account gets one accurate empty state covering all activity kinds', async () => {
  const m = mountApp(); await open(m);
  await screen.findByRole('status', { name: t('activity.importStatus') }); await settle(m);
  expect(empty()).toBeTruthy();
  expect(screen.getByText('No swaps, pool changes or moves saved for this account in this browser.')).toBeTruthy();
});

test('local operations and network moves have separate named sections', async () => {
  const storage = memoryStorage(); storage.setItem(movesKey(TESTNET.id), encodeMoves([savedMove()]));
  const m = mountApp({ storage }); await open(m);
  const local: ActivityRecord = { v: 1, id: 'abcd1234', network: TESTNET.id, account: ALICE, kind: 'swap', createdMs: 1000, updatedMs: 1000,
    state: 'failed', legs: [{ chain: 'polkadex', kind: 'swap', state: 'failed' }], amounts: { in: '1000000000000', outMin: '1000000' },
    pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' }, appCommit: 'test', supportCode: '0xabcd1234' };
  act(() => { m.services().activity.upsert(local); });
  const locals = screen.getByRole('region', { name: 'Swaps and pool changes' });
  expect(within(locals).getByText(t('activity.swapLine', { from: 'PDEX', to: 'tUSDT' }))).toBeTruthy();
  expect(within(screen.getByRole('region', { name: t('move.historyTitle') })).queryByText(t('activity.swapLine', { from: 'PDEX', to: 'tUSDT' }))).toBeNull();
  expect(empty()).toBeNull();
});

test('bridge history is newest first, uses a stable ID tie break, and reorders after import without rewriting stored order', async () => {
  const old = savedMove({ id: 'old', state: 'source', commitment: null, created: 1000, hash: `0x${'11'.repeat(32)}` });
  const z = savedMove({ id: 'z', state: 'source', commitment: null, created: 3000, hash: `0x${'22'.repeat(32)}` });
  const a = savedMove({ id: 'a', state: 'source', commitment: null, created: 3000, hash: `0x${'33'.repeat(32)}` });
  const other = savedMove({ id: 'other', state: 'source', commitment: null, sender: BOB, created: 5000, hash: `0x${'77'.repeat(32)}` });
  const storage = memoryStorage(); storage.setItem(movesKey(TESTNET.id), encodeMoves([old, z, a, other]));
  const m = mountApp({ storage }); await open(m);
  const history = await screen.findByRole('region', { name: t('move.historyTitle') });
  const references = () => within(history).getAllByText(/^0x[0-9a-f]{64}$/).map((el) => el.textContent);
  expect(references()).toEqual([a.hash, z.hash, old.hash]);
  expect(m.services().move!.getSnapshot().history.map((r) => r.id)).toEqual(['old', 'z', 'a', 'other']);
  const newest = savedMove({ id: 'newest', state: 'source', commitment: null, created: 9000, hash: `0x${'55'.repeat(32)}` });
  act(() => { m.services().move!.importHistory(encodeMoves([newest])); });
  expect(references()).toEqual([newest.hash, a.hash, z.hash, old.hash]);
  expect(m.services().move!.getSnapshot().history.map((r) => r.id)).toEqual(['old', 'z', 'a', 'other', 'newest']);
});

// Keep the Move controller on Alice to reproduce its notification arriving
// after the wallet selection changed. The page's selected account is authoritative.
function laggingHistory() {
  let walletSnapshot: any = { status: 'connected', selected: { address: ALICE, source: 'custom', signer: {} }, extensions: ['custom'],
    accounts: [], enabled: ['custom'], pending: null, error: null, errorSource: null, missing: false, env: DESKTOP, otherNetwork: {}, hiddenNetworks: {} };
  const snapshot = { account: ALICE, record: savedMove(), history: [savedMove()], unreadableKept: true, unchecked: [] };
  const storage = memoryStorage();
  const svc = { net: TESTNET, hash, factories: { storage, now: () => 1000 }, activity: new ActivityStore(storage, TESTNET.id), session: null,
    move: { refreshHistory: vi.fn(), getSnapshot: () => snapshot, subscribe: () => () => {}, poll: vi.fn() }, loadMove: vi.fn(), moveLoadFailed: false,
    wallet: { getSnapshot: () => walletSnapshot, subscribe: () => () => {} } } as unknown as services.AppServicesValue;
  vi.spyOn(services, 'useAppServices').mockReturnValue(svc);
  const view = render(<MemoryRouter><ActivityPage /></MemoryRouter>);
  return { svc, snapshot, select(address: string | null) {
    walletSnapshot = { ...walletSnapshot, selected: address ? { address, source: 'custom', signer: {} } : null };
    view.rerender(<MemoryRouter><ActivityPage /></MemoryRouter>);
  } };
}

test.each([BOB, null])('switching to %s immediately rescopes the moves while its controller catches up', (account) => {
  const p = laggingHistory(); expect(screen.getByText(savedMove().hash!)).toBeTruthy();
  p.select(account); expect(empty()).toBeNull();
  // Another account sees the previous account's move as a count only; with none connected every saved move is listed (audit UI-4).
  if (account) { expect(screen.queryByText(savedMove().hash!)).toBeNull(); expect(screen.getByText(t('activity.otherMoves', { n: '1' }))).toBeTruthy(); }
  else { expect(screen.getByText(savedMove().hash!)).toBeTruthy(); expect(screen.getByText(t('activity.connectPrompt'))).toBeTruthy(); }
});

test('the same public key under another SS58 prefix retains its bridge history', () => {
  const p = laggingHistory(); p.select(encodeSs58(new Uint8Array(32).fill(7), hash, 42));
  expect(screen.getByText(savedMove().hash!)).toBeTruthy(); expect(empty()).toBeNull();
});

test('missing address verification cannot label an account history empty', () => {
  const p = laggingHistory(); p.svc.hash = null; p.select(ALICE);
  expect(screen.queryByText(savedMove().hash!)).toBeNull(); expect(empty()).toBeNull();
});


test('without a wallet, Activity leads with connection and keeps Import secondary', async () => {
  const m = mountApp({ path: '/activity' });
  await settle(m);
  await screen.findByRole('heading', { name: t('nav.activity') });
  const card = screen.getByRole('heading', { name: t('nav.activity') }).closest('section')!;
  const connect = card.querySelector('.empty-action')! as HTMLElement;
  const toolbar = card.querySelector('.backup')! as HTMLElement;
  expect(connect.compareDocumentPosition(toolbar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const connectButton = within(connect).getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) });
  const importButton = within(toolbar).getByLabelText(t('activity.import'));
  expect((connectButton as HTMLElement).classList.contains('btn-cta')).toBe(true);
  expect(importButton.closest('label')?.classList.contains('btn-ghost')).toBe(true);
  fireEvent.change(importButton, { target: { files: [new File(['x'.repeat(2_000_001)], 'big.json')] } });
  const message = await screen.findByText(t('activity.import.tooLarge', { size: '2 MB' }));
  expect(toolbar.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
