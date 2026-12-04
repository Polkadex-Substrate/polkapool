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
   * committed. Rejects, with nothing written, when it aborts, fails or runs out of time, and with FloorUnavailable
   * when there is no IndexedDB to open.
   */
  update<T extends Decision>(network: string, decide: (stored: string | null) => T): Promise<T>;
}

/** The browser has no IndexedDB, or it refused to open the database. The read that met this keeps the floor in the
 * tab's memory and the localStorage copy, and the next read tries IndexedDB again. */
export class FloorUnavailable extends Error {}

/** How long the open, and then the transaction, may take before the read fails closed (review of #143). */
export const FLOOR_LIMIT_MS = 5_000;

const DB = 'polkapool-status', STORE = 'floor';

function request(idb: () => IDBFactory | undefined): IDBOpenDBRequest | null {
  try { return idb()?.open(DB, 1) ?? null; } catch { return null; }
}

/** A new connection. A new database gets its one store. A format change takes a new database name, never a new
 * version, so an open connection never blocks another tab's open. An open that answers after its time is closed. */
function connect(idb: () => IDBFactory | undefined, limitMs: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = request(idb);
    if (!open) { reject(new FloorUnavailable('no IndexedDB')); return; }
    const timer = setTimeout(() => {
      reject(new Error('the status floor did not open in time'));
      open.onsuccess = () => { open.result.close(); };
    }, limitMs);
    open.onupgradeneeded = () => { open.result.createObjectStore(STORE); };
    open.onsuccess = () => { clearTimeout(timer); resolve(open.result); };
    open.onerror = () => { clearTimeout(timer); reject(new FloorUnavailable(String(open.error))); };
  });
}

/** One read-write transaction. One that has not committed in time is aborted, so it never decides or writes late,
 * and one already committing when its time runs out ends as it would have, with the read already failed. */
function commit<T extends Decision>(db: IDBDatabase, network: string, decide: (stored: string | null) => T, limitMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite'), store = tx.objectStore(STORE), read = store.get(network);
    const stop = () => { try { tx.abort(); } catch { /* already committing */ } };
    const timer = setTimeout(() => { reject(new Error('the status floor transaction ran out of time')); stop(); }, limitMs);
    let out: T;
    read.onsuccess = () => {
      try {
        out = decide(typeof read.result === 'string' ? read.result : null);
        if (out.write !== null) store.put(out.write, network);
      } catch { stop(); }
    };
    tx.oncomplete = () => { clearTimeout(timer); resolve(out); };
    tx.onabort = () => { clearTimeout(timer); reject(new Error('the status floor transaction did not commit')); };
  });
}

/**
 * The browser's floor store. Each update opens its own connection and closes it after the transaction, so a
 * connection the browser dropped, in a tab long in the background, is never used again, and the read after a failed
 * open tries again. The open and the transaction each get `limitMs`: one that has not settled by then fails the read
 * closed, and the next read tries again.
 */
export function indexedDbFloor(idb: () => IDBFactory | undefined, limitMs = FLOOR_LIMIT_MS): FloorStore {
  return {
    async update<T extends Decision>(network: string, decide: (stored: string | null) => T): Promise<T> {
      const db = await connect(idb, limitMs);
      try { return await commit(db, network, decide, limitMs); } finally { db.close(); }
    },
  };
}
