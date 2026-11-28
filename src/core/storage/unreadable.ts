// Saved rows this build cannot read are set aside verbatim and never deleted
// (review "N1 fix check 2026-11-04"; DECISIONS 126). A row refused by a parser
// (written by a newer build, damaged, from before a chain reset) can be the
// only local proof of a stuck transfer, so before a store is written again its
// refused rows are copied here exactly as stored, with the key they came from,
// why they were refused and when they were first seen. Append-only: a row
// already held (same key, same text) is not added twice, and nothing here
// removes one. Import-free: storage is passed in, and read or write failures
// are thrown so the caller can refuse to write over the rows it could not keep.

export interface UnreadableRow { key: string; raw: string; reason: string; firstSeen: number }
export type UnreadableReason = 'notJson' | 'tooLarge' | 'otherChain' | 'invalid';
/** A row to set aside; `firstSeen` is kept when it comes from a file, otherwise stamped now. */
export type NewUnreadableRow = Omit<UnreadableRow, 'firstSeen'> & { firstSeen?: number };
export interface UnreadableStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }

export const unreadableKey = (netId: string): string => `polkapool:v2:${netId}:unreadable`;

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

/**
 * The top-level items of a JSON array text, each exactly as written (trimmed
 * of the whitespace around it); null when the text is not one JSON array.
 */
export function jsonItems(text: string): string[] | null {
  try { if (!Array.isArray(JSON.parse(text))) return null; } catch { return null; }
  const items: string[] = [];
  let depth = 0, inString = false, start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '[' || ch === '{') { depth++; if (depth === 1) start = i + 1; }
    else if (ch === ',' && depth === 1) { items.push(text.slice(start, i).trim()); start = i + 1; }
    else if (ch === ']' || ch === '}') {
      depth--;
      if (depth === 0) { const last = text.slice(start, i).trim(); if (last || items.length) items.push(last); break; }
    }
  }
  return items;
}

/** Why a stored row was refused: too long, not JSON, saved on another chain (by its genesis hash), or anything else. */
export function reasonOf(raw: string, genesis: string | null, limit = Infinity): UnreadableReason {
  if (raw.length > limit) return 'tooLarge';
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return 'notJson'; }
  return genesis !== null && isObject(v) && typeof v.network === 'string' && v.network !== genesis ? 'otherChain' : 'invalid';
}

const isRow = (e: unknown): e is UnreadableRow => isObject(e) && typeof e.key === 'string' && typeof e.raw === 'string'
  && typeof e.reason === 'string' && isCount(e.firstSeen);

/**
 * The rows set aside for a network. A store that is not a list of rows is not
 * lost: the whole text, or each item that is not a row, becomes a row of its
 * own under this key. Throws when the storage cannot be read.
 */
export function readUnreadable(storage: Pick<UnreadableStorage, 'getItem'>, netId: string, now: number): UnreadableRow[] {
  const key = unreadableKey(netId), text = storage.getItem(key);
  if (!text) return [];
  const items = jsonItems(text);
  if (!items) return [{ key, raw: text, reason: 'notJson', firstSeen: now }];
  return items.map((item) => { const e: unknown = JSON.parse(item); return isRow(e) ? e : { key, raw: item, reason: 'invalid', firstSeen: now }; });
}

/** Adds the rows not already held (same key and same text), in order; reports how many were added. */
export function mergeUnreadable(list: readonly UnreadableRow[], rows: readonly NewUnreadableRow[], now: number): { list: UnreadableRow[]; added: number } {
  const out = [...list];
  for (const r of rows) {
    if (!out.some((e) => e.key === r.key && e.raw === r.raw)) out.push({ key: r.key, raw: r.raw, reason: r.reason, firstSeen: r.firstSeen ?? now });
  }
  return { list: out, added: out.length - list.length };
}

/**
 * Sets rows aside and returns how many the network now holds. Writes only
 * when something is new. Throws when the storage cannot be read or written
 * (a full quota): the caller must then not write over the store the rows came from.
 */
export function keepUnreadable(storage: UnreadableStorage, netId: string, rows: readonly NewUnreadableRow[], now: number): number {
  const merged = mergeUnreadable(readUnreadable(storage, netId, now), rows, now);
  if (merged.added) storage.setItem(unreadableKey(netId), JSON.stringify(merged.list));
  return merged.list.length;
}

/**
 * Rows read back from an exported file's `movesUnreadable` (and the like)
 * field: a row as it was written; anything else in the field is kept too, as
 * its JSON text under `file:<field>`.
 */
export function rowsFromFile(value: unknown, field: string, now: number): UnreadableRow[] {
  if (value === undefined) return [];
  const key = `file:${field}`;
  if (!Array.isArray(value)) return [{ key, raw: JSON.stringify(value), reason: 'invalid', firstSeen: now }];
  return value.map((e): UnreadableRow => isObject(e) && typeof e.key === 'string' && typeof e.raw === 'string'
    ? { key: e.key, raw: e.raw, reason: typeof e.reason === 'string' ? e.reason : 'invalid', firstSeen: isCount(e.firstSeen) ? e.firstSeen : now }
    : { key, raw: JSON.stringify(e), reason: 'invalid', firstSeen: now });
}

export type UnreadableFields = Partial<Record<'movesUnreadable' | 'journeysUnreadable' | 'activityUnreadable' | 'otherUnreadable', UnreadableRow[]>>;
export const UNREADABLE_FIELDS = ['movesUnreadable', 'journeysUnreadable', 'activityUnreadable', 'otherUnreadable'] as const;

/** The rows filed by the store they came from, as Export writes them; a field with no rows is left out. */
export function partitionUnreadable(list: readonly UnreadableRow[]): UnreadableFields {
  const out: UnreadableFields = {};
  for (const r of list) {
    const field = /:moves?$|^file:movesUnreadable$/.test(r.key) ? 'movesUnreadable' : /:journey$|^file:journeysUnreadable$/.test(r.key) ? 'journeysUnreadable'
      : /:activity$|^file:activityUnreadable$/.test(r.key) ? 'activityUnreadable' : 'otherUnreadable';
    (out[field] ??= []).push(r);
  }
  return out;
}

/** Most rows a file may add to what a network already holds, and most characters of the stored text (see DECISIONS 133). */
export const IMPORT_MAX_ROWS = 500;
export const IMPORT_MAX_CHARS = 1_000_000;

/**
 * Rows from an imported file: like keepUnreadable, but only while the network
 * holds fewer than IMPORT_MAX_ROWS rows and the stored text (as serialized,
 * JSON overhead included) stays within IMPORT_MAX_CHARS characters. What is already held always stays (rows from this browser are never
 * dropped); a file row that does not fit is refused, not added, and counted.
 * A row already held is neither added nor refused. Throws like keepUnreadable.
 */
export function keepImported(storage: UnreadableStorage, netId: string, rows: readonly NewUnreadableRow[], now: number): { held: number; added: number; refused: number } {
  const list = readUnreadable(storage, netId, now);
  let chars = JSON.stringify(list).length, added = 0, refused = 0; // the size of the text as stored, JSON overhead included
  for (const r of rows) {
    if (list.some((e) => e.key === r.key && e.raw === r.raw)) continue;
    const row = { key: r.key, raw: r.raw, reason: r.reason, firstSeen: r.firstSeen ?? now };
    const grown = chars + JSON.stringify(row).length + (list.length ? 1 : 0); // the row plus the comma before it
    if (list.length >= IMPORT_MAX_ROWS || grown > IMPORT_MAX_CHARS) { refused++; continue; }
    list.push(row);
    chars = grown; added++;
  }
  if (added) storage.setItem(unreadableKey(netId), JSON.stringify(list));
  return { held: list.length, added, refused };
}
