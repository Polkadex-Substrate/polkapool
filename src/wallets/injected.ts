// Minimal Polkadex wallet connection through the injected-extension
// interface (LLD 3.11), read directly from window.injectedWeb3 so no wallet
// library is in the bundle. The grouped picker (M4) is built on these in
// walletController.ts; the signatures are the LLD's.
//
// - Absent and empty mean the same thing (UX rule 7.1): a missing
//   window.injectedWeb3 is treated as "no extensions", locally, without ever
//   writing to window (writing {} would stop a late-injecting extension from
//   being noticed).
// - Accounts are re-encoded to Polkadex addresses (prefix 88) by public key;
//   accounts that are not 32-byte keys (Ethereum-type) or that the extension
//   restricts to another network are left out. Those restricted to another
//   network are counted, so the picker can say why they are missing (#154).
// - Nothing here holds keys. The signer is the extension's.

import { decodeAnySs58, encodeSs58, type Blake2b512 } from '../core/encoding/ss58.ts';

export type ExtensionKey = 'polkadot-js' | 'talisman' | 'subwallet-js' | 'nova' | string;

export interface InjectedAccountLike { address: string; name?: string; type?: string; genesisHash?: string | null }

export interface InjectedExtensionLike {
  accounts: {
    get(anyType?: boolean): Promise<InjectedAccountLike[]>;
    subscribe?(cb: (a: InjectedAccountLike[]) => void): (() => void) | Promise<() => void>;
  };
  signer: unknown;
}

export interface InjectedWindowLike {
  injectedWeb3?: Record<string, { enable?: (origin: string) => Promise<InjectedExtensionLike>; version?: string } | undefined> | null;
}

export interface PolkadexAccount { address: string; source: ExtensionKey; name?: string; signer: unknown }

export const APP_NAME = 'Polkapool';

/** Keys of window.injectedWeb3 that offer enable(); [] when there are none. */
export function listInjected(win: InjectedWindowLike | null | undefined): ExtensionKey[] {
  let map: InjectedWindowLike['injectedWeb3'];
  try { map = win?.injectedWeb3; } catch { return []; }
  if (!map || typeof map !== 'object') return [];
  return Object.keys(map).filter((k) => typeof map?.[k]?.enable === 'function').sort();
}

export interface AccountRules { hash: Blake2b512; genesisHash: string | null }

/**
 * The extension's accounts as Polkadex accounts, without those this app cannot use. `otherNetwork` counts the keys
 * left out only because the extension restricts them to another network (#154), not a key that is also listed.
 */
function readAccounts(list: readonly InjectedAccountLike[], source: ExtensionKey, signer: unknown, r: AccountRules): { accounts: PolkadexAccount[]; otherNetwork: number } {
  const accounts: PolkadexAccount[] = [];
  const seen = new Set<string>();
  const elsewhere = new Set<string>();
  for (const a of list) {
    if (!a || typeof a.address !== 'string') continue;
    if (a.type === 'ethereum' || a.type === 'ecdsa') continue;
    const d = decodeAnySs58(a.address, r.hash);
    if (!d.ok) continue;
    const address = encodeSs58(d.publicKey, r.hash);
    if (a.genesisHash && r.genesisHash && a.genesisHash.toLowerCase() !== r.genesisHash.toLowerCase()) { elsewhere.add(address); continue; }
    if (seen.has(address)) continue;
    seen.add(address);
    accounts.push({ address, source, ...(a.name ? { name: a.name } : {}), signer });
  }
  for (const address of seen) elsewhere.delete(address);
  return { accounts, otherNetwork: elsewhere.size };
}

/** Extension accounts to Polkadex accounts; unusable ones are left out. */
export function toPolkadexAccounts(list: readonly InjectedAccountLike[], source: ExtensionKey, signer: unknown, r: AccountRules): PolkadexAccount[] {
  return readAccounts(list, source, signer, r).accounts;
}

export class WalletError extends Error {
  readonly code: 'noExtension' | 'rejected' | 'noAccounts' | 'failed';
  constructor(code: WalletError['code'], message: string) {
    super(message);
    this.name = 'WalletError';
    this.code = code;
  }
}

/**
 * Asks one extension for access; the extension shows its own approval prompt.
 * `otherNetwork`, in the answer and in each change, counts the accounts it restricts to another network (#154).
 */
export async function enableExtension(
  win: InjectedWindowLike | null | undefined, key: ExtensionKey, r: AccountRules, appName = APP_NAME,
): Promise<{
  accounts: PolkadexAccount[]; otherNetwork: number; unsubscribe: () => void;
  subscribe: (cb: (a: PolkadexAccount[], otherNetwork: number) => void) => () => void;
}> {
  const entry = win?.injectedWeb3?.[key];
  if (!entry || typeof entry.enable !== 'function') throw new WalletError('noExtension', `extension ${key} is not available`);
  let ext: InjectedExtensionLike;
  try {
    ext = await entry.enable(appName);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new WalletError(/reject|cancel|denied|not allowed/i.test(msg) ? 'rejected' : 'failed', msg);
  }
  const raw = await ext.accounts.get(false);
  const { accounts, otherNetwork } = readAccounts(raw, key, ext.signer, r);
  const unsubs: Array<() => void> = [];
  const subscribe = (cb: (a: PolkadexAccount[], otherNetwork: number) => void): (() => void) => {
    if (typeof ext.accounts.subscribe !== 'function') return () => {};
    let active = true;
    let unsub: (() => void) | null = null;
    const res = ext.accounts.subscribe((list) => {
      if (!active) return;
      const now = readAccounts(list, key, ext.signer, r);
      cb(now.accounts, now.otherNetwork);
    });
    if (typeof res === 'function') unsub = res;
    else Promise.resolve(res).then((u) => { if (active) unsub = u; else u(); }, () => {});
    const stop = (): void => { active = false; if (unsub) { try { unsub(); } catch { /* ignore */ } } };
    unsubs.push(stop);
    return stop;
  };
  return { accounts, otherNetwork, unsubscribe: () => { for (const u of unsubs) u(); }, subscribe };
}

/** LLD 3.11 signature: account changes from one extension. */
export function subscribeAccounts(
  ext: { subscribe: (cb: (a: PolkadexAccount[]) => void) => () => void }, cb: (a: PolkadexAccount[]) => void,
): () => void {
  return ext.subscribe(cb);
}
