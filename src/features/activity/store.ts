// The Activity list for one network, shared by the Swap screen (writes) and
// the Activity page (reads, re-checks, export and import). Storage failures
// are values, not exceptions: a swap completes even when nothing can be saved
// (LLD 9.5 "storage full / private mode"), and the screen says so.

import {
  activityKey, exportActivity, mergeImport, readStored, remove, unreadableActivity, upsert, writeStored,
  type ActivityNetwork, type ActivityRecord, type StorageLike,
} from '../../core/activity/activity.ts';
import { keepUnreadable, type NewUnreadableRow } from '../../core/storage/unreadable.ts';

export class ActivityStore {
  private readonly storage: StorageLike | null;
  private readonly network: ActivityNetwork;
  private records: ActivityRecord[];
  private listeners = new Set<() => void>();
  readonly readable: boolean;
  readonly rejectedOnLoad: number;
  /** The stored rows this build could not read, exactly as written; set aside at start (review N1 fix check). */
  readonly unreadableOnLoad: readonly NewUnreadableRow[];
  /** False when those rows could not be set aside: the list is then never written, so they are not lost. */
  readonly unreadableKept: boolean;
  private lastWriteOk = true;

  constructor(storage: StorageLike | null, network: ActivityNetwork, now: () => number = () => Date.now()) {
    this.storage = storage;
    this.network = network;
    const r = readStored(storage, network);
    this.records = r.records;
    this.readable = r.readable;
    this.rejectedOnLoad = r.rejected;
    let rows: NewUnreadableRow[] = [], kept = true;
    if (r.rejected) {
      try {
        const key = activityKey(network);
        rows = unreadableActivity(storage!.getItem(key)!).map((u) => ({ key, ...u }));
        keepUnreadable(storage!, network, rows, now());
      } catch { kept = false; }
    }
    this.unreadableOnLoad = rows;
    this.unreadableKept = kept;
  }

  /** Never replace history that failed to load, or rows that could not be set aside. */
  private write(): boolean {
    return this.readable && this.unreadableKept && writeStored(this.storage, this.network, this.records);
  }

  subscribe = (cb: () => void): (() => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  getSnapshot = (): ActivityRecord[] => this.records;
  writable(): boolean { return this.lastWriteOk; }

  /** Retries the current in-memory history, including unsaved removals, without changing records. */
  retrySave(): boolean {
    this.lastWriteOk = this.write();
    this.changed();
    return this.lastWriteOk;
  }

  private changed(): void {
    for (const cb of this.listeners) { try { cb(); } catch { /* ignore */ } }
  }

  /** Inserts or replaces one record; false when it could not be saved (it is still kept in memory for this visit). */
  upsert(rec: ActivityRecord): boolean {
    this.records = upsert(this.records, rec);
    this.lastWriteOk = this.write();
    this.changed();
    return this.lastWriteOk;
  }

  /** Removes one record (Dismiss); false when the change could not be saved. */
  remove(id: string): boolean {
    this.records = remove(this.records, id);
    this.lastWriteOk = this.write();
    this.changed();
    return this.lastWriteOk;
  }

  exportText(): string { return exportActivity(this.records); }

  importText(text: string): { added: number; rejected: number; saved: boolean } {
    const m = mergeImport(this.records, text, this.network);
    this.records = m.records;
    this.lastWriteOk = this.write();
    this.changed();
    return { added: m.added, rejected: m.rejected, saved: this.lastWriteOk };
  }
}

/** window.localStorage, or null when even reading the property throws (some privacy modes). */
export function browserStorage(): StorageLike | null {
  try {
    const s = globalThis.localStorage;
    return s ?? null;
  } catch {
    return null;
  }
}
