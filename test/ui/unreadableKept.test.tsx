// @vitest-environment happy-dom
// Review "N1 fix check 2026-11-04" (High, since 34be32b): a saved move, swap
// checkpoint (journey) or Activity row this build cannot read was deleted by
// the first save, and the first automatic poll after a reload is a save. Such
// a row can be a person's only local proof for recovering a stuck transfer.
// Rule now: an unreadable row is never deleted. Before any save can run it is
// copied verbatim (the stored text, its storage key, why it was refused and
// when it was first seen) to polkapool:v2:<network>:unreadable; Activity says
// how many there are, Export carries them as they are and Import takes them
// back without loss. When that copy cannot be written (full storage), the
// store it came from is not written at all and the page says so.
import { IMPORT_MAX_ROWS } from '../../src/core/storage/unreadable.ts';
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../src/copy/en.ts';
import { waitForActivityPage } from '../helpers/activityPage.ts';
import { pageLoaders } from '../../src/ui/pageLoaders.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { MoveController } from '../../src/features/bridge/controller.ts';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { flush, memoryStorage, TX_HASH } from '../helpers/fakeSession.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { ALICE, BOB, CONTRACT, ETH, moveSetup } from '../helpers/moveSetup.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const MOVES = 'polkapool:v2:polkadex-testnet:moves';
const JOURNEY = 'polkapool:v1:polkadex-testnet:journey';
const ACTIVITY = 'polkapool:v1:polkadex-testnet:activity';
const UNREADABLE = 'polkapool:v2:polkadex-testnet:unreadable';

const savedMove = {
  id: 'record1', network: TESTNET.genesisHash, form: { direction: 'out', asset: 'USDT', text: '1', recipient: ETH },
  sender: ALICE, recipient: ETH, amount: '1000000', received: '999900',
  route: { asset: 'USDT', assetId: '777001', contract: CONTRACT, localDecimals: 6, evmDecimals: 6, tokenFee: '100', collector: BOB, spec: 394 },
  created: 1000, firstBlock: 10, hash: TX_HASH, commitment: null, callHex: '0x4800', approval: false, evmTx: null, state: 'source', sell: null,
};
// Written by hand, not by JSON.stringify, so "verbatim" is tested on the exact characters stored.
const NEWER = '{ "id": "from-newer-build",  "state": "settled-v9", "big": 12345678901234567890 }';
const FUTURE = JSON.stringify({ ...savedMove, id: 'record9', state: 'refunded', v: 3 });
const OTHER_CHAIN = JSON.stringify({ ...savedMove, id: 'record8', network: `0x${'99'.repeat(32)}` });
const storeText = `[${JSON.stringify(savedMove)}, ${NEWER},\n  "junk", ${FUTURE}, ${OTHER_CHAIN}]`;

type Entry = { key: string; raw: string; reason: string; firstSeen: number };
const kept = (s: { getItem(k: string): string | null }): Entry[] => JSON.parse(s.getItem(UNREADABLE) ?? '[]');

function storageWithUnreadable() {
  const storage = memoryStorage(); storage.setItem(MOVES, storeText);
  return storage;
}

test('reload with unreadable move rows: the first automatic poll saves, and every unreadable row is still there verbatim', async () => {
  const f = moveSetup({ storage: storageWithUnreadable() });
  await flush();
  expect(f.chain.source).toHaveBeenCalled(); // the poll ran and saved the readable move
  expect(JSON.parse(f.storage.getItem(MOVES)!)).toHaveLength(1);
  const rows = kept(f.storage);
  expect(rows.map((r) => r.raw)).toEqual([NEWER, '"junk"', FUTURE, OTHER_CHAIN]);
  expect(rows.map((r) => r.reason)).toEqual(['invalid', 'invalid', 'invalid', 'otherChain']);
  expect(rows.every((r) => r.key === MOVES && r.firstSeen === 1000)).toBe(true);
  f.timers.runAll(); await flush(); f.c.stop();
  // A later visit reads a clean store and keeps what was set aside; nothing is added twice.
  const again = moveSetup({ storage: f.storage }); await flush(); again.c.stop();
  expect(kept(f.storage)).toHaveLength(4);
});

test('a whole store that no longer parses is kept as one row, exactly as stored, before the first save', async () => {
  const storage = memoryStorage(); const text = `${JSON.stringify([savedMove, { ...savedMove, id: 'record2' }])}x`;
  storage.setItem(MOVES, text);
  const f = moveSetup({ storage }); await flush();
  f.c.importHistory(JSON.stringify([{ ...savedMove, id: 'record3' }]));
  expect(kept(storage)).toEqual([{ key: MOVES, raw: text, reason: 'notJson', firstSeen: 1000 }]);
  f.c.stop();
});

test('an unreadable journey (swap checkpoint) is kept verbatim before the next journey save overwrites its key', async () => {
  const storage = memoryStorage(); const journey = '{"network":"0xfeed","checkpoint":{"id":"from-a-newer-build"},"form":{}}';
  storage.setItem(JOURNEY, journey);
  const f = moveSetup({ storage });
  f.c.setForm({ direction: 'out' }); f.c.setWorkspace({ stage: 'localOut', outAsset: 'USDT' });
  vi.spyOn(f.deps.session, 'describe').mockReturnValue({ callHex: '0x2e00', section: 'assetConversion', method: 'swap', args: {} });
  f.c.observeSwap({ head: null, tx: { staged: true, from: 'PDEX', to: 'USDT', plan: {}, record: { id: 'local1', account: ALICE, legs: [{ txHash: TX_HASH }] } } } as never);
  expect(JSON.parse(storage.getItem(JOURNEY)!).checkpoint.id).toBe('local1');
  expect(kept(storage)).toEqual([{ key: JOURNEY, raw: journey, reason: 'otherChain', firstSeen: 1000 }]);
  f.c.stop();
});

test('quota error while setting rows aside: it is shown, and neither the moves nor the journey key is written over', async () => {
  const storage = storageWithUnreadable(); storage.setItem(JOURNEY, 'junk');
  const real = storage.setItem.bind(storage);
  vi.spyOn(storage, 'setItem').mockImplementation((k: string, v: string) => { if (k === UNREADABLE) throw new Error('QuotaExceededError'); real(k, v); });
  const f = moveSetup({ storage });
  await flush();
  // The error line says it at start; unreadableKept keeps saying it after other errors replace that line.
  expect(new MoveController({ ...f.deps, storage }).getSnapshot()).toMatchObject({ unreadableKept: false, error: 'move.unreadableNotKept' });
  expect(f.c.getSnapshot().unreadableKept).toBe(false);
  expect(storage.getItem(MOVES)).toBe(storeText);
  expect(f.c.importHistory(JSON.stringify([{ ...savedMove, id: 'record3' }])).saved).toBe(false);
  expect(storage.getItem(MOVES)).toBe(storeText);
  f.c.setForm({ direction: 'out' }); f.c.setWorkspace({ stage: 'localOut', outAsset: 'USDT' });
  vi.spyOn(f.deps.session, 'describe').mockReturnValue({ callHex: '0x2e00', section: 'assetConversion', method: 'swap', args: {} });
  f.c.observeSwap({ head: null, tx: { staged: true, from: 'PDEX', to: 'USDT', plan: {}, record: { id: 'local1', account: ALICE, legs: [{ txHash: TX_HASH }] } } } as never);
  expect(storage.getItem(JOURNEY)).toBe('junk');
  expect(f.c.getSnapshot().saved).toBe(false);
  f.c.stop();
  // Storage that cannot even be read for the copy is the same failure, not a silent pass.
  const denied = storageWithUnreadable(); const read = denied.getItem.bind(denied);
  vi.spyOn(denied, 'getItem').mockImplementation((k: string) => { if (k === UNREADABLE) throw new Error('denied'); return read(k); });
  expect(new MoveController({ ...f.deps, storage: denied }).getSnapshot().unreadableKept).toBe(false);
});

const swapRow = {
  v: 1, id: '0000000abeef', network: 'polkadex-testnet', account: ALICE, kind: 'swap', createdMs: 5, updatedMs: 5, state: 'finalized',
  legs: [{ chain: 'polkadex', kind: 'swap', state: 'finalized', txHash: TX_HASH, sentBlock: 40 }],
  amounts: { in: '10000000000000', out: '1786584', outMin: '1777652' }, pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' },
  appCommit: 'abc1234', supportCode: TX_HASH.slice(0, 10),
};

test('the Activity list keeps its unreadable rows the same way, and refuses to write when they could not be set aside', () => {
  const storage = memoryStorage(); const odd = '{"v":2,"id":"from-a-newer-build"}';
  storage.setItem(ACTIVITY, `[${JSON.stringify(swapRow)},${odd}]`);
  const a = new ActivityStore(storage, 'polkadex-testnet', () => 7);
  a.upsert({ ...swapRow, id: '0000000abeee' } as never);
  expect(JSON.parse(storage.getItem(ACTIVITY)!)).toHaveLength(2);
  expect(kept(storage)).toEqual([{ key: ACTIVITY, raw: odd, reason: 'invalid', firstSeen: 7 }]);
  const full = memoryStorage(); const before = `[${odd}]`; full.setItem(ACTIVITY, before);
  const real = full.setItem.bind(full);
  vi.spyOn(full, 'setItem').mockImplementation((k: string, v: string) => { if (k === UNREADABLE) throw new Error('QuotaExceededError'); real(k, v); });
  const b = new ActivityStore(full, 'polkadex-testnet', () => 7);
  expect(b.unreadableKept).toBe(false);
  expect(b.upsert(swapRow as never)).toBe(false);
  expect(full.getItem(ACTIVITY)).toBe(before);
});

/** Captures the backup Export writes. */
function captureExport() {
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  let blob: Blob | null = null;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blob = b as Blob; return 'blob:test'; });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  return { read: async () => (blob ? JSON.parse(await (blob as Blob).text()) : null) };
}

async function openActivity(m: ReturnType<typeof mountApp>): Promise<void> {
  await settle(m);
  await act(async () => { await m.router.navigate('/activity'); await flush(); });
  await waitForActivityPage();
}

test('the Activity check waits for the page even when the loading heading already matches', async () => {
  const load = pageLoaders.activity;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(pageLoaders, 'activity').mockImplementationOnce(async () => { await held; return load(); });
  const m = mountApp({ storage: storageWithUnreadable() });
  await settle(m);
  await act(async () => { await m.router.navigate('/activity'); await flush(); });
  expect(screen.getByText(t('page.loading', { page: t('nav.activity') }))).toBeTruthy();
  let ready = false;
  const opened = waitForActivityPage().then(() => { ready = true; });
  await flush();
  const premature = ready;
  release();
  await opened;
  expect(premature).toBe(false);
  expect(screen.getByLabelText(t('activity.import'))).toBeTruthy();
});

test('Activity counts the rows set aside after the poll and on a later visit, Export carries them raw, and Import takes them back without loss', async () => {
  const storage = storageWithUnreadable(); storage.setItem(JOURNEY, 'junk');
  const m = mountApp({ storage }); await openActivity(m);
  await act(async () => { await flush(); m.timers.runAll(); await flush(); });
  expect(JSON.parse(storage.getItem(MOVES)!)).toHaveLength(1);
  expect(screen.getByText(t('activity.unreadable', { n: '5' }))).toBeTruthy();
  expect(screen.queryByText(t('activity.movesLoading'))).toBeNull();
  const cap = captureExport(), user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: t('activity.export') }));
  const backup = await cap.read();
  expect(backup.moves).toHaveLength(1);
  expect(backup.movesUnreadable.map((r: Entry) => r.raw)).toEqual([NEWER, '"junk"', FUTURE, OTHER_CHAIN]);
  expect(backup.journeysUnreadable).toEqual([{ key: JOURNEY, raw: 'junk', reason: 'notJson', firstSeen: 1000 }]);
  expect('movesLeftOut' in backup).toBe(false);
  expect(screen.getByText(t('activity.exportUnreadable', { n: '5' }))).toBeTruthy();
  cleanup();
  // A later visit: the moves key is clean now, the count stays.
  const later = mountApp({ storage }); await openActivity(later); await act(async () => { await flush(); });
  expect(screen.getByText(t('activity.unreadable', { n: '5' }))).toBeTruthy();
  cleanup();
  // Import into an empty browser, then export again: the same rows, nothing lost or doubled.
  const fresh = memoryStorage();
  const other = mountApp({ storage: fresh }); await openActivity(other); await act(async () => { await flush(); });
  const file = JSON.stringify(backup);
  await user.upload(screen.getByLabelText(t('activity.import')), new File([file], 'a.json', { type: 'application/json' }));
  await act(async () => { await flush(); });
  await user.upload(screen.getByLabelText(t('activity.import')), new File([file], 'a.json', { type: 'application/json' }));
  await act(async () => { await flush(); });
  expect(kept(fresh)).toEqual([...backup.movesUnreadable, ...backup.journeysUnreadable]);
  expect(screen.getByText(t('activity.unreadable', { n: '5' }))).toBeTruthy();
  const cap2 = captureExport();
  await user.click(screen.getByRole('button', { name: t('activity.export') }));
  const second = await cap2.read();
  expect(second.movesUnreadable).toEqual(backup.movesUnreadable);
  expect(second.journeysUnreadable).toEqual(backup.journeysUnreadable);
});

test('before the Move chunk arrives, Activity already counts and exports the unreadable rows raw, and says the export is complete', async () => {
  const { loaders } = await import('../../src/features/bridge/loaders.ts');
  vi.spyOn(loaders, 'controller').mockImplementation(() => new Promise(() => {}));
  const m = mountApp({ storage: storageWithUnreadable() }); await openActivity(m);
  expect(screen.getByText(t('activity.unreadable', { n: '4' }))).toBeTruthy();
  expect(screen.getByText(t('activity.movesLoading'))).toBeTruthy();
  const cap = captureExport(), user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: t('activity.export') }));
  const backup = await cap.read();
  expect(backup.moves).toHaveLength(1);
  expect(backup.movesUnreadable.map((r: Entry) => r.raw)).toEqual([NEWER, '"junk"', FUTURE, OTHER_CHAIN]);
});

test('the page says so when rows could not be set aside', async () => {
  const storage = storageWithUnreadable(); const real = storage.setItem.bind(storage);
  vi.spyOn(storage, 'setItem').mockImplementation((k: string, v: string) => { if (k === UNREADABLE) throw new Error('QuotaExceededError'); real(k, v); });
  const m = mountApp({ storage }); await openActivity(m); await act(async () => { await flush(); });
  expect(screen.getByText(t('activity.unreadableNotKept'))).toBeTruthy();
  expect(storage.getItem(MOVES)).toBe(storeText);
  // The Move screen says it too, for as long as it holds.
  await act(async () => { await m.router.navigate('/'); await flush(); });
  await userEvent.setup().click(screen.getByRole('button', { name: t('move.across') }));
  expect(await screen.findByText(t('move.unreadableNotKept'))).toBeTruthy();
});

test('a whole Activity store that is damaged or not a list is kept as one row, stamped with the clock when none is given', () => {
  for (const [text, reason] of [['[{"v":1', 'notJson'], ['{"v":1}', 'invalid']] as const) {
    const storage = memoryStorage(); storage.setItem(ACTIVITY, text);
    const a = new ActivityStore(storage, 'polkadex-testnet');
    expect(a.unreadableOnLoad).toEqual([{ key: ACTIVITY, raw: text, reason }]);
    const [row] = kept(storage);
    expect(row).toMatchObject({ key: ACTIVITY, raw: text, reason });
    expect(row!.firstSeen).toBeGreaterThan(0);
  }
});

test('Import says so when the rows a file carries cannot be kept, and the file is still imported', async () => {
  const storage = memoryStorage(); const real = storage.setItem.bind(storage);
  vi.spyOn(storage, 'setItem').mockImplementation((k: string, v: string) => { if (k === UNREADABLE) throw new Error('QuotaExceededError'); real(k, v); });
  const m = mountApp({ storage }); await openActivity(m); await act(async () => { await flush(); });
  const file = JSON.stringify({ v: 2, network: TESTNET.id, activity: [], moves: [savedMove], movesUnreadable: [{ key: MOVES, raw: NEWER, reason: 'invalid', firstSeen: 3 }] });
  await userEvent.setup().upload(screen.getByLabelText(t('activity.import')), new File([file], 'a.json', { type: 'application/json' }));
  await act(async () => { await flush(); });
  expect(screen.getByText(t('activity.importUnreadableFailed'))).toBeTruthy();
  expect(screen.getByText(t('activity.imported', { added: '1', skipped: '1' }))).toBeTruthy();
  expect(storage.getItem(UNREADABLE)).toBeNull();
});

test('Import over the cap says how many of the file\'s set-aside rows were not kept, keeps the ones already held, and still imports the file', async () => {
  const storage = memoryStorage();
  const held = Array.from({ length: IMPORT_MAX_ROWS }, (_, i) => ({ key: MOVES, raw: `own${i}`, reason: 'invalid', firstSeen: 1 }));
  storage.setItem(UNREADABLE, JSON.stringify(held));
  const m = mountApp({ storage }); await openActivity(m); await act(async () => { await flush(); });
  const file = JSON.stringify({ v: 2, network: TESTNET.id, activity: [], moves: [savedMove], movesUnreadable: [{ key: MOVES, raw: NEWER, reason: 'invalid', firstSeen: 3 }, { key: MOVES, raw: `${NEWER} `, reason: 'invalid', firstSeen: 3 }] });
  await userEvent.setup().upload(screen.getByLabelText(t('activity.import')), new File([file], 'a.json', { type: 'application/json' }));
  await act(async () => { await flush(); });
  expect(screen.getByText(t('activity.importUnreadableCapped', { n: '2' }))).toBeTruthy();
  expect(screen.getByText(t('activity.imported', { added: '1', skipped: '2' }))).toBeTruthy();
  expect(JSON.parse(storage.getItem(UNREADABLE)!)).toEqual(held);
});
