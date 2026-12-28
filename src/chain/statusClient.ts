import type { PolkadexNetworkConfig } from '../config/networks.ts';
import { STATUS_MESSAGE_KEYS } from '../copy/en.ts';
import { isCountryCode, verifyStatus, type Feature, type SigVerifier, type StatusFile, type StatusState, type VerifyParams } from '../core/status/statusFile.ts';
import type { StorageLike } from '../core/activity/activity.ts';
import { boundedText } from './boundedText.ts';
import type { FloorStore } from './statusFloor.ts';
import { currentStatusState, statusGate } from './statusGate.ts';

/** An answer authorizes for this long from the moment its request started, then allows() closes (DECISIONS 266). */
export const STATUS_REFRESH_MS = 30_000;
/** The next read starts this long after the request of the last verified answer, or after a read that failed, so it ends
 * inside STATUS_REFRESH_MS and swaps never read as paused while it is on the way (issue 153, DECISIONS 275). */
const STATUS_POLL_MS = 20_000;
const MAX_STATUS_BYTES = 32_768;
// Persisted status records retain their existing character limits.
const MAX_FILE_CHARS = 32_768;
const MAX_FLOOR_CHARS = 2 * MAX_FILE_CHARS + ',"conflict":'.length;

/** The visitor's country as the Worker named it beside each fetched file (DECISIONS 315). Memory only, and gone with the file. */
const visitorCountry = new WeakMap<object, string>();

export async function fetchStatusFile(url: string, signal: AbortSignal): Promise<unknown> {
  const r = await fetch(url, { cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) });
  if (!r.ok) throw new Error('status unavailable');
  const file: unknown = JSON.parse(await boundedText(r, MAX_STATUS_BYTES, 'status'));
  const country = r.headers.get('X-Visitor-Country');
  if (isCountryCode(country) && typeof file === 'object' && file) visitorCountry.set(file, country);
  return file;
}

export interface StatusClientDeps {
  net: Readonly<PolkadexNetworkConfig>; storage: StorageLike | null;
  /** The floor every tab and process shares, in IndexedDB (DECISIONS 266). A read that cannot use it authorizes nothing. */
  floorStore: FloorStore;
  load(url: string, signal: AbortSignal): Promise<unknown>; verifier(): Promise<SigVerifier>; now(): number;
  setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void;
}

export type Sigs = Omit<VerifyParams, 'nowS' | 'lastSeq' | 'knownMessageKeys'>;
/** The highest authenticated sequence seen, its signed file, and a second signed body at that sequence when there is one. */
export interface Floor { seq: number; file: StatusFile; conflict?: StatusFile }
/** The status a commit can publish, the signed evidence seen and any changed record to write. */
interface Decided { next: StatusState; floor: Floor | null; write: string | null }

/** The floor a signed file sets, stored or just fetched. The schema, network and signatures are checked, the message
 * key and the date are not: a halt keeps its floor after an upgrade retires its key, and an answer refused for its key
 * or its date still raises the floor (reviews of #143). Anything else sets none. */
function authenticated(file: unknown, sigs: Sigs): Floor | null {
  const r = verifyStatus(file, { ...sigs, knownMessageKeys: 'any', nowS: Number.MAX_SAFE_INTEGER, lastSeq: -1 });
  if (!r.ok) return null;
  const { body, sigs: signatures } = file as StatusFile;
  return { seq: r.body.seq, file: { body, sigs: signatures } };
}

/** Keep two authenticated bodies as evidence when the highest sequence is disputed.
 * Returning the original floor means its stored record needs no write. */
function mergeFloor(kept: Floor | null, other: Floor | null): Floor | null {
  if (!other) return kept;
  if (!kept || other.seq > kept.seq) return other;
  if (other.seq < kept.seq || kept.conflict) return kept;
  if (kept.file.body !== other.file.body) return { ...kept, conflict: other.file };
  return other.conflict ? other : kept;
}

/** The decision on one answer, given the floor kept before it: the answer raises the floor when it is authenticated, and
 * is held to that floor and to the release minSeq (DECISIONS 264). A signed file with other bytes at the floor's sequence
 * refuses it as a rollback. The bridge round trip script makes the same decision on every read of one run (DECISIONS 288). */
export function judgeStatus(file: unknown, kept: Floor | null, sigs: Sigs, nowS: number, minSeq: number): { next: StatusState; floor: Floor | null } {
  const floor = mergeFloor(kept, authenticated(file, sigs));
  // minSeq never raises the floor, which keeps only signed files.
  const result = verifyStatus(file, { ...sigs, knownMessageKeys: STATUS_MESSAGE_KEYS, nowS, lastSeq: floor?.seq ?? -1, minSeq });
  const next: StatusState = !result.ok ? { kind: 'unverified', reason: result.reason }
    : floor?.conflict ? { kind: 'unverified', reason: 'rollback' }
    : { kind: 'verified', body: result.body };
  return { next, floor };
}

function encode(floor: Floor): string {
  return JSON.stringify(floor.conflict ? { ...floor.file, conflict: floor.conflict } : floor.file);
}

function restore(raw: string | null, sigs: Sigs): Floor | null {
  if (!raw || raw.length > MAX_FLOOR_CHARS) return null;
  try {
    const record = JSON.parse(raw);
    const first = authenticated(record, sigs);
    if (!first) return null;
    if (!record.conflict) return raw.length <= MAX_FILE_CHARS ? first : null;
    if (JSON.stringify(first.file).length > MAX_FILE_CHARS) return null;
    const second = JSON.stringify(record.conflict).length <= MAX_FILE_CHARS ? authenticated(record.conflict, sigs) : null;
    return second?.seq === first.seq ? mergeFloor(first, second) : first;
  } catch { return null; }
}

/** Network failures close new operations. Cached signatures only establish
 * the rollback floor; they never authorize a fresh visit without a fetch.
 * Every tab and process shares the floor through one IndexedDB transaction
 * per read (DECISIONS 266), and a read that cannot reach it closes new
 * operations. A file below the release's status.minSeq is a rollback on every
 * read, a first visit and a stored floor included (DECISIONS 264). A file's
 * minCommit is never compared with the build (DECISIONS 263). */
export class StatusClient {
  private readonly d: StatusClientDeps;
  private state: StatusState;
  private listeners = new Set<() => void>();
  private stopped = true;
  private timer: unknown = null;
  private request: AbortController | null = null;
  private pending: Promise<void> | null = null;
  private lastRead = -Infinity; // when the request of the last verified answer started
  private floor: Floor | null = null; // the highest signed file a committed read kept: the rollback floor
  constructor(d: StatusClientDeps) { this.d = d; this.state = currentStatusState(d.net); }
  getSnapshot = (): StatusState => this.state;
  subscribe = (cb: () => void): (() => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  private update(state: StatusState): void { this.state = state; for (const cb of this.listeners) cb(); }
  private key(): string { return `polkapool:v1:${this.d.net.id}:signedStatus`; }
  start(): void { if (!this.stopped) return; this.stopped = false; void this.refresh(); }
  stop(): void {
    this.stopped = true; this.request?.abort(); this.request = null; this.pending = null;
    if (this.timer !== null) this.d.clearTimeout(this.timer);
    this.timer = null;
  }
  hasRecentStatus = (): boolean => {
    const now = this.d.now();
    return !this.stopped && this.state.kind === 'verified' && now >= this.lastRead && now - this.lastRead < STATUS_REFRESH_MS;
  };
  allows(feature: Feature): boolean {
    if (this.stopped) return false;
    if (this.state.kind === 'verified' && !this.hasRecentStatus()) return false;
    return statusGate(feature, this.state, this.d.net);
  }
  async ensure(feature: Feature): Promise<boolean> { await this.refresh(); return this.allows(feature); }
  /** The copy in localStorage: the floor of a build from before DECISIONS 266. */
  private legacy(): string | null { try { return this.d.storage?.getItem(this.key()) ?? null; } catch { return null; } }
  /** Inside the floor transaction, with no await, and changing nothing: the floor is the highest of the stored record,
   * memory, the localStorage copy and the answer when it is authenticated. The answer is checked against it with the
   * message keys the app has copy for, and a signed file with other bytes at the answer's sequence refuses it. */
  private decide(file: unknown, stored: string | null, sigs: Sigs): Decided {
    const kept = restore(stored, sigs);
    // The answer is also held to the release minSeq (DECISIONS 264): below it is a rollback whatever the floor, a first
    // visit included.
    const { next, floor } = judgeStatus(file, [this.floor, restore(this.legacy(), sigs)].reduce(mergeFloor, kept), sigs,
      Math.floor(this.d.now() / 1000), this.d.net.status.minSeq);
    return { next, floor, write: floor && floor !== kept ? encode(floor) : null };
  }
  /** Mirror a higher sequence or new dispute evidence for reloads. Older builds can still read the primary signed file. */
  private mirror(sigs: Sigs): void {
    const previous = restore(this.legacy(), sigs);
    const floor = mergeFloor(previous, this.floor);
    if (!floor || floor === previous) return;
    try { this.d.storage?.setItem(this.key(), encode(floor)); } catch { /* the shared floor is in IndexedDB */ }
  }
  refresh(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.pending) return this.pending;
    if (this.d.net.status.publicKeys === null) { this.update({ kind: 'unverified', reason: 'noKeys' }); return Promise.resolve(); }
    if (this.timer !== null) this.d.clearTimeout(this.timer);
    this.timer = null;
    const request = new AbortController(); this.request = request;
    const active = () => !this.stopped && this.request === request;
    this.pending = (async () => {
      try {
        const verify = await this.d.verifier();
        if (!active()) return;
        const sigs: Sigs = { keys: this.d.net.status.publicKeys, threshold: this.d.net.status.threshold, network: this.d.net.id, verify };
        // Freshness counts from the request, so a slow commit or a suspended tab never extends it (review of #143).
        const asked = this.d.now();
        const file = await this.d.load(this.d.net.status.url, request.signal);
        if (!active()) return;
        // DECISIONS 266: the stored floor is read, the answer is checked against it and a higher floor is written in one
        // read-write transaction, which IndexedDB runs one at a time across tabs and processes. The answer counts only once
        // that transaction has committed. A read that cannot open the store, read the record or commit, or that runs out of
        // time, authorizes nothing, whatever memory and the localStorage copy hold: a floor that cannot be read is no
        // evidence that no higher sequence exists (review of #143). An authenticated answer still raises the floor in
        // memory and the localStorage copy, so neither this tab nor a reload forgets a halt it fetched (review of #143).
        // The next read tries again.
        let observed: Decided | undefined;
        const d = await this.d.floorStore.update(this.d.net.id, (stored) => {
          observed = this.decide(file, stored, sigs);
          return observed;
        }).catch(() => null);
        if (!active()) return;
        // An aborted read can preserve signed evidence, but only a committed read can authorize.
        this.floor = (d ?? observed ?? this.decide(file, null, sigs)).floor;
        if (d?.next.kind === 'verified') this.lastRead = asked;
        this.mirror(sigs);
        const next: StatusState = d?.next ?? { kind: 'unverified', reason: 'storage' };
        // Only a verified file blocks a country, and a verified file is an object.
        this.update(next.kind === 'verified' && next.body.blockedCountries
          ? { ...next, country: visitorCountry.get(file as object) ?? null } : next);
      } catch { if (active()) this.update({ kind: 'unverified', reason: 'unreachable' }); }
      finally {
        if (active()) {
          this.pending = null;
          const age = this.state.kind === 'verified' ? Math.max(0, this.d.now() - this.lastRead) : 0;
          const delay = Math.max(0, STATUS_POLL_MS - age);
          this.timer = this.d.setTimeout(() => { void this.refresh(); }, delay);
        }
      }
    })();
    return this.pending;
  }
}
