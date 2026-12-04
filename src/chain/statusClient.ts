import type { PolkadexNetworkConfig } from '../config/networks.ts';
import { STATUS_MESSAGE_KEYS } from '../copy/en.ts';
import { verifyStatus, type Feature, type SigVerifier, type StatusFile, type StatusState, type VerifyParams } from '../core/status/statusFile.ts';
import type { StorageLike } from '../core/activity/activity.ts';
import { FloorUnavailable, type FloorStore } from './statusFloor.ts';
import { currentStatusState, statusGate } from './statusGate.ts';

export const STATUS_REFRESH_MS = 30_000;
const MAX_FILE_CHARS = 32_768;

export async function fetchStatusFile(url: string, signal: AbortSignal): Promise<unknown> {
  const r = await fetch(url, { cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) });
  if (!r.ok) throw new Error('status unavailable');
  const text = await r.text();
  if (text.length > MAX_FILE_CHARS) throw new Error('status too large');
  return JSON.parse(text);
}

export interface StatusClientDeps {
  net: Readonly<PolkadexNetworkConfig>; storage: StorageLike | null;
  /** The floor every tab and process shares, in IndexedDB (DECISIONS 266). */
  floorStore: FloorStore;
  load(url: string, signal: AbortSignal): Promise<unknown>; verifier(): Promise<SigVerifier>; now(): number;
  setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void;
}

type Sigs = Omit<VerifyParams, 'nowS' | 'lastSeq' | 'knownMessageKeys'>;
interface Floor { seq: number; file: StatusFile }
/** What one read decided: the state to publish and the floor to keep once its transaction commits, and the floor to
 * write when it is higher than the record. */
interface Decided { next: StatusState; floor: Floor | null; write: string | null }

/** A read that finds no IndexedDB decides with no record: the floor is the tab's memory and the localStorage copy.
 * That leaves the race between tabs which reading the localStorage copy before each write narrows (second review of
 * #143). At worst the tab acts as a new browser would, but this is not the first-visit risk DECISIONS 262 accepts. The
 * next read tries IndexedDB again. */
const MEMORY_FLOOR: FloorStore = { update: async (_network, decide) => decide(null) };

/** The floor a signed file sets, stored or just fetched. The schema, network and signatures are checked, the message
 * key and the date are not: a halt keeps its floor after an upgrade retires its key, and an answer refused for its key
 * or its date still raises the floor (reviews of #143). Anything else sets none. */
function authenticated(file: unknown, sigs: Sigs): Floor | null {
  const r = verifyStatus(file, { ...sigs, knownMessageKeys: 'any', nowS: Number.MAX_SAFE_INTEGER, lastSeq: -1 });
  return r.ok ? { seq: r.body.seq, file: file as StatusFile } : null;
}
function restore(raw: string | null, sigs: Sigs): Floor | null {
  try { return raw && raw.length <= MAX_FILE_CHARS ? authenticated(JSON.parse(raw), sigs) : null; } catch { return null; }
}

/** Network failures close new operations. Cached signatures only establish
 * the rollback floor; they never authorize a fresh visit without a fetch.
 * Every tab and process shares the floor through one IndexedDB transaction
 * per read (DECISIONS 266). A file's minCommit is never compared with the
 * build (DECISIONS 263). */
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
  allows(feature: Feature): boolean {
    if (this.stopped) return false;
    const now = this.d.now();
    if (this.state.kind === 'verified' && (now < this.lastRead || now - this.lastRead >= STATUS_REFRESH_MS)) return false;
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
    const seen = [kept, this.floor, restore(this.legacy(), sigs), authenticated(file, sigs)].filter((f): f is Floor => f !== null);
    const floor = seen.reduce<Floor | null>((top, f) => (top && top.seq >= f.seq ? top : f), null);
    const result = verifyStatus(file, { ...sigs, knownMessageKeys: STATUS_MESSAGE_KEYS, nowS: Math.floor(this.d.now() / 1000), lastSeq: floor?.seq ?? -1 });
    const next: StatusState = !result.ok ? { kind: 'unverified', reason: result.reason }
      : seen.some((f) => f.seq === result.body.seq && f.file.body !== (file as StatusFile).body) ? { kind: 'unverified', reason: 'rollback' }
      : { kind: 'verified', body: result.body };
    return { next, floor, write: floor && floor.seq > (kept?.seq ?? -1) ? JSON.stringify(floor.file) : null };
  }
  /** After a commit, best effort: copies the floor to localStorage, for a build from before DECISIONS 266, when the
   * copy there is lower. */
  private mirror(sigs: Sigs): void {
    const floor = this.floor;
    if (!floor || (restore(this.legacy(), sigs)?.seq ?? -1) >= floor.seq) return;
    try { this.d.storage?.setItem(this.key(), JSON.stringify(floor.file)); } catch { /* the shared floor is in IndexedDB */ }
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
        // read-write transaction, which IndexedDB runs one at a time across tabs and processes. The answer and the floor
        // it raises count only once that transaction has committed. One that aborts, fails or runs out of time closes
        // new operations until a read commits.
        const decide = (stored: string | null) => this.decide(file, stored, sigs);
        const d = await this.d.floorStore.update(this.d.net.id, decide)
          .catch((e: unknown) => (e instanceof FloorUnavailable ? MEMORY_FLOOR.update(this.d.net.id, decide) : null));
        if (!active()) return;
        if (d) { this.floor = d.floor; this.mirror(sigs); if (d.next.kind === 'verified') this.lastRead = asked; }
        this.update(d?.next ?? { kind: 'unverified', reason: 'storage' });
      } catch { if (active()) this.update({ kind: 'unverified', reason: 'unreachable' }); }
      finally {
        if (active()) {
          this.pending = null;
          this.timer = this.d.setTimeout(() => { void this.refresh(); }, STATUS_REFRESH_MS);
        }
      }
    })();
    return this.pending;
  }
}
