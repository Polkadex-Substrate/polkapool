// The Activity list for one network, shared by the Swap screen (writes) and
// the Activity page (reads, re-checks, export and import). Storage failures
// are values, not exceptions: a swap completes even when nothing can be saved
// (LLD 9.5 "storage full / private mode"), and the screen says so.

import {
  activityKey, exportActivity, isFinished, mergeImport, parseActivity, readStored, remove, trim, unreadableActivity, upsert, writeStored,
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
  private readonly now: () => number;
  /** Rows this tab changed or removed since its last successful save (audit MON-11). */
  private dirty = new Set<string>();
  private removed = new Set<string>();

  constructor(storage: StorageLike | null, network: ActivityNetwork, now: () => number = () => Date.now()) {
    this.storage = storage;
    this.network = network;
    this.now = now;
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

  /**
   * Never replace history that failed to load, or rows that could not be set aside.
   * Another tab may have saved since this one read (audit MON-11): the stored
   * list is read again and merged with this tab's changes before writing, and
   * any row in it this build cannot read is set aside first (else nothing is written).
   */
  private readForWrite(): ActivityRecord[] | null {
    if (!this.readable || !this.unreadableKept) return null;
    const storage = this.storage!, key = activityKey(this.network);
    try {
      const text = storage.getItem(key), parsed = parseActivity(text);
      if (parsed.rejected) keepUnreadable(storage, this.network, unreadableActivity(text!).map((u) => ({ key, ...u })), this.now());
      return parsed.records;
    } catch { return null; }
  }

  private write(stored = this.readForWrite()): boolean {
    if (!stored) return false;
    const merged = this.merge(stored);
    if (merged.length !== this.records.length || merged.some((r, i) => r !== this.records[i])) this.records = merged;
    const ok = writeStored(this.storage, this.network, this.records);
    if (ok) { this.dirty.clear(); this.removed.clear(); }
    return ok;
  }

  /**
   * The stored rows, without the ones this tab removed, each replaced by this
   * tab's copy unless the stored one is newer or the only finished one; plus this tab's new rows. A row
   * this tab did not change and the store no longer holds was removed elsewhere.
   */
  private merge(stored: readonly ActivityRecord[], partial = false): ActivityRecord[] {
    const mine = new Map(this.records.map((r) => [r.id, r] as const)), out: ActivityRecord[] = [];
    for (const s of stored) {
      if (this.removed.has(s.id)) continue;
      const m = mine.get(s.id);
      // A finished row never moves on (TERMINAL_STATES): an unfinished copy of it is stale whatever its time (review S2 L2, DECISIONS 211).
      out.push(m && (isFinished(m) === isFinished(s) ? m.updatedMs >= s.updatedMs : isFinished(m)) ? m : s);
      mine.delete(s.id);
    }
    for (const m of mine.values()) if (partial || this.dirty.has(m.id)) out.push(m);
    return trim(out);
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
    this.dirty.add(rec.id); this.removed.delete(rec.id);
    this.lastWriteOk = this.write();
    this.changed();
    return this.lastWriteOk;
  }

  /** Removes one record (Dismiss); false when the change could not be saved. */
  remove(id: string): boolean {
    this.records = remove(this.records, id);
    this.removed.add(id); this.dirty.delete(id);
    this.lastWriteOk = this.write();
    this.changed();
    return this.lastWriteOk;
  }

  /** Read through without saving or clearing this tab's unsaved edits. */
  refresh(): void {
    if (!this.readable) return;
    const stored = readStored(this.storage, this.network);
    if (!stored.readable) return;
    // A partial read cannot establish that a missing row was dismissed.
    const next = this.merge(stored.records, stored.rejected > 0);
    if (next.length === this.records.length && next.every((row, i) => row === this.records[i])) return;
    this.records = next;
    this.changed();
  }

  exportText(): string {
    this.refresh();
    return exportActivity(this.records);
  }

  importText(text: string): { added: number; held: number; rejected: number; otherNetwork: number; full: number; saved: boolean } {
    // Count against the same history the write will use, including changes from other tabs.
    const stored = this.readForWrite();
    const current = stored ? this.merge(stored) : this.records;
    const m = mergeImport(current, text, this.network), before = new Set(current);
    for (const r of m.records) if (!before.has(r)) { this.dirty.add(r.id); this.removed.delete(r.id); }
    this.records = m.records;
    this.lastWriteOk = this.write(stored);
    this.changed();
    return { added: m.added, held: m.held, rejected: m.rejected, otherNetwork: m.otherNetwork, full: m.full, saved: this.lastWriteOk };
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
