// DECISIONS 266: the status floor in IndexedDB, through fake-indexeddb, an implementation of the IndexedDB spec that
// runs read-write transactions on one store one at a time across connections, as a browser does across tabs.
import { expect, test, vi } from 'vitest';
import { IDBFactory as FakeIDBFactory } from 'fake-indexeddb';
import { FLOOR_LIMIT_MS, FloorUnavailable, indexedDbFloor, type FloorStore } from '../../src/chain/statusFloor.ts';

const NET = 'polkadex-testnet';
const fresh = () => new FakeIDBFactory() as unknown as IDBFactory;
const floor = (idb: IDBFactory, limitMs?: number) => indexedDbFloor(() => idb, limitMs);
const keep = (write: string | null) => (stored: string | null) => ({ stored, write });
const read = async (store: FloorStore, network = NET) => (await store.update(network, keep(null))).stored;
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const opened = (idb: IDBFactory, version: number) => new Promise<IDBDatabase>((resolve, reject) => {
  const r = idb.open('polkapool-status', version); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
});

/** A stand-in IndexedDB. Its open succeeds after `openMs` ms, or never when null, and its transaction never settles
 * and cannot be aborted, like one stuck in its commit. */
function stuck(openMs: number | null) {
  const db = { transaction: () => ({ objectStore: () => ({ get: () => ({}) }), abort: () => { throw new Error('committing'); } }), close: vi.fn() };
  const idb = { open: () => {
    const r = { result: db } as unknown as IDBOpenDBRequest;
    if (openMs !== null) setTimeout(() => r.onsuccess?.(new Event('success')), openMs);
    return r;
  } } as unknown as IDBFactory;
  return { idb, db };
}

test('no IndexedDB, one that throws, or one that cannot be opened is unavailable, and that read keeps its floor in memory', async () => {
  const gets = [() => undefined, () => { throw new Error('SecurityError'); }, () => ({ open: () => { throw new Error('denied'); } }) as unknown as IDBFactory];
  for (const get of gets) await expect(indexedDbFloor(get).update(NET, keep('a'))).rejects.toBeInstanceOf(FloorUnavailable);
  const idb = fresh(); (await opened(idb, 2)).close();
  await expect(floor(idb).update(NET, keep('a'))).rejects.toBeInstanceOf(FloorUnavailable);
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

// Reviewer must-fix on #143: an open or a transaction that never settles must not hold a read forever. Each has
// FLOOR_LIMIT_MS, a failure in time is not "unavailable" (the read fails closed), and nothing settles late.
test('each open and each transaction has five seconds by default', () => { expect(FLOOR_LIMIT_MS).toBe(5_000); });
test('an open that never answers fails in time, as a failure and not as unavailable, and one that answers late is closed at once', async () => {
  const failure = await floor(stuck(null).idb, 20).update(NET, keep('a')).catch((e: unknown) => e);
  expect(failure).toBeInstanceOf(Error); expect(failure).not.toBeInstanceOf(FloorUnavailable); expect(String(failure)).toContain('did not open in time');
  const late = stuck(60), decide = vi.fn(keep('a'));
  await expect(floor(late.idb, 20).update(NET, decide)).rejects.toThrow('did not open in time');
  await later(90); expect(late.db.close).toHaveBeenCalledTimes(1); expect(decide).not.toHaveBeenCalled();
});
test('a transaction that never settles fails in time, even when it can no longer be aborted, and its connection is closed', async () => {
  const s = stuck(0);
  await expect(floor(s.idb, 20).update(NET, keep('a'))).rejects.toThrow('ran out of time');
  expect(s.db.close).toHaveBeenCalledTimes(1);
});
test('a transaction that waits past its limit behind another is aborted: it never decides or writes, even once the store is free', async () => {
  const idb = fresh(), store = floor(idb, 30); await store.update(NET, keep('a'));
  const db = await opened(idb, 1), tx = db.transaction('floor', 'readwrite'); let busy = true;
  const spin = () => { if (busy) tx.objectStore('floor').get(NET).onsuccess = spin; }; spin();
  const decide = vi.fn(keep('late'));
  await expect(store.update(NET, decide)).rejects.toThrow('ran out of time');
  busy = false; await new Promise((resolve) => { tx.oncomplete = resolve; }); db.close();
  expect(decide).not.toHaveBeenCalled(); expect(await read(store)).toBe('a');
});
