// Connected Polkadex wallet, outside React (same pattern as the swap
// controller). M4: several extensions at once, accounts grouped by the
// extension they came from, an explicit (address, extension) choice, and the
// explorer's lessons (pdexplorer/lib/wallet-session.js, wallet-picker.js):
//
// - Disconnect is a PERSISTENT opt-out; only an explicit pick lifts it, and a
//   remembered account is never silently replaced by another one.
// - The signer always comes from the extension the account was picked from.
//   The same key held in two extensions is two rows; if the chosen extension
//   stops sharing it, the account is "missing", never taken from the other.
// - Stale answers are dropped: every extension request carries a generation,
//   and Disconnect or a newer request for the same extension makes an older
//   answer arrive into nothing (the explorer's walletFetchGen lesson).
// - Cross-tab: another tab's connect, switch or disconnect arrives as a
//   storage event and is followed without writing storage back, so two tabs
//   never echo each other.
// - "Account not listed" has a way out: refresh() asks every connected
//   extension again (an extension only shares the accounts the user allowed).

import { checkSs58, sameAccount, type Blake2b512 } from '../core/encoding/ss58.ts';
import { createWalletSession, WALLET_KEYS, type StorageLike } from './session.ts';
import { enableExtension, listInjected, WalletError, type HiddenNetworks, type InjectedWindowLike, type PolkadexAccount } from './injected.ts';
import { detectEnvironment, type EnvWindowLike, type WalletEnvironment } from './environment.ts';

export interface WalletSnapshot {
  /** Extensions present in this browser (injectedWeb3 keys with enable()). */
  extensions: string[];
  /** Extensions that have shared accounts with this app, in the order they were connected. */
  enabled: string[];
  status: 'idle' | 'connecting' | 'connected' | 'error';
  /** The extension being asked right now. */
  pending: string | null;
  error: WalletError['code'] | null;
  /** The extension the error is about. */
  errorSource: string | null;
  /** Every usable account of every enabled extension, grouped by extension. */
  accounts: PolkadexAccount[];
  /** Per enabled extension, how many of its accounts are left out because it restricts them to another network (#154). */
  otherNetwork: Readonly<Record<string, number>>;
  /** Display counts by restriction, without hidden names or addresses. */
  hiddenNetworks: Readonly<Record<string, HiddenNetworks>>;
  selected: PolkadexAccount | null;
  /** The remembered account is not shared by its extension right now. */
  missing: boolean;
  env: WalletEnvironment;
}

export interface StorageEventLike { key: string | null }

export interface WalletEventTarget {
  addEventListener(type: 'storage', fn: (e: StorageEventLike) => void): void;
  removeEventListener(type: 'storage', fn: (e: StorageEventLike) => void): void;
}

export interface WalletDeps {
  win: InjectedWindowLike | null;
  storage: StorageLike;
  hash: Blake2b512;
  genesisHash: string | null;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout?(h: unknown): void;
  /** Where cross-tab storage events arrive (window); none in tests that do not need it. */
  events?: WalletEventTarget | null;
}

interface Enabled { accounts: PolkadexAccount[]; otherNetwork: number; hiddenNetworks: HiddenNetworks; stop: () => void }

const SYNC_KEYS: ReadonlySet<string> = new Set([WALLET_KEYS.address, WALLET_KEYS.source, WALLET_KEYS.disconnected]);

export class WalletController {
  private readonly d: WalletDeps;
  private readonly session: ReturnType<typeof createWalletSession>;
  private readonly same: (a: string, b: string) => boolean;
  private listeners = new Set<() => void>();
  private snap: WalletSnapshot;
  private enabled = new Map<string, Enabled>();
  private gens = new Map<string, number>();
  private epoch = 0;
  private timers: unknown[] = [];
  private stopped = false;
  private listening = false;

  constructor(d: WalletDeps) {
    this.d = d;
    this.same = (a: string, b: string): boolean => sameAccount(a, b, d.hash);
    this.session = createWalletSession({ storage: d.storage, isSame: this.same, isValid: (a) => checkSs58(a, d.hash).ok });
    this.snap = {
      extensions: listInjected(d.win), enabled: [], status: 'idle', pending: null, error: null, errorSource: null,
      accounts: [], otherNetwork: {}, hiddenNetworks: {}, selected: null, missing: false, env: detectEnvironment(d.win as EnvWindowLike | null),
    };
  }

  subscribe = (cb: () => void): (() => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  getSnapshot = (): WalletSnapshot => this.snap;

  private set(p: Partial<WalletSnapshot>): void {
    this.snap = { ...this.snap, ...p };
    for (const cb of this.listeners) { try { cb(); } catch { /* ignore */ } }
  }

  /** Check injected providers without enabling them or reading accounts. */
  detectExtensions = (): void => {
    const ext = listInjected(this.d.win);
    if (ext.join(',') !== this.snap.extensions.join(',')) this.set({ extensions: ext, env: detectEnvironment(this.d.win as EnvWindowLike | null) });
  };

  /** Extensions inject a moment after load; look again a few times (never write to window). */
  start(): void {
    this.stopped = false;
    const later = (fn: () => void, ms: number): void => { this.timers.push(this.d.setTimeout(() => { if (!this.stopped) fn(); }, ms)); };
    for (const ms of [300, 1000, 3000]) later(this.detectExtensions, ms);
    const prev = this.session.connected();
    const src = this.session.source();
    if (prev && src && !this.session.isDisconnected()) later(() => { void this.connect(src, true); }, 300);
    if (this.d.events && !this.listening) { this.d.events.addEventListener('storage', this.onStorage); this.listening = true; }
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
    this.stopAll();
    if (this.listening) { this.d.events!.removeEventListener('storage', this.onStorage); this.listening = false; }
  }

  private stopAll(): void {
    for (const e of this.enabled.values()) { try { e.stop(); } catch { /* ignore */ } }
    this.enabled.clear();
  }

  /** Asks one extension for its accounts; `quiet` is a reconnect nobody clicked, so its failure is not shown. */
  async connect(key: string, quiet = false): Promise<void> {
    if (this.stopped) return;
    const epoch = this.epoch;
    const gen = (this.gens.get(key) ?? 0) + 1;
    this.gens.set(key, gen);
    const current = (): boolean => !this.stopped && epoch === this.epoch && this.gens.get(key) === gen;
    this.set({ status: 'connecting', pending: key, error: null, errorSource: null });
    try {
      const r = await enableExtension(this.d.win, key, { hash: this.d.hash, genesisHash: this.d.genesisHash });
      if (!current()) { r.unsubscribe(); return; } // a newer request, a disconnect, or an unmount won
      this.enabled.get(key)?.stop();
      const entry: Enabled = { accounts: r.accounts, otherNetwork: r.otherNetwork, hiddenNetworks: r.hiddenNetworks, stop: r.unsubscribe };
      this.enabled.set(key, entry);
      // A replaced or disconnected subscription is stopped, and a stopped one never calls back (injected.ts).
      entry.stop = r.subscribe((accounts, otherNetwork, hiddenNetworks) => {
        entry.accounts = accounts;
        entry.otherNetwork = otherNetwork;
        entry.hiddenNetworks = hiddenNetworks;
        this.recompute(null, key);
      });
      this.recompute(null, key);
    } catch (e) {
      if (!current()) return;
      const code = e instanceof WalletError ? e.code : 'failed';
      this.recompute(quiet ? null : { code, source: key });
    }
  }

  /** Ask every connected extension again and look for new ones ("Account not listed? Refresh"). */
  refresh(): void {
    this.detectExtensions();
    for (const key of [...this.enabled.keys()]) void this.connect(key, true);
  }

  /**
   * Works out the snapshot from the enabled extensions and the session. Writes
   * to the session only for an automatic first pick (nothing remembered, no
   * opt-out, exactly one account), never otherwise.
   */
  private recompute(error: { code: WalletError['code']; source: string } | null, from: string | null = null): void {
    const accounts: PolkadexAccount[] = [];
    const otherNetwork: Record<string, number> = {};
    const hiddenNetworks: Record<string, HiddenNetworks> = {};
    for (const [key, e] of this.enabled) {
      accounts.push(...e.accounts);
      otherNetwork[key] = e.otherNetwork;
      hiddenNetworks[key] = e.hiddenNetworks;
    }
    let selected = this.matchRemembered(accounts);
    if (!selected && accounts.length === 1 && this.session.mayAutoPick()) {
      selected = accounts[0]!;
      this.session.select(selected.address, selected.source);
    }
    const remembered = !!this.session.connected();
    const emptyFrom = from !== null && this.enabled.get(from)!.accounts.length === 0;
    const err = error ?? (emptyFrom ? { code: 'noAccounts' as const, source: from } : null);
    this.set({
      enabled: [...this.enabled.keys()], accounts, otherNetwork, hiddenNetworks, selected, missing: remembered && !selected && accounts.length > 0,
      pending: null, error: err?.code ?? null, errorSource: err?.source ?? null,
      status: accounts.length > 0 ? 'connected' : err ? 'error' : 'idle',
    });
  }

  /** The remembered account, from the remembered extension only (signer locality). */
  private matchRemembered(accounts: readonly PolkadexAccount[]): PolkadexAccount | null {
    const addr = this.session.connected();
    if (!addr) return null;
    const src = this.session.source();
    return accounts.find((a) => this.same(a.address, addr) && a.source === src) ?? null;
  }

  /** An explicit pick: the only way past a Disconnect. `source` picks between the same key in two extensions. */
  select(address: string, source?: string): void {
    const a = this.snap.accounts.find((x) => x.address === address && (source === undefined || x.source === source)) ?? null;
    if (!a) return;
    this.session.select(a.address, a.source);
    this.set({ selected: a, missing: false });
  }

  disconnect(): void {
    this.epoch++;
    this.stopAll();
    this.session.disconnect();
    this.set({ status: 'idle', pending: null, error: null, errorSource: null, enabled: [], accounts: [], otherNetwork: {}, hiddenNetworks: {}, selected: null, missing: false });
  }

  /** Another tab changed the wallet: follow it, never writing storage back. */
  private onStorage = (e: StorageEventLike): void => {
    if (this.stopped || (e.key !== null && !SYNC_KEYS.has(e.key))) return;
    if (this.session.isDisconnected() || !this.session.connected()) {
      if (this.session.isDisconnected() && (this.enabled.size > 0 || this.snap.selected)) {
        this.epoch++;
        this.stopAll();
        this.set({ status: 'idle', pending: null, error: null, errorSource: null, enabled: [], accounts: [], otherNetwork: {}, hiddenNetworks: {}, selected: null, missing: false });
      }
      return;
    }
    const match = this.matchRemembered(this.snap.accounts);
    if (match) { if (match !== this.snap.selected) this.set({ selected: match, missing: false }); return; }
    const src = this.session.source();
    if (src && !this.enabled.has(src) && this.snap.extensions.includes(src)) { void this.connect(src, true); return; }
    this.recompute(null);
  };
}
