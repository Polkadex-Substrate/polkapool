// M4 wallet controller: several extensions grouped, the signer only from the
// extension the account was picked from, the remembered account never
// silently replaced, stale answers dropped, refresh, and cross-tab sync that
// follows another tab without writing storage back (no echo loops).

import { describe, expect, test, vi } from 'vitest';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import type { InjectedAccountLike, InjectedWindowLike } from '../../src/wallets/injected.ts';
import { WalletController, type StorageEventLike, type WalletEventTarget } from '../../src/wallets/walletController.ts';
import { WALLET_KEYS } from '../../src/wallets/session.ts';
import { TESTNET } from '../../src/config/networks.ts';

const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const key = (b: number) => Uint8Array.from({ length: 32 }, () => b);
const A = encodeSs58(key(1), hash, 88), B = encodeSs58(key(2), hash, 88), C = encodeSs58(key(3), hash, 88);
const tick = () => new Promise((r) => setTimeout(r, 0));

function ext(accounts: InjectedAccountLike[], signer: object = {}) {
  const subs: Array<(a: InjectedAccountLike[]) => void> = [];
  let enables = 0;
  const e = {
    enable: async (_origin?: string) => {
      enables++;
      return { signer, accounts: { get: async () => accounts, subscribe: (cb: (a: InjectedAccountLike[]) => void) => { subs.push(cb); return () => { subs.splice(subs.indexOf(cb), 1); }; } } };
    },
  };
  return { e, signer, push: (a: InjectedAccountLike[]) => [...subs].forEach((cb) => cb(a)), subs, enables: () => enables };
}

/** One localStorage shared by "tabs"; a write fires a storage event in every OTHER tab, as browsers do. */
function sharedStorage() {
  const m = new Map<string, string>();
  const tabs: Array<{ fire: (e: StorageEventLike) => void; storage: ReturnType<typeof tabStorage> }> = [];
  let writes = 0;
  function tabStorage(self: () => unknown) {
    const notify = (k: string, before: string | undefined, after: string | undefined) => {
      if (before === after) return; // browsers fire only on a real change
      writes++;
      for (const t of tabs) if (t !== self()) t.fire({ key: k });
    };
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => { const b = m.get(k); m.set(k, v); notify(k, b, v); },
      removeItem: (k: string) => { const b = m.get(k); m.delete(k); notify(k, b, undefined); },
    };
  }
  function tab() {
    const listeners = new Set<(e: StorageEventLike) => void>();
    const events: WalletEventTarget = { addEventListener: (_t, fn) => { listeners.add(fn); }, removeEventListener: (_t, fn) => { listeners.delete(fn); } };
    const entry = { fire: (e: StorageEventLike) => { for (const fn of [...listeners]) fn(e); }, storage: null as unknown as ReturnType<typeof tabStorage> };
    entry.storage = tabStorage(() => entry);
    tabs.push(entry);
    return { events, storage: entry.storage, fire: entry.fire, listeners };
  }
  return { tab, m, writes: () => writes };
}

const mk = (win: InjectedWindowLike, storage = sharedStorage().tab().storage, events?: WalletEventTarget) =>
  new WalletController({ win, storage, hash, genesisHash: null, setTimeout: () => 0, ...(events ? { events } : {}) });

describe('several extensions, grouped', () => {
  test('accounts from two extensions are listed together with their source; each carries its own signer', async () => {
    const pjs = ext([{ address: A, name: 'Alice' }]), tal = ext([{ address: B }, { address: C }]);
    const w = mk({ injectedWeb3: { 'polkadot-js': pjs.e, talisman: tal.e } });
    expect(w.getSnapshot().extensions).toEqual(['polkadot-js', 'talisman']);
    await w.connect('talisman');
    await w.connect('polkadot-js');
    const s = w.getSnapshot();
    expect(s.enabled).toEqual(['talisman', 'polkadot-js']);
    expect(s.accounts.map((a) => [a.source, a.address])).toEqual([['talisman', B], ['talisman', C], ['polkadot-js', A]]);
    expect(s.accounts.find((a) => a.source === 'talisman')!.signer).toBe(tal.signer);
    expect(s.selected).toBeNull(); // three accounts: the user picks
    w.select(C, 'talisman');
    expect(w.getSnapshot().selected).toMatchObject({ address: C, source: 'talisman', signer: tal.signer });
  });
  test('the same key in two extensions is two rows; the signer is the picked extension\'s, never the other\'s', async () => {
    const pjs = ext([{ address: A }], { tag: 'pjs' }), tal = ext([{ address: A }], { tag: 'tal' });
    const w = mk({ injectedWeb3: { 'polkadot-js': pjs.e, talisman: tal.e } });
    await w.connect('polkadot-js'); await w.connect('talisman');
    expect(w.getSnapshot().selected).toMatchObject({ source: 'polkadot-js', signer: pjs.signer }); // first single account auto-picked
    w.select(A, 'talisman');
    expect(w.getSnapshot().selected!.signer).toBe(tal.signer);
    tal.push([]); // Talisman stops sharing it (locked, or access removed)
    const s = w.getSnapshot();
    expect(s.selected).toBeNull(); // not silently taken from polkadot.js
    expect(s.missing).toBe(true);
    expect(s).toMatchObject({ error: 'noAccounts', errorSource: 'talisman', status: 'connected' });
    tal.push([{ address: A }]);
    expect(w.getSnapshot()).toMatchObject({ selected: { source: 'talisman' }, missing: false, error: null });
  });
  test('a remembered account is not replaced by a single account from another extension', async () => {
    const pjs = ext([{ address: A }]), tal = ext([{ address: B }]);
    const tab = sharedStorage().tab();
    const w = mk({ injectedWeb3: { 'polkadot-js': pjs.e, talisman: tal.e } }, tab.storage);
    await w.connect('polkadot-js'); expect(w.getSnapshot().selected?.address).toBe(A);
    pjs.push([]);
    await w.connect('talisman');
    expect(w.getSnapshot()).toMatchObject({ selected: null, missing: true });
    expect(tab.storage.getItem(WALLET_KEYS.address)).toBe(A);
  });
  test('a remembered address with no remembered extension matches nothing (no signer from a guessed extension)', async () => {
    const tab = sharedStorage().tab();
    tab.storage.setItem(WALLET_KEYS.address, A);
    const x = ext([{ address: A }]);
    const w = mk({ injectedWeb3: { k: x.e } }, tab.storage);
    await w.connect('k');
    expect(w.getSnapshot()).toMatchObject({ selected: null, missing: true });
  });
  test('select without a source takes the first match; unknown pairs change nothing', async () => {
    const pjs = ext([{ address: A }, { address: B }]);
    const w = mk({ injectedWeb3: { k: pjs.e } }); await w.connect('k');
    w.select(B); expect(w.getSnapshot().selected?.address).toBe(B);
    w.select(A, 'other'); expect(w.getSnapshot().selected?.address).toBe(B);
  });
});

describe('stale answers', () => {
  test('an older request for the same extension that answers last is dropped', async () => {
    const releases: Array<() => void> = [];
    const first = ext([{ address: A }]), second = ext([{ address: B }]);
    let n = 0;
    const slow = { enable: async (o: string) => { const which = ++n === 1 ? first : second; await new Promise<void>((r) => releases.push(r)); return which.e.enable(o); } };
    const w = mk({ injectedWeb3: { k: slow } });
    const p1 = w.connect('k'), p2 = w.connect('k');
    releases[1]!(); await p2;
    releases[0]!(); await p1;
    expect(w.getSnapshot().accounts.map((a) => a.address)).toEqual([B]);
    expect(first.subs.length).toBe(0);
  });
  test('a request still open when Disconnect is pressed arrives into nothing; its failure is not shown either', async () => {
    let release!: () => void, fail!: () => void;
    const x = ext([{ address: A }]);
    const slow = { enable: async (o: string) => { await new Promise<void>((r) => { release = r; }); return x.e.enable(o); } };
    const bad = { enable: () => new Promise<never>((_r, rej) => { fail = () => rej(new Error('Rejected')); }) };
    const w = mk({ injectedWeb3: { k: slow, bad } });
    const p = w.connect('k'), q = w.connect('bad');
    w.disconnect(); release(); fail(); await p; await q;
    expect(w.getSnapshot()).toMatchObject({ status: 'idle', accounts: [], error: null, enabled: [] });
    expect(x.subs.length).toBe(0);
  });
  test('an account notification from a replaced subscription is ignored', async () => {
    const x = ext([{ address: A }]);
    const w = mk({ injectedWeb3: { k: x.e } });
    await w.connect('k');
    const oldCb = x.subs[0]!;
    await w.connect('k');
    oldCb([{ address: C }]);
    expect(w.getSnapshot().accounts.map((a) => a.address)).toEqual([A]);
  });
});

describe('accounts set to another network (#154)', () => {
  const MAINNET = '0x3920bcb4960a1eef5580cd5367ff3f430eef052774f78468852f7b9cb39f8a3c'; // Polkadex mainnet
  const onTestnet = (win: InjectedWindowLike, storage = sharedStorage().tab().storage, events?: WalletEventTarget) =>
    new WalletController({ win, storage, hash, genesisHash: TESTNET.genesisHash, setTimeout: () => 0, ...(events ? { events } : {}) });
  test('the snapshot counts them per extension, follows the extension\'s changes and forgets them on disconnect', async () => {
    const pjs = ext([{ address: A, genesisHash: MAINNET }, { address: B, genesisHash: MAINNET }]), tal = ext([{ address: C }]);
    const w = onTestnet({ injectedWeb3: { 'polkadot-js': pjs.e, talisman: tal.e } });
    expect(w.getSnapshot().otherNetwork).toEqual({});
    await w.connect('polkadot-js');
    expect(w.getSnapshot()).toMatchObject({ accounts: [], otherNetwork: { 'polkadot-js': 2 }, error: 'noAccounts', errorSource: 'polkadot-js' });
    await w.connect('talisman');
    expect(w.getSnapshot().otherNetwork).toEqual({ 'polkadot-js': 2, talisman: 0 });
    expect(w.getSnapshot().hiddenNetworks['polkadot-js']).toEqual({ mainnet: 2, testnet: 0, other: 0 });
    pjs.push([{ address: A }, { address: B, genesisHash: MAINNET }]); // A now allowed on any chain
    expect(w.getSnapshot().otherNetwork).toEqual({ 'polkadot-js': 1, talisman: 0 });
    expect(w.getSnapshot().accounts.map((a) => a.address)).toEqual([A, C]);
    w.disconnect();
    expect(w.getSnapshot().otherNetwork).toEqual({});
    expect(w.getSnapshot().hiddenNetworks).toEqual({});
  });
  test('a disconnect in another tab forgets them too', async () => {
    const store = sharedStorage(), t1 = store.tab(), t2 = store.tab();
    const win = { injectedWeb3: { k: ext([{ address: A, genesisHash: MAINNET }]).e } };
    const w1 = onTestnet(win, t1.storage, t1.events), w2 = onTestnet(win, t2.storage, t2.events);
    w1.start(); w2.start();
    await w1.connect('k'); await w2.connect('k');
    expect(w2.getSnapshot().otherNetwork).toEqual({ k: 1 });
    w1.disconnect();
    expect(w2.getSnapshot()).toMatchObject({ status: 'idle', enabled: [] });
    expect(w2.getSnapshot().otherNetwork).toEqual({});
    expect(w2.getSnapshot().hiddenNetworks).toEqual({});
  });
});

describe('refresh ("Account not listed?")', () => {
  test('asks every connected extension again and notices new ones', async () => {
    const win: InjectedWindowLike = {};
    const x = ext([{ address: A }]);
    win.injectedWeb3 = { k: x.e };
    const w = mk(win); await w.connect('k');
    const y = ext([]);
    win.injectedWeb3 = { k: x.e, late: y.e };
    w.refresh(); await tick();
    expect(x.enables()).toBe(2);
    expect(w.getSnapshot().extensions).toEqual(['k', 'late']);
    expect(y.enables()).toBe(0); // not connected yet: listed, not asked
  });
});

describe('cross-tab sync', () => {
  function twoTabs(win: InjectedWindowLike) {
    const store = sharedStorage();
    const t1 = store.tab(), t2 = store.tab();
    const w1 = new WalletController({ win, storage: t1.storage, hash, genesisHash: null, setTimeout: () => 0, events: t1.events });
    const w2 = new WalletController({ win, storage: t2.storage, hash, genesisHash: null, setTimeout: () => 0, events: t2.events });
    w1.start(); w2.start();
    return { store, t1, t2, w1, w2 };
  }
  test('a switch in one tab is followed in the other; a disconnect too; no write echoes back', async () => {
    const x = ext([{ address: A }, { address: B }]);
    const { store, w1, w2 } = twoTabs({ injectedWeb3: { k: x.e } });
    await w1.connect('k'); await w2.connect('k');
    w1.select(A, 'k');
    expect(w2.getSnapshot().selected?.address).toBe(A);
    const writes = store.writes();
    w2.select(B, 'k');
    expect(w1.getSnapshot().selected?.address).toBe(B);
    expect(store.writes() - writes).toBeLessThanOrEqual(2); // address and lastUsed from the one select; nothing written back by tab 1
    const before = store.writes();
    w1.disconnect();
    expect(w2.getSnapshot()).toMatchObject({ status: 'idle', selected: null, accounts: [], enabled: [] });
    expect(store.m.get(WALLET_KEYS.disconnected)).toBe('1');
    const afterDisconnect = store.writes();
    expect(afterDisconnect - before).toBeGreaterThan(0);
    await tick();
    expect(store.writes()).toBe(afterDisconnect); // tab 2 stayed quiet
  });
  test('a tab that has not connected the chosen extension connects it quietly and adopts the account', async () => {
    const x = ext([{ address: A }, { address: B }]);
    const { w1, w2 } = twoTabs({ injectedWeb3: { k: x.e } });
    await w1.connect('k');
    w1.select(B, 'k');
    await tick();
    expect(w2.getSnapshot().selected).toMatchObject({ address: B, source: 'k' });
  });
  test('irrelevant keys, an already-matching account, and a source that is not installed change nothing', async () => {
    const x = ext([{ address: A }, { address: B }]);
    const { t2, w1, w2 } = twoTabs({ injectedWeb3: { k: x.e } });
    await w1.connect('k'); await w2.connect('k'); w1.select(A, 'k');
    const snap = w2.getSnapshot();
    t2.fire({ key: 'polkapool:something:else' }); t2.fire({ key: WALLET_KEYS.address }); t2.fire({ key: null });
    expect(w2.getSnapshot()).toBe(snap);
    // A source this tab does not have: recomputed, nothing selected, nothing connected.
    const store = sharedStorage(); const t3 = store.tab();
    const w3 = new WalletController({ win: {}, storage: t3.storage, hash, genesisHash: null, setTimeout: () => 0, events: t3.events });
    w3.start();
    t3.storage.setItem(WALLET_KEYS.address, C); t3.storage.setItem(WALLET_KEYS.source, 'gone');
    t3.fire({ key: WALLET_KEYS.source });
    expect(w3.getSnapshot()).toMatchObject({ selected: null, status: 'idle' });
    // Cleared storage in another tab without an opt-out: this tab keeps its state.
    t3.storage.removeItem(WALLET_KEYS.address); t3.fire({ key: null });
    expect(w3.getSnapshot().selected).toBeNull();
    w3.stop(); expect(t3.listeners.size).toBe(0);
    t3.fire({ key: null }); // a stopped controller ignores events
  });
  test('a disconnect event in a tab with nothing connected writes and changes nothing', () => {
    const store = sharedStorage(); const t = store.tab();
    const w = new WalletController({ win: {}, storage: t.storage, hash, genesisHash: null, setTimeout: () => 0, events: t.events });
    w.start(); w.start(); // a second start does not add a second listener
    expect(t.listeners.size).toBe(1);
    const snap = w.getSnapshot(); const seen = vi.fn(); w.subscribe(seen);
    t.storage.setItem(WALLET_KEYS.disconnected, '1'); t.fire({ key: WALLET_KEYS.disconnected });
    expect(w.getSnapshot()).toBe(snap); expect(seen).not.toHaveBeenCalled();
  });
});
