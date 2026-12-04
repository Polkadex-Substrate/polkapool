// DECISIONS 266: the status floor in IndexedDB, through fake-indexeddb, an implementation of the IndexedDB spec that
// runs read-write transactions on one store one at a time across connections, as a browser does across tabs. The time
// limits run on fake timers, so no test depends on real milliseconds (review of #143). fake-indexeddb does its own
// work with setImmediate, which stays real.
import { afterEach, expect, test, vi } from 'vitest';
import { IDBFactory as FakeIDBFactory } from 'fake-indexeddb';
import { FLOOR_LIMIT_MS, indexedDbFloor, type FloorStore } from '../../src/chain/statusFloor.ts';

const NET = 'polkadex-testnet';
const fresh = () => new FakeIDBFactory() as unknown as IDBFactory;
const floor = (idb: IDBFactory) => indexedDbFloor(() => idb);
const keep = (write: string | null) => (stored: string | null) => ({ stored, write });
const read = async (store: FloorStore, network = NET) => (await store.update(network, keep(null))).stored;
const opened = (idb: IDBFactory, version: number) => new Promise<IDBDatabase>((resolve, reject) => {
  const r = idb.open('polkapool-status', version); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
});
const fakeTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
afterEach(() => { vi.useRealTimers(); });

/** What a promise settled with, and whether it has. */
function settled(p: Promise<unknown>) {
  const s: { done: boolean; value: unknown } = { done: false, value: undefined };
  p.then((v) => { Object.assign(s, { done: true, value: v }); }, (e: unknown) => { Object.assign(s, { done: true, value: e }); });
  return s;
}
/** A stand-in IndexedDB whose open answers only when `answer()` is called, and whose transaction never settles and
 * cannot be aborted, like one stuck in its commit. */
function stuck() {
  const db = { transaction: () => ({ objectStore: () => ({ get: () => ({}) }), abort: () => { throw new Error('committing'); } }), close: vi.fn() };
  const opens: IDBOpenDBRequest[] = [];
  const idb = { open: () => { const r = { result: db } as unknown as IDBOpenDBRequest; opens.push(r); return r; } } as unknown as IDBFactory;
  return { idb, db, answer: () => opens[0]?.onsuccess?.(new Event('success')) };
}

test('no IndexedDB, one that throws, an open that throws or a database it cannot open fails the update, with nothing decided', async () => {
  const decide = vi.fn(keep('a'));
  const gets = [() => undefined, () => { throw new Error('SecurityError'); }, () => ({ open: () => { throw new Error('denied'); } }) as unknown as IDBFactory];
  for (const get of gets) await expect(indexedDbFloor(get).update(NET, decide)).rejects.toThrow('no IndexedDB');
  const idb = fresh(); (await opened(idb, 2)).close();
  await expect(floor(idb).update(NET, decide)).rejects.toThrow('could not be opened: VersionError');
  expect(decide).not.toHaveBeenCalled();
});
test('one record per network: decide reads it, and its write is there for the next transaction once this one commits', async () => {
  const store = floor(fresh());
  expect(await store.update(NET, keep('a'))).toEqual({ stored: null, write: 'a' });
  expect(await store.update(NET, keep(null))).toEqual({ stored: 'a', write: null });
  expect(await read(store, 'polkadex')).toBeNull();
  await store.update(NET, keep('b'));
  expect([await read(store), await read(floor(fresh()))]).toEqual(['b', null]);
});
test('a decide that throws aborts the transaction: the update rejects and nothing is written', async () => {
  const store = floor(fresh());
  await store.update(NET, keep('a'));
  await expect(store.update(NET, () => { throw new Error('bad file'); })).rejects.toThrow('did not commit');
  expect(await read(store)).toBe('a');
});
test('two tabs with their own connections: each read, compare and write is one transaction, so no write is lost', async () => {
  const idb = fresh(), tabs = [floor(idb), floor(idb)];
  const bump = (stored: string | null) => ({ write: String(Number(stored ?? '0') + 1) });
  await Promise.all(Array.from({ length: 20 }, (_, i) => tabs[i % 2]!.update(NET, bump)));
  expect(await read(tabs[0]!)).toBe('20');
});

// Reviewer on #143: an open or a transaction that never settles must not hold a read forever. Each gets
// FLOOR_LIMIT_MS, the update fails then and not before, and nothing decides or writes late.
test('each open and each transaction gets five seconds', () => { expect(FLOOR_LIMIT_MS).toBe(5_000); });
test('an open that never answers fails the update at FLOOR_LIMIT_MS and not before, and one that answers later is closed at once', async () => {
  fakeTimers();
  const s = stuck(), decide = vi.fn(keep('a')), update = settled(floor(s.idb).update(NET, decide));
  await vi.advanceTimersByTimeAsync(FLOOR_LIMIT_MS - 1); expect(update.done).toBe(false);
  await vi.advanceTimersByTimeAsync(1); expect(String(update.value)).toContain('did not open in time');
  s.answer(); expect(s.db.close).toHaveBeenCalledTimes(1); expect(decide).not.toHaveBeenCalled();
});
test('a transaction that never settles fails the update at FLOOR_LIMIT_MS and not before, even when it can no longer be aborted, and its connection is closed', async () => {
  fakeTimers();
  const s = stuck(), update = settled(floor(s.idb).update(NET, keep('a')));
  s.answer(); await vi.advanceTimersByTimeAsync(FLOOR_LIMIT_MS - 1); expect(update.done).toBe(false);
  await vi.advanceTimersByTimeAsync(1); expect(String(update.value)).toContain('ran out of time'); expect(s.db.close).toHaveBeenCalledTimes(1);
});
test('a transaction still waiting behind another at FLOOR_LIMIT_MS is aborted: it never decides or writes, even once the store is free', async () => {
  const idb = fresh(), opens: IDBOpenDBRequest[] = [];
  const store = indexedDbFloor(() => ({ open: (name: string, version: number) => { const r = idb.open(name, version); opens.push(r); return r; } }) as unknown as IDBFactory);
  await store.update(NET, keep('a'));
  const db = await opened(idb, 1), tx = db.transaction('floor', 'readwrite'); let busy = true;
  const spin = () => { if (busy) tx.objectStore('floor').get(NET).onsuccess = spin; }; spin();
  fakeTimers();
  const decide = vi.fn(keep('late')), update = settled(store.update(NET, decide));
  while (opens[1]?.readyState !== 'done') await new Promise<void>((resolve) => { setImmediate(() => resolve()); });
  await vi.advanceTimersByTimeAsync(FLOOR_LIMIT_MS); expect(String(update.value)).toContain('ran out of time');
  busy = false; await new Promise((resolve) => { tx.oncomplete = resolve; }); db.close();
  expect(decide).not.toHaveBeenCalled(); expect(await read(floor(idb))).toBe('a');
});
