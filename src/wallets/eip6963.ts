// Ethereum wallets in this browser, found with EIP-6963 (LLD 3.11, PRD FR-W2).
//
// Why not window.ethereum: every injected wallet races to own that one
// property, so with MetaMask and Rabby (or Talisman, SubWallet) installed the
// page gets whichever wrote last, and the user cannot choose. EIP-6963 lets
// each wallet announce itself with a name, an icon and its own provider.
//
// - The page asks ("eip6963:requestProvider") and listens for announcements
//   for as long as the screen that needs Ethereum is open.
// - Announcements are checked before use: a provider with request(), a uuid, a
//   reverse-DNS id, a short name. The icon is kept only when it is a data: image
//   URI, because the CSP allows no image origin besides the app itself and a
//   remote icon would be a request to a third party.
// - window.ethereum is used only when nothing announced itself (older wallets,
//   and phone in-app browsers that predate EIP-6963), as one entry. When any
//   wallet announces, the legacy property is ignored, which is what removes
//   the race.

import type { Eip1193 } from '../bridge/evm.ts';

export interface EvmWallet {
  /** The announcement uuid, or 'legacy' for window.ethereum. */
  id: string;
  name: string;
  /** A data: image URI, or null. */
  icon: string | null;
  rdns: string;
  provider: Eip1193;
  legacy: boolean;
}

export interface EvmWindowLike {
  addEventListener?(type: string, fn: (e: unknown) => void): void;
  removeEventListener?(type: string, fn: (e: unknown) => void): void;
  dispatchEvent?(e: unknown): boolean;
  ethereum?: unknown;
  walletExtension?: { isNovaWallet?: boolean } | null;
}

export const ANNOUNCE = 'eip6963:announceProvider';
export const REQUEST = 'eip6963:requestProvider';

const ICON = /^data:image\/(png|jpeg|gif|webp|svg\+xml)[;,]/;
const RDNS = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const MAX_ICON = 200_000;

function isProvider(p: unknown): p is Eip1193 {
  return !!p && typeof p === 'object' && typeof (p as { request?: unknown }).request === 'function';
}

/** One announcement to a wallet entry, or null when anything about it is off. */
export function parseAnnouncement(e: unknown): EvmWallet | null {
  try {
    const detail = (e as { detail?: unknown } | null)?.detail as { info?: Record<string, unknown>; provider?: unknown } | undefined;
    const info = detail?.info;
    if (!info || !isProvider(detail.provider)) return null;
    const { uuid, name, rdns, icon } = info;
    if (typeof uuid !== 'string' || !uuid || uuid.length > 100) return null;
    if (typeof rdns !== 'string' || !RDNS.test(rdns) || rdns.length > 100) return null;
    if (typeof name !== 'string') return null;
    const clean = name.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!clean) return null;
    const okIcon = typeof icon === 'string' && icon.length <= MAX_ICON && ICON.test(icon) ? icon : null;
    return Object.freeze({ id: uuid, name: clean, icon: okIcon, rdns, provider: detail.provider, legacy: false });
  } catch {
    return null;
  }
}

/** A name for window.ethereum from the flags wallets set (any wallet may claim isMetaMask; it is only a label). */
export function legacyName(p: unknown, win: EvmWindowLike | null): string {
  const f = p as Record<string, unknown>;
  try {
    if (win?.walletExtension?.isNovaWallet === true || f.isNovaWallet === true) return 'Nova Wallet';
    if (f.isSubWallet === true) return 'SubWallet';
    if (f.isTalisman === true) return 'Talisman';
    if (f.isMetaMask === true) return 'MetaMask';
  } catch { /* fall through */ }
  return '';
}

export interface EvmWalletStoreDeps {
  /** Read on every request so the store follows the window it is given. */
  win(): EvmWindowLike | null;
  makeEvent(type: string): unknown;
}

export function browserEvent(type: string): unknown {
  return new Event(type);
}

export class EvmWalletStore {
  private readonly d: EvmWalletStoreDeps;
  private announced = new Map<string, EvmWallet>();
  private snap: readonly EvmWallet[] = [];
  private listeners = new Set<() => void>();
  private target: EvmWindowLike | null = null;

  constructor(d: EvmWalletStoreDeps) { this.d = d; }

  subscribe = (cb: () => void): (() => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  getSnapshot = (): readonly EvmWallet[] => this.snap;

  private onAnnounce = (e: unknown): void => {
    const w = parseAnnouncement(e);
    if (!w) return;
    // The same provider announced again under a new uuid replaces itself.
    for (const [k, v] of this.announced) if (v.provider === w.provider && k !== w.id) this.announced.delete(k);
    this.announced.set(w.id, w);
    this.recompute();
  };

  start(): void {
    const win = this.d.win();
    if (win && win !== this.target) {
      this.stop();
      try { win.addEventListener?.(ANNOUNCE, this.onAnnounce); this.target = win; } catch { /* no events: legacy only */ }
    }
    this.request();
  }

  /** Ask wallets to announce again (opening the picker); also re-reads window.ethereum. */
  request(): void {
    const win = this.d.win();
    try { win?.dispatchEvent?.(this.d.makeEvent(REQUEST)); } catch { /* ignore */ }
    this.recompute();
  }

  stop(): void {
    try { this.target?.removeEventListener?.(ANNOUNCE, this.onAnnounce); } catch { /* ignore */ }
    this.target = null;
  }

  private recompute(): void {
    let list: EvmWallet[] = [...this.announced.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    if (list.length === 0) {
      const win = this.d.win();
      let eth: unknown;
      try { eth = win?.ethereum; } catch { eth = undefined; }
      if (isProvider(eth)) list = [Object.freeze({ id: 'legacy', name: legacyName(eth, win), icon: null, rdns: '', provider: eth, legacy: true })];
    }
    const same = list.length === this.snap.length && list.every((w, i) => w.id === this.snap[i]!.id && w.provider === this.snap[i]!.provider);
    if (same) return;
    this.snap = Object.freeze(list);
    for (const cb of this.listeners) { try { cb(); } catch { /* ignore */ } }
  }
}

export interface ChainParams {
  chainId: number; chainName: string; rpcUrl: string; explorerUrl: string;
  nativeCurrency: Readonly<{ name: string; symbol: string; decimals: number }>;
}

function errorCode(e: unknown): number | null {
  const c = (e as { code?: unknown } | null)?.code;
  return typeof c === 'number' ? c : null;
}

/** Some wallets wrap the 4902 in a generic error: the real code is in data.originalError.code. */
function isUnknownChain(e: unknown): boolean {
  if (errorCode(e) === 4902) return true;
  const data = (e as { data?: unknown } | null)?.data;
  return typeof data === 'object' && data !== null && errorCode((data as { originalError?: unknown }).originalError) === 4902;
}

/**
 * Puts the wallet on the configured chain: switch, or add it when the wallet
 * does not know it (error 4902), then read the chain again. Throws
 * move.switchRejected when the person said no, move.wrongNetwork when the
 * wallet is still elsewhere afterwards.
 */
export async function ensureChain(p: Eip1193, c: ChainParams, isCurrent: () => boolean = () => true): Promise<void> {
  if (BigInt(await p.request({ method: 'eth_chainId' })) === BigInt(c.chainId)) return;
  if (!isCurrent()) throw new Error('move.cancelled');
  const chainId = `0x${c.chainId.toString(16)}`;
  try {
    await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
  } catch (e) {
    if (errorCode(e) === 4001) throw new Error('move.switchRejected');
    if (!isUnknownChain(e)) throw new Error('move.wrongNetwork');
    if (!isCurrent()) throw new Error('move.cancelled');
    try {
      await p.request({ method: 'wallet_addEthereumChain', params: [{
        chainId, chainName: c.chainName, rpcUrls: [c.rpcUrl], blockExplorerUrls: [c.explorerUrl],
        nativeCurrency: { ...c.nativeCurrency },
      }] });
    } catch (e2) {
      throw new Error(errorCode(e2) === 4001 ? 'move.switchRejected' : 'move.wrongNetwork');
    }
  }
  if (!isCurrent()) throw new Error('move.cancelled');
  if (BigInt(await p.request({ method: 'eth_chainId' })) !== BigInt(c.chainId)) throw new Error('move.wrongNetwork');
}
