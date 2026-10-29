// Who is connected (port of pdexplorer/lib/wallet-session.js, 2026-10-28).
// Same lifecycle: Disconnect writes a PERSISTENT opt-out, select() is the only
// place it is lifted, every storage call is wrapped (Safari private mode and a
// full quota throw). Changes from the explorer: storage keys renamed to
// polkapool:*; there is no discussion session to revoke, so that hook is a
// generic onAccountChange used to cancel open quotes and review sheets
// (LLD 3.11).

export const WALLET_KEYS = Object.freeze({
  address: 'polkapool:wallet:address',
  lastUsed: 'polkapool:wallet:lastUsed',
  source: 'polkapool:wallet:source',
  disconnected: 'polkapool:wallet:disconnected',
});

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function safeGet(s: StorageLike, k: string): string { try { return s.getItem(k) || ''; } catch { return ''; } }
function safeSet(s: StorageLike, k: string, v: string): void { try { s.setItem(k, v); } catch { /* ignore */ } }
function safeDel(s: StorageLike, k: string): void { try { s.removeItem(k); } catch { /* ignore */ } }

export interface SessionChange { previous: string; current: string; reason: 'select' | 'disconnect' }

export interface WalletSessionOptions {
  storage: StorageLike;
  toAddress?: (a: string) => string;
  isSame?: (a: string, b: string) => boolean;
  isValid?: (a: string) => boolean;
  onAccountChange?: (c: SessionChange) => void;
}

export function createWalletSession(o: WalletSessionOptions) {
  const storage = o.storage;
  const toAddress = o.toAddress ?? ((a: string) => a);
  const isSame = o.isSame ?? ((a: string, b: string) => a === b);
  const isValid = o.isValid ?? ((a: string) => !!a);
  const onChange = o.onAccountChange ?? (() => {});
  const get = (k: string): string => safeGet(storage, k);

  function connected(): string {
    const v = get(WALLET_KEYS.address);
    if (!v) return '';
    const pdex = toAddress(v);
    if (pdex && pdex !== v) { safeSet(storage, WALLET_KEYS.address, pdex); return pdex; }
    return v;
  }
  const source = (): string => get(WALLET_KEYS.source);
  const lastUsed = (): string => get(WALLET_KEYS.lastUsed);
  const isDisconnected = (): boolean => get(WALLET_KEYS.disconnected) === '1';
  const mayAutoPick = (): boolean => !connected() && !isDisconnected();

  function select(address: string, src = ''): { changed: boolean; previous: string; rejected?: true } {
    if (!isValid(address)) return { changed: false, previous: connected(), rejected: true };
    const previous = connected();
    const next = toAddress(address);
    const addressChanged = !previous || !isSame(previous, next);
    const sourceChanged = (src || '') !== source();
    safeSet(storage, WALLET_KEYS.address, next);
    if (src) safeSet(storage, WALLET_KEYS.source, src); else safeDel(storage, WALLET_KEYS.source);
    safeSet(storage, WALLET_KEYS.lastUsed, next);
    safeDel(storage, WALLET_KEYS.disconnected);
    const changed = addressChanged || sourceChanged;
    if (changed) onChange({ previous, current: next, reason: 'select' });
    return { changed, previous };
  }

  function disconnect(): { changed: boolean; previous: string } {
    const previous = connected();
    safeDel(storage, WALLET_KEYS.address);
    safeDel(storage, WALLET_KEYS.source);
    safeDel(storage, WALLET_KEYS.lastUsed);
    safeSet(storage, WALLET_KEYS.disconnected, '1');
    if (previous) onChange({ previous, current: '', reason: 'disconnect' });
    return { changed: !!previous, previous };
  }

  return { connected, source, lastUsed, isDisconnected, mayAutoPick, select, disconnect };
}

export interface AccountLike { address: string; source: string }

/** The account to sign with: matched by public key (isSame), preferring the extension it was picked from. */
export function pickSigningAccount<A extends AccountLike>(accounts: readonly A[], address: string, preferredSource: string, isSame: (a: string, b: string) => boolean): A | null {
  const list = accounts.filter((a) => a && isSame(a.address, address));
  if (!list.length) return null;
  return list.find((a) => preferredSource && a.source === preferredSource) ?? list[0] ?? null;
}

export function orderSources(keys: readonly string[], preferred: string): string[] {
  const all = [...keys];
  if (!preferred || !all.includes(preferred)) return all;
  return [preferred, ...all.filter((k) => k !== preferred)];
}
