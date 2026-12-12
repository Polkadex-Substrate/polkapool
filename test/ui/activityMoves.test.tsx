// @vitest-environment happy-dom
// M10 review H1: the Activity page lists and exports moves, and the Move
// controller behind them is a lazy chunk (FR-W2). While that chunk loads, or
// after it fails, the page must say so and must never hand out a backup that
// looks complete but leaves the moves out: Export reads the saved moves from
// this browser without the chunk, and an imported file's moves are not
// reported as merely "skipped" but as waiting for the controller.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../src/copy/en.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { loaders } from '../../src/features/bridge/loaders.ts';
import { parseMoves } from '../../src/features/bridge/history.ts';
import { readStoredMoves } from '../../src/features/bridge/shared.ts';
import { flush, memoryStorage, TX_HASH } from '../helpers/fakeSession.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { ALICE, BOB, CONTRACT, ETH } from '../helpers/moveSetup.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const MOVES = 'polkapool:v2:polkadex-testnet:moves';
const savedMove = {
  id: 'record1', network: TESTNET.genesisHash, form: { direction: 'out', asset: 'USDT', text: '1', recipient: ETH },
  sender: ALICE, recipient: ETH, amount: '1000000', received: '999900',
  route: { asset: 'USDT', assetId: '777001', contract: CONTRACT, localDecimals: 6, evmDecimals: 6, tokenFee: '100', collector: BOB, spec: 394 },
  created: 1000, firstBlock: 10, hash: TX_HASH, commitment: null, callHex: '0x4800', approval: false, evmTx: null, state: 'source', sell: null,
};

function storageWithMove() {
  const storage = memoryStorage(); storage.setItem(MOVES, JSON.stringify([savedMove]));
  return storage;
}

/** Captures the backup Export writes; `null` when nothing was downloaded. */
function captureExport() {
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  let blob: Blob | null = null;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blob = b as Blob; return 'blob:test'; });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  return { download, read: async () => (blob ? JSON.parse(await (blob as Blob).text()) : null) };
}

/** A v2 backup with one swap record and one move. */
const bundle = (moves: unknown[]) => JSON.stringify({ v: 2, network: TESTNET.id, activity: [], moves });

async function openActivity(m: ReturnType<typeof mountApp>): Promise<void> {
  await settle(m);
  await act(async () => { await m.router.navigate('/activity'); await flush(); });
  await screen.findByRole('heading', { name: t('nav.activity') });
  // The page is a lazy chunk whose loading fallback has the same heading: wait for the page itself.
  await screen.findByLabelText(t('activity.import'));
}

test('the saved record used here is one the Move controller accepts', () => {
  expect(parseMoves(JSON.stringify([savedMove]), TESTNET)).toMatchObject({ rejected: 0, records: [{ id: 'record1', hash: TX_HASH }] });
});

test('while the Move chunk loads, Activity says move history is loading, Export carries the saved moves, and an imported move waits', async () => {
  vi.spyOn(loaders, 'controller').mockImplementation(() => new Promise(() => {}));
  const storage = storageWithMove();
  const m = mountApp({ storage }); await openActivity(m);
  expect(screen.getByText(t('activity.movesLoading'))).toBeTruthy();
  const user = userEvent.setup();
  await user.upload(screen.getByLabelText(t('activity.import')), new File([bundle([{ ...savedMove, id: 'record2' }])], 'a.json', { type: 'application/json' }));
  await act(async () => { await flush(); });
  expect(screen.getByText(t('activity.importMovesWait'))).toBeTruthy();
  expect(screen.queryByText(t('activity.imported', { added: '0', skipped: '1' }))).toBeNull();
  expect(JSON.parse(storage.getItem(MOVES)!)).toHaveLength(1);
  const cap = captureExport();
  const button = screen.getByRole('button', { name: t('activity.export') }) as HTMLButtonElement;
  expect(button.disabled).toBe(false);
  await user.click(button);
  expect(cap.download).toHaveBeenCalledOnce();
  const backup = await cap.read();
  expect(backup.moves).toHaveLength(1);
  expect(backup.moves[0]).toMatchObject({ id: 'record1', hash: TX_HASH });
});

test('when the Move chunk fails, Activity shows the failure with Retry, Export still carries the saved moves, and Retry loads the controller', async () => {
  const real = loaders.controller;
  let offline = true;
  const load = vi.spyOn(loaders, 'controller').mockImplementation(() => (offline ? Promise.reject(new Error('Failed to fetch dynamically imported module')) : real()));
  const m = mountApp({ storage: storageWithMove() }); await openActivity(m);
  expect((await screen.findByText(t('activity.movesLoadFailed'))).closest('.note-error')).toBeTruthy();
  expect(screen.queryByText(t('activity.movesLoading'))).toBeNull();
  const cap = captureExport(), user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: t('activity.export') }));
  expect((await cap.read()).moves).toHaveLength(1);
  const calls = load.mock.calls.length;
  offline = false;
  screen.getByRole('button', { name: t('move.retryLoad') }).focus();
  await user.keyboard('{Enter}');
  expect(document.activeElement).toBe(screen.getByRole('main'));
  await act(async () => { await flush(); });
  await waitFor(() => expect(screen.queryByText(t('activity.movesLoadFailed'))).toBeNull());
  expect(document.activeElement).toBe(screen.getByRole('main'));
  expect(load.mock.calls.length).toBe(calls + 1);
  expect(screen.queryByText(t('activity.movesLoading'))).toBeNull();
  await user.upload(screen.getByLabelText(t('activity.import')), new File([bundle([{ ...savedMove, id: 'record2' }])], 'a.json', { type: 'application/json' }));
  await act(async () => { await flush(); });
  expect(screen.getByText(t('activity.imported', { added: '1', skipped: '0' }))).toBeTruthy();
});

test('without the controller, saved moves that cannot be read stop Export with a reason instead of writing a file without them', async () => {
  vi.spyOn(loaders, 'controller').mockImplementation(() => new Promise(() => {}));
  const storage = storageWithMove();
  const real = storage.getItem.bind(storage);
  vi.spyOn(storage, 'getItem').mockImplementation((k: string) => { if (k === MOVES) throw new Error('denied'); return real(k); });
  const m = mountApp({ storage }); await openActivity(m);
  expect(screen.getByText(t('activity.movesLoading'))).toBeTruthy();
  const cap = captureExport(), user = userEvent.setup();
  const button = screen.getByRole('button', { name: t('activity.export') }) as HTMLButtonElement;
  expect(button.disabled).toBe(false);
  await user.click(button);
  expect(cap.download).not.toHaveBeenCalled();
  expect(screen.getByText(t('activity.movesUnreadable'))).toBeTruthy();
});

test('readStoredMoves reads what the controller reads at start: the current key, else the older single record, through the same parser', () => {
  expect(readStoredMoves(null, TESTNET)).toEqual({ records: [], rejected: 0, unreadable: [] });
  expect(readStoredMoves(memoryStorage(), TESTNET)).toEqual({ records: [], rejected: 0, unreadable: [] });
  const legacy = memoryStorage(); legacy.setItem('polkapool:v1:polkadex-testnet:move', JSON.stringify(savedMove));
  expect(readStoredMoves(legacy, TESTNET)).toMatchObject({ rejected: 0, records: [{ id: 'record1' }] });
  const both = storageWithMove(); both.setItem('polkapool:v1:polkadex-testnet:move', JSON.stringify({ ...savedMove, id: 'old' }));
  expect(readStoredMoves(both, TESTNET).records.map((r) => r.id)).toEqual(['record1']);
  const bad = memoryStorage(); bad.setItem(MOVES, JSON.stringify([savedMove, { id: 'x' }]));
  expect(readStoredMoves(bad, TESTNET)).toMatchObject({ rejected: 1, records: [{ id: 'record1' }], unreadable: [{ key: MOVES, raw: '{"id":"x"}', reason: 'invalid' }] });
  expect(() => readStoredMoves({ getItem: () => { throw new Error('denied'); } }, TESTNET)).toThrow('denied');
});

test('once the controller is loaded the loading line is gone and Export and Import use it', async () => {
  const m = mountApp({ storage: storageWithMove() }); await openActivity(m);
  await act(async () => { await flush(); });
  expect(screen.queryByText(t('activity.movesLoading'))).toBeNull();
  expect(screen.queryByText(t('activity.movesLoadFailed'))).toBeNull();
  const cap = captureExport(), user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: t('activity.export') }));
  expect((await cap.read()).moves).toHaveLength(1);
});

test('a network without a bridge: no move history line, Export writes no moves, and a file\'s moves count as skipped', async () => {
  const storage = memoryStorage();
  storage.setItem('polkapool:v1:polkadex-testnet:activity', JSON.stringify([{
    v: 1, id: '0000000abeef', network: 'polkadex-testnet', account: ALICE, kind: 'swap', createdMs: 5, updatedMs: 5, state: 'finalized',
    legs: [{ chain: 'polkadex', kind: 'swap', state: 'finalized', txHash: TX_HASH, sentBlock: 40 }],
    amounts: { in: '10000000000000', out: '1786584', outMin: '1777652' }, pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' },
    appCommit: 'abc1234', supportCode: TX_HASH.slice(0, 10),
  }]));
  const load = vi.spyOn(loaders, 'controller');
  const m = mountApp({ storage, net: { ...TESTNET, bridge: null } }); await openActivity(m);
  expect(load).not.toHaveBeenCalled();
  expect(screen.queryByText(t('activity.movesLoading'))).toBeNull();
  const cap = captureExport(), user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: t('activity.export') }));
  const backup = await cap.read();
  expect(backup.activity).toHaveLength(1); expect(backup.moves).toEqual([]);
  await user.upload(screen.getByLabelText(t('activity.import')), new File([bundle([savedMove])], 'a.json', { type: 'application/json' }));
  await act(async () => { await flush(); });
  expect(screen.getByText(t('activity.imported', { added: '0', skipped: '1' }))).toBeTruthy();
  expect(screen.queryByText(t('activity.importMovesWait'))).toBeNull();
});

// M10 review N1, then "N1 fix check 2026-11-04": rows the parser rejects are kept as they are and
// Export carries them raw under movesUnreadable, so the page counts them and the complete-export copy is true.
const unreadableStorage = () => {
  const storage = memoryStorage(); storage.setItem(MOVES, JSON.stringify([savedMove, { id: 'from-a-newer-build' }, 'junk']));
  return storage;
};

test('N1 pending: saved moves that cannot be read are counted on Activity and carried raw in the file', async () => {
  vi.spyOn(loaders, 'controller').mockImplementation(() => new Promise(() => {}));
  const m = mountApp({ storage: unreadableStorage() }); await openActivity(m);
  expect(screen.getByText(t('activity.unreadable', { n: '2' }))).toBeTruthy();
  expect(screen.getByText(t('activity.movesLoading'))).toBeTruthy();
  const cap = captureExport(), user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: t('activity.export') }));
  const backup = await cap.read();
  expect(backup.moves).toHaveLength(1);
  expect(backup.movesUnreadable.map((r: { raw: string }) => r.raw)).toEqual(['{"id":"from-a-newer-build"}', '"junk"']);
  expect('movesLeftOut' in backup).toBe(false);
  expect(screen.getByText(t('activity.exportUnreadable', { n: '2' }))).toBeTruthy();
});

test('N1 pending: a store holding only unreadable rows still allows a click, and the file carries them', async () => {
  vi.spyOn(loaders, 'controller').mockImplementation(() => new Promise(() => {}));
  const storage = memoryStorage(); storage.setItem(MOVES, JSON.stringify([{ id: 'x' }]));
  const m = mountApp({ storage }); await openActivity(m);
  const cap = captureExport(), user = userEvent.setup();
  const button = screen.getByRole('button', { name: t('activity.export') }) as HTMLButtonElement;
  expect(button.disabled).toBe(false);
  await user.click(button);
  expect((await cap.read())).toMatchObject({ moves: [], movesUnreadable: [{ key: MOVES, raw: '{"id":"x"}', reason: 'invalid' }] });
  expect(screen.getByText(t('activity.exportUnreadable', { n: '1' }))).toBeTruthy();
});

test('N1 with the controller loaded: the same warning and the same rows in the file, and a clean store has neither', async () => {
  const m = mountApp({ storage: unreadableStorage() }); await openActivity(m);
  await act(async () => { await flush(); });
  expect(screen.getByText(t('activity.unreadable', { n: '2' }))).toBeTruthy();
  const cap = captureExport(), user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: t('activity.export') }));
  const backup = await cap.read();
  expect(backup.moves).toHaveLength(1); expect(backup.movesUnreadable).toHaveLength(2);
  cleanup();
  const clean = mountApp({ storage: storageWithMove() }); await openActivity(clean);
  await act(async () => { await flush(); });
  expect(screen.queryByText(/cannot read/)).toBeNull();
  const cap2 = captureExport();
  await user.click(screen.getByRole('button', { name: t('activity.export') }));
  const file = await cap2.read();
  expect('movesUnreadable' in file || 'journeysUnreadable' in file || 'activityUnreadable' in file).toBe(false);
});

test('N2: with no connection the page says it is connecting, not that move history is loading', async () => {
  vi.spyOn(loaders, 'controller').mockImplementation(() => new Promise(() => {}));
  const m = mountApp({ storage: storageWithMove(), connect: () => new Promise(() => {}) });
  await act(async () => { await m.router.navigate('/activity'); await flush(); });
  await screen.findByRole('heading', { name: t('nav.activity') });
  expect(screen.queryByText(t('activity.movesLoading'))).toBeNull();
  expect(screen.getByText(t('activity.movesConnecting'))).toBeTruthy();
});

test('N1 after the chunk failed: the failure line still says Export includes the saved moves, and the count is shown', async () => {
  vi.spyOn(loaders, 'controller').mockImplementation(() => Promise.reject(new Error('Failed to fetch dynamically imported module')));
  const m = mountApp({ storage: unreadableStorage() }); await openActivity(m);
  expect((await screen.findByText(t('activity.movesLoadFailed'))).closest('.note-error')).toBeTruthy();
  expect(screen.getByText(t('activity.unreadable', { n: '2' }))).toBeTruthy();
});

// Review S5 M1: a file with more moves than this browser has room for adds what fits, drops nothing
// already here, and says how many moves were not imported and why.
test('an import past the move cap says how many moves were not imported, and every saved move stays', async () => {
  const storage = memoryStorage(), finished = { ...savedMove, state: 'delivered' };
  storage.setItem(MOVES, JSON.stringify(Array.from({ length: 499 }, (_, i) => ({ ...finished, id: `own${i}`, created: 10_000 - i }))));
  const m = mountApp({ storage }); await openActivity(m);
  await act(async () => { await flush(); });
  const user = userEvent.setup();
  await user.upload(screen.getByLabelText(t('activity.import')), new File([bundle([1, 2, 3].map((i) => ({ ...finished, id: `file${i}`, created: i })))], 'a.json', { type: 'application/json' }));
  await act(async () => { await flush(); });
  const status = screen.getByRole('status', { name: t('activity.importStatus') });
  expect(status.textContent).toContain(t('activity.imported', { added: '1', skipped: '2' }));
  expect(status.textContent).toContain(t('activity.importMovesFull', { n: '2' }));
  const kept = JSON.parse(storage.getItem(MOVES)!) as { id: string }[];
  expect(kept).toHaveLength(500); expect(kept.filter((r) => r.id.startsWith('own'))).toHaveLength(499);
  expect(kept.some((r) => r.id === 'file3')).toBe(true);
});
