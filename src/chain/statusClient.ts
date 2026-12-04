import type { PolkadexNetworkConfig } from '../config/networks.ts';
import { STATUS_MESSAGE_KEYS } from '../copy/en.ts';
import { parseStatusBody, verifyStatus, type Feature, type SigVerifier, type StatusFile, type StatusState, type VerifyParams } from '../core/status/statusFile.ts';
import type { StorageLike } from '../core/activity/activity.ts';
import type { FloorStore } from './statusFloor.ts';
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
  /** The floor every tab and process shares, in IndexedDB (DECISIONS 266). When it fails, the floor stays in memory. */
  floorStore(): Promise<FloorStore>;
  load(url: string, signal: AbortSignal): Promise<unknown>; verifier(): Promise<SigVerifier>; now(): number;
  setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void;
}

type Sigs = Omit<VerifyParams, 'nowS' | 'lastSeq' | 'knownMessageKeys'>;
interface Floor { seq: number; file: StatusFile }

/** No shared store: the floor lives in the tab's memory and the localStorage copy, as with no storage before, the
 * first-visit risk DECISIONS 262 accepts. */
const MEMORY_FLOOR: FloorStore = { update: async (_network, decide) => decide(null) };

/** The floor a stored file sets. The schema, network and signatures are checked, the message key is not: a halt keeps
 * its floor after an upgrade retires its key (review of #143). Anything else sets none. */
function restore(raw: string | null, sigs: Sigs): Floor | null {
  try {
    if (!raw || raw.length > MAX_FILE_CHARS) return null;
    const file = JSON.parse(raw) as StatusFile, body = parseStatusBody(file.body);
    return body && verifyStatus(file, { ...sigs, knownMessageKeys: 'any', nowS: body.issuedAt, lastSeq: -1 }).ok ? { seq: body.seq, file } : null;
  } catch { return null; }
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
  private store: Promise<FloorStore> | null = null;
  private lastRead = -Infinity;
  private floor: Floor | null = null; // the highest signed file seen: the rollback floor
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
  private raise(f: Floor | null): void { if (f && f.seq > (this.floor?.seq ?? -1)) this.floor = f; }
  /** Inside the floor transaction, with no await: takes the highest of the stored record, the localStorage copy and
   * memory, checks the answer against it, and writes the floor back only when it is higher than the record. */
  private decide(file: unknown, stored: string | null, sigs: Sigs): { next: StatusState; write: string | null } {
    const kept = restore(stored, sigs);
    this.raise(kept); this.raise(restore(this.legacy(), sigs));
    const next = this.check(file, sigs);
    return { next, write: this.floor && this.floor.seq > (kept?.seq ?? -1) ? JSON.stringify(this.floor.file) : null };
  }
  /** The answer against the floor, with the message keys the app has copy for. */
  private check(file: unknown, sigs: Sigs): StatusState {
    const result = verifyStatus(file, { ...sigs, knownMessageKeys: STATUS_MESSAGE_KEYS, nowS: Math.floor(this.d.now() / 1000), lastSeq: this.floor?.seq ?? -1 });
    if (!result.ok) return { kind: 'unverified', reason: result.reason };
    const signed = file as StatusFile;
    if (this.floor && result.body.seq === this.floor.seq && signed.body !== this.floor.file.body) return { kind: 'unverified', reason: 'rollback' };
    this.floor = { seq: result.body.seq, file: signed };
    return { kind: 'verified', body: result.body };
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
        const [verify, store] = await Promise.all([this.d.verifier(), this.store ??= Promise.resolve().then(() => this.d.floorStore()).catch(() => MEMORY_FLOOR)]);
        if (!active()) return;
        const sigs: Sigs = { keys: this.d.net.status.publicKeys, threshold: this.d.net.status.threshold, network: this.d.net.id, verify };
        const file = await this.d.load(this.d.net.status.url, request.signal);
        if (!active()) return;
        // DECISIONS 266: the stored floor is read, the answer is checked against it and a higher floor is written in one
        // read-write transaction, which IndexedDB runs one at a time across tabs and processes. The answer counts only
        // once that transaction has committed, and one that aborts or fails closes new operations.
        const next = await store.update(this.d.net.id, (stored) => this.decide(file, stored, sigs))
          .then((d) => { this.mirror(sigs); return d.next; }, (): StatusState => ({ kind: 'unverified', reason: 'storage' }));
        if (!active()) return;
        if (next.kind === 'verified') this.lastRead = this.d.now();
        this.update(next);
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
