import type { PolkadexNetworkConfig } from '../config/networks.ts';
import { STATUS_MESSAGE_KEYS } from '../copy/en.ts';
import { parseStatusBody, verifyStatus, type Feature, type SigVerifier, type StatusFile, type StatusState, type VerifyParams } from '../core/status/statusFile.ts';
import type { StorageLike } from '../core/activity/activity.ts';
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
  load(url: string, signal: AbortSignal): Promise<unknown>; verifier(): Promise<SigVerifier>; now(): number;
  setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void;
}

/** Network failures close new operations. Cached signatures only establish
 * the rollback floor; they never authorize a fresh visit without a fetch.
 * A file's minCommit is never compared with the build (DECISIONS 263). */
export class StatusClient {
  private readonly d: StatusClientDeps;
  private state: StatusState;
  private listeners = new Set<() => void>();
  private stopped = true;
  private timer: unknown = null;
  private request: AbortController | null = null;
  private pending: Promise<void> | null = null;
  private lastRead = -Infinity;
  private lastSeq = -1;
  private lastBody: string | null = null;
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
  /** Raises the rollback floor to a verified file in storage, where another tab may have put a newer one. Never lowers it.
   * The schema, network and signatures are checked, the message key is not: a halt keeps its floor after an upgrade
   * retires its key (review of #143). */
  private raiseFloor(p: Omit<VerifyParams, 'nowS' | 'lastSeq' | 'knownMessageKeys'>): void {
    try {
      const raw = this.d.storage?.getItem(this.key());
      if (!raw || raw.length > MAX_FILE_CHARS) return;
      const file = JSON.parse(raw) as StatusFile, body = parseStatusBody(file.body);
      if (body && body.seq > this.lastSeq && verifyStatus(file, { ...p, knownMessageKeys: 'any', nowS: body.issuedAt, lastSeq: this.lastSeq }).ok) {
        this.lastSeq = body.seq; this.lastBody = file.body;
      }
    } catch { /* unreadable cache cannot establish an authorization */ }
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
        const params = { keys: this.d.net.status.publicKeys, threshold: this.d.net.status.threshold, network: this.d.net.id, verify };
        this.raiseFloor(params);
        const file = await this.d.load(this.d.net.status.url, request.signal);
        if (!active()) return;
        // A halt this tab's storage shows is never lowered: the read of the stored floor, the compare and the write
        // below sit in one task, with no await between them. The HTML spec gives localStorage no lock across processes,
        // and a write from a tab in another process can reach this tab's storage late, so this narrows the race to that
        // delay. An answer older than the stored file fails as rollback and writes nothing, and the next verified read
        // of the live file restores the floor.
        this.raiseFloor(params);
        const result = verifyStatus(file, { ...params, knownMessageKeys: STATUS_MESSAGE_KEYS, nowS: Math.floor(this.d.now() / 1000), lastSeq: this.lastSeq });
        if (!result.ok) { this.update({ kind: 'unverified', reason: result.reason }); return; }
        const signed = file as StatusFile, body = result.body;
        if (body.seq === this.lastSeq && this.lastBody !== null && signed.body !== this.lastBody) {
          this.update({ kind: 'unverified', reason: 'rollback' }); return;
        }
        this.lastSeq = body.seq; this.lastBody = signed.body;
        try { this.d.storage?.setItem(this.key(), JSON.stringify(signed)); } catch { /* memory still preserves the rollback floor */ }
        this.lastRead = this.d.now(); this.update({ kind: 'verified', body });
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
