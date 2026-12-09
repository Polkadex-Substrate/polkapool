// Minimal wallet connection (LLD 3.11): window.injectedWeb3 read directly,
// absent treated as empty without writing to window (UX rule 7.1), accounts
// re-encoded to prefix 88 by key, Ethereum-type and other-network accounts
// left out (the other-network ones counted, #154), and the controller's
// remember / disconnect rules.

import { describe, expect, test, vi } from 'vitest';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { enableExtension, listInjected, subscribeAccounts, toPolkadexAccounts, WalletError, type InjectedAccountLike, type InjectedWindowLike } from '../../src/wallets/injected.ts';
import { WalletController } from '../../src/wallets/walletController.ts';
import { TESTNET } from '../../src/config/networks.ts';

const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const key = (b: number) => Uint8Array.from({ length: 32 }, () => b);
const A42 = encodeSs58(key(1), hash, 42);
const A88 = encodeSs58(key(1), hash, 88);
const B0 = encodeSs58(key(2), hash, 0);
const B88 = encodeSs58(key(2), hash, 88);
const rules = { hash, genesisHash: TESTNET.genesisHash };

function ext(accounts: InjectedAccountLike[], o: { reject?: string; subscribe?: boolean; asyncUnsub?: boolean } = {}) {
  const subs: Array<(a: InjectedAccountLike[]) => void> = [];
  let enabledWith = '';
  const e = {
    enable: async (origin: string) => {
      enabledWith = origin;
      if (o.reject) throw new Error(o.reject);
      return {
        signer: { tag: 'signer' },
        accounts: {
          get: async () => accounts,
          ...(o.subscribe === false ? {} : {
            subscribe: (cb: (a: InjectedAccountLike[]) => void) => {
              subs.push(cb);
              const un = () => { subs.splice(subs.indexOf(cb), 1); };
              return o.asyncUnsub ? Promise.resolve(un) : un;
            },
          }),
        },
      };
    },
  };
  return { e, push: (a: InjectedAccountLike[]) => subs.forEach((cb) => cb(a)), subs, origin: () => enabledWith };
}

describe('listInjected (UX rule 7.1)', () => {
  test('absent, null, or throwing means none; only entries with enable()', () => {
    expect(listInjected(null)).toEqual([]);
    expect(listInjected({})).toEqual([]);
    expect(listInjected({ injectedWeb3: null })).toEqual([]);
    const throwing = Object.defineProperty({}, 'injectedWeb3', { get() { throw new Error('denied'); } }) as InjectedWindowLike;
    expect(listInjected(throwing)).toEqual([]);
    expect(listInjected({ injectedWeb3: { talisman: ext([]).e, 'polkadot-js': ext([]).e, broken: {}, gone: undefined } })).toEqual(['polkadot-js', 'talisman']);
  });
  test('reading never writes to window', () => {
    const win: InjectedWindowLike = {};
    listInjected(win);
    expect('injectedWeb3' in win).toBe(false);
  });
});

describe('accounts', () => {
  test('re-encoded to Polkadex addresses by key; duplicates, Ethereum-type, other-network and garbage left out', () => {
    const list = toPolkadexAccounts([
      { address: A42, name: 'Alice' }, { address: A88 }, { address: B0, type: 'sr25519', genesisHash: TESTNET.genesisHash },
      { address: '0x1234567890123456789012345678901234567890', type: 'ethereum' }, { address: B88, type: 'ecdsa' },
      { address: B88, genesisHash: '0xother' }, { address: 'nonsense' }, null as unknown as InjectedAccountLike,
    ], 'polkadot-js', 'S', rules);
    expect(list).toEqual([{ address: A88, source: 'polkadot-js', name: 'Alice', signer: 'S' }, { address: B88, source: 'polkadot-js', signer: 'S' }]);
    expect(toPolkadexAccounts([{ address: B88, genesisHash: '0xother' }], 'x', 'S', { hash, genesisHash: null })).toHaveLength(1);
  });
});

describe('enableExtension', () => {
  test('a late account notification after unsubscribe is ignored', async () => {
    let notify!: (accounts: InjectedAccountLike[]) => void;
    const r = await enableExtension({ injectedWeb3: { k: { enable: async () => ({ signer: {}, accounts: {
      get: async () => [{ address: A42 }], subscribe: (cb) => { notify = cb; return () => {}; },
    } }) } } }, 'k', rules);
    const callback = vi.fn(), off = r.subscribe(callback); off(); notify([{ address: B0 }]); expect(callback).not.toHaveBeenCalled();
  });
  test('an asynchronously rejected subscription can still be safely disposed', async () => {
    const r = await enableExtension({ injectedWeb3: { k: { enable: async () => ({ signer: {}, accounts: {
      get: async () => [{ address: A42 }], subscribe: async () => { throw new Error('disconnected'); },
    } }) } } }, 'k', rules);
    const callback = vi.fn(), off = r.subscribe(callback); await new Promise((r) => setTimeout(r, 0));
    off(); r.unsubscribe(); expect(callback).not.toHaveBeenCalled();
  });
  test('accounts the extension sets to another network stay out and are counted once per key, in the answer and in each change (#154)', async () => {
    const MAINNET = '0x3920bcb4960a1eef5580cd5367ff3f430eef052774f78468852f7b9cb39f8a3c'; // Polkadex mainnet
    const C0 = encodeSs58(key(3), hash, 0), D88 = encodeSs58(key(4), hash, 88);
    const x = ext([
      { address: A42, name: 'Alice' },
      { address: B88, genesisHash: MAINNET }, { address: B0, genesisHash: MAINNET }, // one key twice: one account
      { address: C0, genesisHash: MAINNET },
      { address: A88, genesisHash: MAINNET }, // also shared for this network, so it is listed, not missing
      { address: '0x1234567890123456789012345678901234567890', type: 'ethereum', genesisHash: MAINNET }, // never usable here
      { address: 'nonsense', genesisHash: MAINNET },
      { address: D88, genesisHash: TESTNET.genesisHash },
    ]);
    const r = await enableExtension({ injectedWeb3: { 'polkadot-js': x.e } }, 'polkadot-js', rules);
    expect(r.accounts.map((a) => a.address)).toEqual([A88, D88]);
    expect(r.otherNetwork).toBe(2);
    const got: Array<[string[], number]> = [];
    r.subscribe((a, n) => got.push([a.map((y) => y.address), n]));
    x.push([{ address: B88 }, { address: C0, genesisHash: MAINNET }]); // B now allowed on any chain
    x.push([]);
    expect(got).toEqual([[[B88], 1], [[], 0]]);
    r.unsubscribe();
    const open = await enableExtension({ injectedWeb3: { k: ext([{ address: B88, genesisHash: MAINNET }]).e } }, 'k', { hash, genesisHash: null });
    expect([open.accounts.length, open.otherNetwork]).toEqual([1, 0]); // no network configured: nothing is left out for it
  });
  test('asks with the app name, returns accounts and the signer; subscription delivers changes and stops', async () => {
    const x = ext([{ address: A42 }]);
    const r = await enableExtension({ injectedWeb3: { 'polkadot-js': x.e } }, 'polkadot-js', rules);
    expect(x.origin()).toBe('Polkapool');
    expect(r.accounts).toEqual([{ address: A88, source: 'polkadot-js', signer: { tag: 'signer' } }]);
    const got: string[][] = [];
    const stop = subscribeAccounts(r, (a) => got.push(a.map((y) => y.address)));
    x.push([{ address: B0 }]);
    stop();
    x.push([{ address: A42 }]);
    expect(got).toEqual([[B88]]);
    expect(x.subs.length).toBe(0);
    r.unsubscribe();
  });
  test('async unsubscribe and extensions without subscribe', async () => {
    const x = ext([{ address: A42 }], { asyncUnsub: true });
    const r = await enableExtension({ injectedWeb3: { k: x.e } }, 'k', rules);
    const stop = r.subscribe(() => {});
    stop(); // before the promise resolved: unsubscribed when it does
    await new Promise((res) => setTimeout(res, 0));
    expect(x.subs.length).toBe(0);
    const stop2 = r.subscribe(() => {});
    await new Promise((res) => setTimeout(res, 0));
    stop2();
    expect(x.subs.length).toBe(0);
    const y = ext([], { subscribe: false });
    const r2 = await enableExtension({ injectedWeb3: { k: y.e } }, 'k', rules);
    expect(r2.subscribe(() => {})()).toBeUndefined();
  });
  test('errors: missing extension, the person said no, anything else', async () => {
    await expect(enableExtension({}, 'k', rules)).rejects.toMatchObject({ code: 'noExtension' });
    await expect(enableExtension({ injectedWeb3: { k: ext([], { reject: 'Rejected by user' }).e } }, 'k', rules)).rejects.toMatchObject({ code: 'rejected' });
    await expect(enableExtension({ injectedWeb3: { k: ext([], { reject: 'boom' }).e } }, 'k', rules)).rejects.toMatchObject({ code: 'failed' });
    const thrower = { enable: async () => { throw 'plain'; } };
    await expect(enableExtension({ injectedWeb3: { k: thrower } }, 'k', rules)).rejects.toBeInstanceOf(WalletError);
  });
});

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, m };
}
const now = (fn: () => void) => { fn(); return 0; };

describe('WalletController', () => {
  test('expired discovery timers and invalid selections do not change the wallet', async () => {
    const callbacks: Array<() => void> = [], win: InjectedWindowLike = {};
    const w = new WalletController({ win, storage: memory(), hash, genesisHash: null, setTimeout: (cb) => callbacks.push(cb) });
    w.start(); w.stop(); w.disconnect(); win.injectedWeb3 = { k: ext([{ address: A42 }]).e }; callbacks.forEach((cb) => cb());
    expect(w.getSnapshot().extensions).toEqual([]); w.select('not-an-account'); expect(w.getSnapshot().selected).toBeNull();
  });
  test('account-read errors are reported and account subscriptions before a selection use the saved source', async () => {
    const win: InjectedWindowLike = { injectedWeb3: { k: { enable: async () => ({ signer: {}, accounts: { get: async (): Promise<InjectedAccountLike[]> => { throw new Error('read failed'); } } }) } } };
    const w = new WalletController({ win, storage: memory(), hash, genesisHash: null, setTimeout: () => 0 });
    await w.connect('k'); expect(w.getSnapshot().error).toBe('failed');
    const x = ext([{ address: A42 }, { address: B0 }]); win.injectedWeb3!.k = x.e;
    await w.connect('k'); x.push([{ address: A42 }]); expect(w.getSnapshot().selected?.address).toBe(A88); w.stop();
  });
  test('one account is used; it is remembered and reconnected on the next visit; disconnect is persistent', async () => {
    const x = ext([{ address: A42, name: 'Alice' }]);
    const storage = memory();
    const later: Array<() => void> = [];
    const w = new WalletController({ win: { injectedWeb3: { 'polkadot-js': x.e } }, storage, hash, genesisHash: TESTNET.genesisHash, setTimeout: (fn) => { later.push(fn); return 0; } });
    expect(w.getSnapshot().extensions).toEqual(['polkadot-js']);
    const seen: string[] = [];
    w.subscribe(() => seen.push(w.getSnapshot().status));
    await w.connect('polkadot-js');
    expect(w.getSnapshot()).toMatchObject({ status: 'connected', selected: { address: A88, name: 'Alice' } });
    expect(seen).toEqual(['connecting', 'connected']);

    const w2 = new WalletController({ win: { injectedWeb3: { 'polkadot-js': x.e } }, storage, hash, genesisHash: TESTNET.genesisHash, setTimeout: (fn) => { later.push(fn); return 0; } });
    w2.start();
    later.forEach((f) => f());
    await new Promise((r) => setTimeout(r, 0));
    expect(w2.getSnapshot().selected?.address).toBe(A88);

    w2.disconnect();
    expect(w2.getSnapshot()).toMatchObject({ status: 'idle', selected: null, accounts: [] });
    const later3: Array<() => void> = [];
    const w3 = new WalletController({ win: { injectedWeb3: { 'polkadot-js': x.e } }, storage, hash, genesisHash: TESTNET.genesisHash, setTimeout: (fn) => { later3.push(fn); return 0; } });
    w3.start();
    later3.forEach((f) => f());
    await new Promise((r) => setTimeout(r, 0));
    expect(w3.getSnapshot().status).toBe('idle'); // no auto reconnect after an explicit disconnect
    await w3.connect('polkadot-js');
    expect(w3.getSnapshot().selected).toBeNull(); // opted out: one account is listed, not auto-picked
    w3.select(A88);
    expect(w3.getSnapshot().selected?.address).toBe(A88);
    w3.select('esNotListed');
    expect(w3.getSnapshot().selected?.address).toBe(A88);
  });
  test('stop (unmount or StrictMode remount) cancels the pending quiet reconnect: one extension prompt, not two', async () => {
    const storage = memory();
    const first = new WalletController({ win: { injectedWeb3: { 'polkadot-js': ext([{ address: A42 }]).e } }, storage, hash, genesisHash: null, setTimeout: () => 0 });
    await first.connect('polkadot-js'); // remembered for the next visit
    let prompts = 0;
    const x = ext([{ address: A42 }]);
    const counted = { enable: async (o: string) => { prompts++; return x.e.enable(o); } };
    const pending = new Map<number, () => void>();
    let id = 0;
    const timers = { setTimeout: (fn: () => void) => { pending.set(++id, fn); return id; }, clearTimeout: (h: unknown) => { pending.delete(h as number); } };
    const mk = () => new WalletController({ win: { injectedWeb3: { 'polkadot-js': counted } }, storage, hash, genesisHash: null, ...timers });
    const a = mk();
    a.start();
    a.stop(); // StrictMode unmount
    const b = mk();
    b.start();
    for (const f of [...pending.values()]) f();
    await new Promise((r) => setTimeout(r, 0));
    expect(prompts).toBe(1);
    expect(a.getSnapshot().status).toBe('idle');
    expect(b.getSnapshot().selected?.address).toBe(A88);
  });
  test('a connect still in flight when stopped is dropped; a stopped controller does not connect', async () => {
    let release!: () => void;
    const x = ext([{ address: A42 }]);
    const slow = { enable: async (o: string) => { await new Promise<void>((r) => { release = r; }); return x.e.enable(o); } };
    const w = new WalletController({ win: { injectedWeb3: { k: slow } }, storage: memory(), hash, genesisHash: null, setTimeout: () => 0 });
    const p = w.connect('k');
    w.stop();
    release();
    await p;
    expect(w.getSnapshot().status).not.toBe('connected');
    expect(x.subs.length).toBe(0);
    await w.connect('k');
    expect(w.getSnapshot().status).not.toBe('connected');
  });
  test('several accounts: the user picks; account changes from the extension follow', async () => {
    const x = ext([{ address: A42 }, { address: B0 }]);
    const w = new WalletController({ win: { injectedWeb3: { k: x.e } }, storage: memory(), hash, genesisHash: null, setTimeout: now });
    await w.connect('k');
    expect(w.getSnapshot()).toMatchObject({ status: 'connected', selected: null });
    w.select(B88);
    x.push([{ address: B0 }, { address: A42 }]);
    expect(w.getSnapshot().selected?.address).toBe(B88);
    x.push([]);
    expect(w.getSnapshot()).toMatchObject({ status: 'error', error: 'noAccounts', selected: null });
  });
  test('late-injecting extensions are noticed; errors are shown, quiet reconnects are not', async () => {
    const win: InjectedWindowLike = {};
    const later: Array<() => void> = [];
    const w = new WalletController({ win, storage: memory(), hash, genesisHash: null, setTimeout: (fn) => { later.push(fn); return 0; } });
    w.start();
    win.injectedWeb3 = { talisman: ext([]).e };
    later.forEach((f) => f());
    expect(w.getSnapshot().extensions).toEqual(['talisman']);
    await w.connect('missing');
    expect(w.getSnapshot()).toMatchObject({ status: 'error', error: 'noExtension' });
    await w.connect('missing', true);
    expect(w.getSnapshot()).toMatchObject({ status: 'idle', error: null });
    win.injectedWeb3 = { boom: { enable: () => { throw new TypeError('x'); } } };
    await w.connect('boom');
    expect(w.getSnapshot().error).toBe('failed');
    const x = ext([{ address: A42 }]);
    win.injectedWeb3 = { k: x.e };
    await w.connect('k');
    await w.connect('k'); // reconnecting replaces the old account subscription
    expect(x.subs.length).toBe(1);
  });
});
