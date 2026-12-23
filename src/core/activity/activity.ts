// Activity v1: the local record of swaps and pool deposits and withdrawals
// started from this browser (PRD
// FR-H1, FR-H2, FR-H4; LLD 3.9 persistence). Import-free: storage is passed
// in, and every read and write is wrapped (Safari private mode and a full
// quota throw), so a storage failure never stops a swap.
//
// One JSON array per network under polkapool:v1:{network}:activity, newest
// first, at most 500 records. Trimming removes the OLDEST FINISHED records
// only, never one still in progress (UX rule 4.6). No keys, secrets or
// signatures are stored. Records from storage or an import are validated
// field by field; anything malformed is dropped, never trusted.

import { TERMINAL_STATES, type TxNote, type TxStateName } from '../lifecycle/txMachine.ts';
import { jsonItems, reasonOf, type UnreadableReason } from '../storage/unreadable.ts';
import { isTxReference } from '../tx/reference.ts';

export const ACTIVITY_CAP = 500;

export type ActivityNetwork = 'polkadex' | 'polkadex-testnet';

/** What a record is: a swap, or a deposit into / withdrawal from the PDEX/USDT pool (M3). */
export type ActivityKind = 'swap' | 'poolAdd' | 'poolRemove';
const KINDS: readonly string[] = ['swap', 'poolAdd', 'poolRemove'];

export interface ActivityLeg {
  chain: 'polkadex';
  kind: ActivityKind;
  txHash?: string;
  blockHash?: string;
  blockNumber?: number;
  sentBlock?: number;
  state: TxStateName;
  /** Why an 'unconfirmed' leg is unconfirmed (see TxNote). */
  note?: TxNote;
  error?: { code: string; copyKey: string };
}

/**
 * The leg with the block that now holds its transaction. The hash and the number are kept as one pair: a block
 * reported without its number drops the number of an earlier block, so a link never mixes two blocks (#123).
 */
export function legInBlock(leg: ActivityLeg, blockHash: string | undefined, e: { type: string; blockHash?: string; blockNumber?: number }): ActivityLeg {
  if (!blockHash || !isTxReference(blockHash)) return leg;
  const { blockNumber: before, ...rest } = leg;
  // An event without a block (a lost connection) leaves the leg in the block it already names.
  const number = e.blockHash === blockHash ? e.blockNumber : before;
  return { ...rest, blockHash, ...(number === undefined ? {} : { blockNumber: number }) };
}

export interface ActivityRecord {
  v: 1;
  /** A backup claim still awaiting a matching finalized call and outcome. */
  unverified?: true;
  id: string;
  network: ActivityNetwork;
  account: string;
  kind: ActivityKind;
  createdMs: number;
  updatedMs: number;
  state: TxStateName;
  legs: [ActivityLeg];
  /**
   * Decimal strings of base units. Swap: in, out, outMin, inMax, outActual,
   * inActual, fee, feePaid. Pool: pdex, usdt, pdexMin, usdtMin, shares (the
   * shares expected or withdrawn), pdexActual, usdtActual, sharesActual, fee, feePaid.
   */
  amounts: Record<string, string>;
  /** Swaps only; a pool record has none. */
  pair?: { from: 'PDEX' | 'USDT'; to: 'PDEX' | 'USDT'; kind: 'exactIn' | 'exactOut' };
  appCommit: string;
  supportCode: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function activityKey(network: ActivityNetwork): string {
  return `polkapool:v1:${network}:activity`;
}

const STATES: readonly string[] = ['built', 'signing', 'rejected', 'broadcast', 'inBlock', 'finalized', 'failed', 'invalid', 'dropped', 'unconfirmed'];
const DEC = /^(0|[1-9]\d{0,38})$/;
const ID = /^[0-9a-f]{8,64}$/;
const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const isAsset = (a: unknown): a is 'PDEX' | 'USDT' => a === 'PDEX' || a === 'USDT';

export function isFinished(r: Pick<ActivityRecord, 'state'>): boolean {
  return (TERMINAL_STATES as readonly string[]).includes(r.state);
}

/** Support code (FR-H4): the first 10 characters of the network record id (the transaction hash). */
export function supportCodeOf(txHash: string | undefined, id: string): string {
  return (txHash && isTxReference(txHash) ? txHash : `0x${id}`).slice(0, 10);
}

function validLeg(l: unknown): ActivityLeg | null {
  if (!l || typeof l !== 'object') return null;
  const o = l as Record<string, unknown>;
  if (o.chain !== 'polkadex' || typeof o.kind !== 'string' || !KINDS.includes(o.kind) || typeof o.state !== 'string' || !STATES.includes(o.state)) return null;
  const leg: ActivityLeg = { chain: 'polkadex', kind: o.kind as ActivityKind, state: o.state as TxStateName };
  if (o.txHash !== undefined) { if (typeof o.txHash !== 'string' || !isTxReference(o.txHash)) return null; leg.txHash = o.txHash; }
  if (o.blockHash !== undefined) { if (typeof o.blockHash !== 'string' || !isTxReference(o.blockHash)) return null; leg.blockHash = o.blockHash; }
  if (o.blockNumber !== undefined) { if (!isCount(o.blockNumber)) return null; leg.blockNumber = o.blockNumber; }
  if (o.sentBlock !== undefined) { if (!isCount(o.sentBlock)) return null; leg.sentBlock = o.sentBlock; }
  if (o.note !== undefined) { if (o.note !== 'outcomeUnknown' && o.note !== 'noHash' && o.note !== 'sendUnknown' && o.note !== 'expiryCheck' && o.note !== 'failedInBlock') return null; leg.note = o.note; }
  if (o.error !== undefined) {
    const e = o.error as Record<string, unknown> | null;
    if (!e || typeof e.code !== 'string' || typeof e.copyKey !== 'string' || e.code.length > 80 || e.copyKey.length > 80) return null;
    leg.error = { code: e.code, copyKey: e.copyKey };
  }
  return leg;
}

/** Field-by-field validation; null for anything malformed. */
export function validRecord(x: unknown): ActivityRecord | null {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const o = x as Record<string, unknown>;
  if (o.v !== 1 || typeof o.id !== 'string' || !ID.test(o.id)) return null;
  if (o.network !== 'polkadex' && o.network !== 'polkadex-testnet') return null;
  if (typeof o.account !== 'string' || o.account.length < 40 || o.account.length > 60) return null;
  if (typeof o.kind !== 'string' || !KINDS.includes(o.kind) || !isCount(o.createdMs) || !isCount(o.updatedMs)) return null;
  const kind = o.kind as ActivityKind;
  if (typeof o.state !== 'string' || !STATES.includes(o.state)) return null;
  if (!Array.isArray(o.legs) || o.legs.length !== 1) return null;
  const leg = validLeg(o.legs[0]);
  if (!leg || leg.kind !== kind) return null;
  if (!o.amounts || typeof o.amounts !== 'object' || Array.isArray(o.amounts)) return null;
  const amounts: Record<string, string> = {};
  for (const [k, v] of Object.entries(o.amounts as Record<string, unknown>)) {
    if (!/^[a-zA-Z]{1,16}$/.test(k) || typeof v !== 'string' || !DEC.test(v)) return null;
    amounts[k] = v;
  }
  let pair: ActivityRecord['pair'];
  if (kind === 'swap') {
    const p = o.pair as Record<string, unknown> | undefined;
    if (!p || !isAsset(p.from) || !isAsset(p.to) || p.from === p.to || (p.kind !== 'exactIn' && p.kind !== 'exactOut')) return null;
    pair = { from: p.from, to: p.to, kind: p.kind };
  } else if (o.pair !== undefined) {
    return null; // a pool record names no swap direction
  }
  if (typeof o.appCommit !== 'string' || o.appCommit.length > 40) return null;
  if (typeof o.supportCode !== 'string' || !/^0x[0-9a-fA-F]{8}$/.test(o.supportCode)) return null;
  return {
    v: 1, id: o.id, network: o.network, account: o.account, kind, createdMs: o.createdMs, updatedMs: o.updatedMs,
    ...(o.unverified === true ? { unverified: true } : {}),
    state: o.state as TxStateName, legs: [leg], amounts, ...(pair ? { pair } : {}), appCommit: o.appCommit, supportCode: o.supportCode,
  };
}

/** Parses stored or imported text; malformed records are dropped and counted. */
export function parseActivity(text: string | null): { records: ActivityRecord[]; rejected: number } {
  if (!text) return { records: [], rejected: 0 };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { records: [], rejected: 1 }; }
  if (!Array.isArray(raw)) return { records: [], rejected: 1 };
  const records: ActivityRecord[] = [];
  let rejected = 0;
  for (const r of raw) {
    const ok = validRecord(r);
    if (ok) records.push(ok); else rejected++;
  }
  return { records: sortNewest(records), rejected };
}

function sortNewest(list: ActivityRecord[]): ActivityRecord[] {
  return [...list].sort((a, b) => b.createdMs - a.createdMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Keeps at most `cap` records by dropping the oldest finished ones; in-progress records are never dropped. */
export function trim(list: readonly ActivityRecord[], cap = ACTIVITY_CAP): ActivityRecord[] {
  const sorted = sortNewest([...list]);
  let excess = sorted.length - cap;
  if (excess <= 0) return sorted;
  const out: ActivityRecord[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const r = sorted[i] as ActivityRecord;
    if (excess > 0 && isFinished(r)) { excess--; continue; }
    out.push(r);
  }
  return out.reverse();
}

/** Inserts or replaces by id, newest first, trimmed. */
export function upsert(list: readonly ActivityRecord[], rec: ActivityRecord, cap = ACTIVITY_CAP): ActivityRecord[] {
  return trim([rec, ...list.filter((r) => r.id !== rec.id)], cap);
}

/** Keep the plan and search reference. Receipts must come back from the chain. */
function fromBackup(r: ActivityRecord): ActivityRecord {
  const { txHash, sentBlock } = r.legs[0];
  const leg: ActivityLeg = { chain: 'polkadex', kind: r.kind, state: 'unconfirmed' };
  if (txHash) leg.txHash = txHash;
  if (sentBlock !== undefined) leg.sentBlock = sentBlock;
  if (!txHash || sentBlock === undefined) leg.note = 'noHash';
  const amounts = Object.fromEntries(Object.entries(r.amounts).filter(([name]) => !name.endsWith('Actual') && name !== 'feePaid'));
  return { ...r, unverified: true, state: 'unconfirmed', legs: [leg], amounts, supportCode: supportCodeOf(txHash, r.id) };
}

/** A backup fills free slots only. A file's timestamps cannot supersede local evidence. */
export function mergeImport(list: readonly ActivityRecord[], text: string, network: ActivityNetwork, cap = ACTIVITY_CAP): { records: ActivityRecord[]; added: number; held: number; rejected: number; otherNetwork: number; full: number } {
  const parsed = parseActivity(text);
  const byId = new Map(list.map((r) => [r.id, r] as const));
  const local = parsed.records.filter((r) => r.network === network);
  const otherNetwork = parsed.records.length - local.length;
  const hashes = new Set(list.map(r => r.legs[0].txHash?.toLowerCase()));
  let full = 0, held = 0, added = 0;
  for (const r of local) {
    const hash = r.legs[0].txHash?.toLowerCase();
    if (byId.has(r.id) || (hash && hashes.has(hash))) { held++; continue; }
    if (byId.size >= cap) { full++; continue; }
    byId.set(r.id, fromBackup(r));
    hashes.add(hash);
    added++;
  }
  return { records: sortNewest([...byId.values()]), added, held, rejected: parsed.rejected + otherNetwork, otherNetwork, full };
}

/**
 * The stored rows parseActivity refuses, each exactly as written, so the
 * store can set them aside before it writes over them (review N1 fix check).
 */
export function unreadableActivity(text: string): Array<{ raw: string; reason: UnreadableReason }> {
  const items = jsonItems(text);
  if (!items) return [{ raw: text, reason: reasonOf(text, null) }];
  return items.filter((item) => !validRecord(JSON.parse(item))).map((raw) => ({ raw, reason: 'invalid' as const }));
}

export function exportActivity(list: readonly ActivityRecord[]): string {
  return JSON.stringify(list, null, 2);
}

/** Safe storage access: a throw (private mode, quota) becomes a value, never an exception. */
export function readStored(s: StorageLike | null, network: ActivityNetwork): { records: ActivityRecord[]; rejected: number; readable: boolean } {
  if (!s) return { records: [], rejected: 0, readable: false };
  let text: string | null;
  try { text = s.getItem(activityKey(network)); } catch { return { records: [], rejected: 0, readable: false }; }
  return { ...parseActivity(text), readable: true };
}

export function writeStored(s: StorageLike | null, network: ActivityNetwork, list: readonly ActivityRecord[]): boolean {
  if (!s) return false;
  try { s.setItem(activityKey(network), JSON.stringify(list)); return true; } catch { return false; }
}

/** The records of one account (compared by public key through `isSame`, never by printed text). */
export function forAccount(list: readonly ActivityRecord[], account: string, isSame: (a: string, b: string) => boolean): ActivityRecord[] {
  return list.filter((r) => isSame(r.account, account));
}

/** Records whose status may still change and so are re-checked on the network by hash (FR-H2). */
export function needsRecheck(r: ActivityRecord): boolean {
  if (r.unverified && r.legs[0].sentBlock === undefined) return false;
  return (r.state === 'broadcast' || r.state === 'inBlock' || r.state === 'unconfirmed' || r.state === 'signing') && !!r.legs[0].txHash;
}

/** Ten minutes: the floor for calling a record with no transaction hash stuck. */
export const STUCK_FLOOR_MS = 10 * 60_000;

/** How long a record may stay in built or signing with no hash: the mortality window, at least ten minutes. */
export function stuckAfterMs(mortalityBlocks: number, blockMs: number): number {
  return Math.max(STUCK_FLOOR_MS, mortalityBlocks * blockMs);
}

/**
 * A record left in built or signing with no transaction hash (the page closed
 * while the wallet was open, or the wallet never answered) can never be found
 * on the network by this app. Once it is older than `afterMs` it becomes
 * 'unconfirmed' with note 'noHash' ("check your wallet"); null when it is not stuck.
 */
export function markStuck(r: ActivityRecord, nowMs: number, afterMs: number): ActivityRecord | null {
  if (r.state !== 'built' && r.state !== 'signing') return null;
  if (r.legs[0].txHash) return null;
  if (nowMs - r.updatedMs < afterMs) return null;
  return { ...r, state: 'unconfirmed', updatedMs: nowMs, legs: [{ ...r.legs[0], state: 'unconfirmed', note: 'noHash' }] };
}

/** Records the person may dismiss: nothing more can be learned about them from here. */
export function dismissible(r: ActivityRecord): boolean {
  return r.state === 'unconfirmed' && r.legs[0].note === 'noHash';
}

/** Removes one record by id. */
export function remove(list: readonly ActivityRecord[], id: string): ActivityRecord[] {
  return list.filter((r) => r.id !== id);
}

/** "Copy details" lines (FR-H4): label key and value; no secrets. */
export function detailLines(r: ActivityRecord): Array<[string, string]> {
  const leg = r.legs[0];
  const lines: Array<[string, string]> = [
    ['details.network', r.network],
    ['details.kind', r.kind],
    ['details.account', r.account],
    ['details.supportCode', r.supportCode],
    ['details.state', r.state],
    ['details.created', new Date(r.createdMs).toISOString()],
    ['details.updated', new Date(r.updatedMs).toISOString()],
  ];
  if (leg.txHash) lines.push(['details.txHash', leg.txHash]);
  if (leg.blockHash) lines.push(['details.blockHash', leg.blockHash]);
  if (leg.blockNumber !== undefined) lines.push(['details.blockNumber', String(leg.blockNumber)]);
  if (leg.error) lines.push(['details.error', leg.error.code]);
  for (const k of Object.keys(r.amounts).sort()) lines.push([`details.amount.${k}`, r.amounts[k] as string]);
  lines.push(['details.appCommit', r.appCommit]);
  return lines;
}
