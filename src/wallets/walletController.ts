// Connected Polkadex wallet, outside React (same pattern as the swap
// controller). Minimal for M2: list the injected extensions, enable one,
// pick an account, remember the choice (explorer session rules: a
// Disconnect is a persistent opt-out; only an explicit pick lifts it).
// The picker grouped by extension, Nova checks and the J7 handling are M4.

import { checkSs58, sameAccount, type Blake2b512 } from '../core/encoding/ss58.ts';
import { createWalletSession, pickSigningAccount, type StorageLike } from './session.ts';
import { enableExtension, listInjected, WalletError, type InjectedWindowLike, type PolkadexAccount } from './injected.ts';

export interface WalletSnapshot {
  extensions: string[];
  status: 'idle' | 'connecting' | 'connected' | 'error';
  error: WalletError['code'] | null;
  accounts: PolkadexAccount[];
  selected: PolkadexAccount | null;
}

export interface WalletDeps {
  win: InjectedWindowLike | null;
  storage: StorageLike;
  hash: Blake2b512;
  genesisHash: string | null;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout?(h: unknown): void;
}

export class WalletController {
  private readonly d: WalletDeps;
  private readonly session: ReturnType<typeof createWalletSession>;
  private listeners = new Set<() => void>();
  private snap: WalletSnapshot = { extensions: [], status: 'idle', error: null, accounts: [], selected: null };
  private stopAccounts: (() => void) | null = null;
  private timers: unknown[] = [];
  private stopped = false;

  constructor(d: WalletDeps) {
    this.d = d;
    const isSame = (a: string, b: string): boolean => sameAccount(a, b, d.hash);
    this.session = createWalletSession({ storage: d.storage, isSame, isValid: (a) => checkSs58(a, d.hash).ok });
    this.snap = { ...this.snap, extensions: listInjected(d.win) };
  }

  subscribe = (cb: () => void): (() => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  getSnapshot = (): WalletSnapshot => this.snap;

  private set(p: Partial<WalletSnapshot>): void {
    this.snap = { ...this.snap, ...p };
    for (const cb of this.listeners) { try { cb(); } catch { /* ignore */ } }
  }

  /** Extensions inject a moment after load; look again a few times (never write to window). */
  start(): void {
    this.stopped = false;
    const later = (fn: () => void, ms: number): void => { this.timers.push(this.d.setTimeout(() => { if (!this.stopped) fn(); }, ms)); };
    const look = (): void => {
      const ext = listInjected(this.d.win);
      if (ext.join(',') !== this.snap.extensions.join(',')) this.set({ extensions: ext });
    };
    for (const ms of [300, 1000, 3000]) later(look, ms);
    const prev = this.session.connected();
    const src = this.session.source();
    if (prev && src && !this.session.isDisconnected()) later(() => { void this.connect(src, true); }, 300);
  }

  /**
   * Ends this controller (unmount, or React StrictMode's mount-unmount-mount):
   * pending looks and the quiet reconnect are cancelled, so a remount never
   * asks the extension twice, and a connect still in flight is dropped.
   */
  stop(): void {
    this.stopped = true;
    for (const h of this.timers) { try { this.d.clearTimeout?.(h); } catch { /* ignore */ } }
    this.timers = [];
    if (this.stopAccounts) { try { this.stopAccounts(); } catch { /* ignore */ } this.stopAccounts = null; }
  }

  async connect(key: string, quiet = false): Promise<void> {
    if (this.stopped) return;
    this.set({ status: 'connecting', error: null });
    try {
      const r = await enableExtension(this.d.win, key, { hash: this.d.hash, genesisHash: this.d.genesisHash });
      if (this.stopped) return; // unmounted meanwhile: this controller is gone
      if (this.stopAccounts) this.stopAccounts();
      this.stopAccounts = r.subscribe((accounts) => this.onAccounts(accounts));
      this.onAccounts(r.accounts, key);
    } catch (e) {
      const code = e instanceof WalletError ? e.code : 'failed';
      this.set({ status: quiet ? 'idle' : 'error', error: quiet ? null : code });
    }
  }

  private onAccounts(accounts: PolkadexAccount[], source?: string): void {
    if (accounts.length === 0) { this.set({ status: 'error', error: 'noAccounts', accounts: [], selected: null }); return; }
    const remembered = this.session.connected();
    const preferred = source ?? this.snap.selected?.source ?? this.session.source();
    let selected = remembered ? pickSigningAccount(accounts, remembered, preferred, (a, b) => sameAccount(a, b, this.d.hash)) : null;
    // One account and no explicit opt-out: use it. Several: the user picks.
    if (!selected && accounts.length === 1 && !this.session.isDisconnected()) selected = accounts[0] ?? null;
    if (selected) this.session.select(selected.address, selected.source);
    this.set({ status: 'connected', error: null, accounts, selected });
  }

  select(address: string): void {
    const a = this.snap.accounts.find((x) => x.address === address) ?? null;
    if (!a) return;
    this.session.select(a.address, a.source);
    this.set({ selected: a });
  }

  disconnect(): void {
    if (this.stopAccounts) { this.stopAccounts(); this.stopAccounts = null; }
    this.session.disconnect();
    this.set({ status: 'idle', error: null, accounts: [], selected: null });
  }
}
