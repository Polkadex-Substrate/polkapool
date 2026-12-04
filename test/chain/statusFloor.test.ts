// DECISIONS 266: the status floor in IndexedDB, through fake-indexeddb, an implementation of the IndexedDB spec that
// runs read-write transactions on one store one at a time across connections, as a browser does across tabs.
import { expect, test } from 'vitest';
import { IDBFactory as FakeIDBFactory } from 'fake-indexeddb';
import { openFloorStore, type FloorStore } from '../../src/chain/statusFloor.ts';

const fresh = () => new FakeIDBFactory() as unknown as IDBFactory;
const keep = (write: string | null) => (stored: string | null) => ({ stored, write });
const read = async (store: FloorStore, network = 'polkadex-testnet') => (await store.update(network, keep(null))).stored;

test('a browser with no IndexedDB, or one that cannot open it, gets no store: the client keeps the floor in memory', async () => {
  await expect(openFloorStore(undefined)).rejects.toThrow('no IndexedDB');
  const idb = fresh();
  await new Promise<void>((resolve, reject) => { const r = idb.open('polkapool-status', 2); r.onsuccess = () => { r.result.close(); resolve(); }; r.onerror = () => reject(r.error); });
  await expect(openFloorStore(idb)).rejects.toMatchObject({ name: 'VersionError' });
});
test('one record per network: decide reads it, and its write is there for the next transaction once this one commits', async () => {
  const store = await openFloorStore(fresh());
  expect(await store.update('polkadex-testnet', keep('a'))).toEqual({ stored: null, write: 'a' });
  expect(await store.update('polkadex-testnet', keep(null))).toEqual({ stored: 'a', write: null });
  expect(await read(store, 'polkadex')).toBeNull();
  await store.update('polkadex-testnet', keep('b'));
  expect([await read(store), await read(await openFloorStore(fresh()))]).toEqual(['b', null]);
});
test('a decide that throws aborts the transaction: the update rejects and nothing is written', async () => {
  const store = await openFloorStore(fresh());
  await store.update('polkadex-testnet', keep('a'));
  await expect(store.update('polkadex-testnet', () => { throw new Error('bad file'); })).rejects.toThrow('did not commit');
  expect(await read(store)).toBe('a');
});
test('two tabs with their own connections: each read, compare and write is one transaction, so no write is lost', async () => {
  const idb = fresh(), tabs = [await openFloorStore(idb), await openFloorStore(idb)];
  const bump = (stored: string | null) => ({ write: String(Number(stored ?? '0') + 1) });
  await Promise.all(Array.from({ length: 20 }, (_, i) => tabs[i % 2]!.update('polkadex-testnet', bump)));
  expect(await read(tabs[0]!)).toBe('20');
});
