// The rollback floor of the signed status file, shared by every tab and process of a browser (DECISIONS 266): one
// IndexedDB record per network, read, compared and written in one read-write transaction. IndexedDB runs the
// read-write transactions on one store one at a time across tabs and processes. localStorage has no such lock.

type Decision = { write: string | null };

/** The stored floor: one record per network, the text of the signed file that set it. */
export interface FloorStore {
  /**
   * Reads the network's record and passes it to `decide` inside one read-write transaction. `decide` runs at once,
   * with no await, and its `write`, when not null, replaces the record in that transaction, so no other tab or
   * process reads or writes the record in between. Resolves with what `decide` returned once the transaction has
   * committed, and rejects, with nothing written, when it aborts or fails.
   */
  update<T extends Decision>(network: string, decide: (stored: string | null) => T): Promise<T>;
}

const DB = 'polkapool-status', STORE = 'floor';

/** A new connection. A new database gets its one store. A format change takes a new database name, never a new
 * version, so an open connection never blocks another tab's open. */
function connect(idb: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = idb.open(DB, 1);
    open.onupgradeneeded = () => { open.result.createObjectStore(STORE); };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

function commit<T extends Decision>(db: IDBDatabase, network: string, decide: (stored: string | null) => T): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite'), store = tx.objectStore(STORE), read = store.get(network);
    let out: T;
    read.onsuccess = () => {
      try {
        out = decide(typeof read.result === 'string' ? read.result : null);
        if (out.write !== null) store.put(out.write, network);
      } catch { tx.abort(); }
    };
    tx.oncomplete = () => resolve(out);
    tx.onabort = () => reject(new Error('the status floor transaction did not commit'));
  });
}

/**
 * The browser's floor store. Rejects when the browser has no IndexedDB or cannot open it: the client then keeps the
 * floor in its memory and the localStorage copy, as with no storage before, the first-visit risk DECISIONS 262
 * accepts. Each update opens its own connection and closes it after the transaction, so a connection the browser
 * dropped, in a tab long in the background, is never used again.
 */
export async function openFloorStore(idb: IDBFactory | undefined): Promise<FloorStore> {
  if (!idb) throw new Error('no IndexedDB');
  (await connect(idb)).close();
  return {
    async update<T extends Decision>(network: string, decide: (stored: string | null) => T): Promise<T> {
      const db = await connect(idb);
      try { return await commit(db, network, decide); } finally { db.close(); }
    },
  };
}
