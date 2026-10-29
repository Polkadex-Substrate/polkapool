// The Activity list for one network, shared by the Swap screen (writes) and
// the Activity page (reads, re-checks, export and import). Storage failures
// are values, not exceptions: a swap completes even when nothing can be saved
// (LLD 9.5 "storage full / private mode"), and the screen says so.

import {
  exportActivity, mergeImport, readStored, remove, upsert, writeStored,
  type ActivityNetwork, type ActivityRecord, type StorageLike,
} from '../../core/activity/activity.ts';

export class ActivityStore {
  private readonly storage: StorageLike | null;
  private readonly network: ActivityNetwork;
  private records: ActivityRecord[];
  private listeners = new Set<() => void>();
  readonly readable: boolean;
  readonly rejectedOnLoad: number;
  private lastWriteOk = true;

  constructor(storage: StorageLike | null, network: ActivityNetwork) {
    this.storage = storage;
    this.network = network;
    const r = readStored(storage, network);
    this.records = r.records;
    this.readable = r.readable;
    this.rejectedOnLoad = r.rejected;
  }

  subscribe = (cb: () => void): (() => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  getSnapshot = (): ActivityRecord[] => this.records;
  writable(): boolean { return this.lastWriteOk; }

  private changed(): void {
    for (const cb of this.listeners) { try { cb(); } catch { /* ignore */ } }
  }

  /** Inserts or replaces one record; false when it could not be saved (it is still kept in memory for this visit). */
  upsert(rec: ActivityRecord): boolean {
    this.records = upsert(this.records, rec);
    this.lastWriteOk = writeStored(this.storage, this.network, this.records);
    this.changed();
    return this.lastWriteOk;
  }

  /** Removes one record (Dismiss); false when the change could not be saved. */
  remove(id: string): boolean {
    this.records = remove(this.records, id);
    this.lastWriteOk = writeStored(this.storage, this.network, this.records);
    this.changed();
    return this.lastWriteOk;
  }

  exportText(): string { return exportActivity(this.records); }

  importText(text: string): { added: number; rejected: number; saved: boolean } {
    const m = mergeImport(this.records, text, this.network);
    this.records = m.records;
    this.lastWriteOk = writeStored(this.storage, this.network, this.records);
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
