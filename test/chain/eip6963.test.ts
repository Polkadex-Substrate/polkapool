// EIP-6963 discovery (FR-W2): several injected wallets each with their own
// provider, no window.ethereum race, announcements checked before use, and
// the chain switch with clear outcomes.

import { describe, expect, test, vi } from 'vitest';
import { ANNOUNCE, browserEvent, ensureChain, EvmWalletStore, legacyName, parseAnnouncement, REQUEST, type EvmWindowLike } from '../../src/wallets/eip6963.ts';
import type { Eip1193 } from '../../src/bridge/evm.ts';

const SVG = 'data:image/svg+xml;base64,PHN2Zy8+';
const prov = (tag = '') => ({ tag, request: vi.fn(async () => null) });
const announce = (o: { uuid?: unknown; name?: unknown; rdns?: unknown; icon?: unknown; provider?: unknown }) => ({
  detail: { info: { uuid: 'u1', name: 'MetaMask', rdns: 'io.metamask', icon: SVG, ...o }, provider: 'provider' in o ? o.provider : prov() },
});

function fakeWindow(o: { ethereum?: unknown; walletExtension?: { isNovaWallet?: boolean } } = {}) {
  const listeners = new Map<string, Set<(e: unknown) => void>>();
  const dispatched: string[] = [];
  const win: EvmWindowLike & { emit(e: unknown): void; count(): number } = {
    ...o,
    addEventListener: (type, fn) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type)!.add(fn); },
    removeEventListener: (type, fn) => { listeners.get(type)?.delete(fn); },
    dispatchEvent: (e) => { dispatched.push((e as { type: string }).type); return true; },
    emit: (e) => { for (const fn of listeners.get(ANNOUNCE) ?? []) fn(e); },
    count: () => listeners.get(ANNOUNCE)?.size ?? 0,
  };
  return { win, dispatched };
}
const mk = (win: EvmWindowLike | null) => new EvmWalletStore({ win: () => win, makeEvent: (type) => ({ type }) });

describe('parseAnnouncement', () => {
  test('a well-formed announcement keeps a data: icon and a cleaned name', () => {
    const p = prov();
    expect(parseAnnouncement(announce({ name: '  Rabby\n Wallet ', provider: p }))).toEqual({ id: 'u1', name: 'Rabby Wallet', icon: SVG, rdns: 'io.metamask', provider: p, legacy: false });
  });
  test('remote, oversized or non-image icons are dropped (CSP: no third-party image requests)', () => {
    expect(parseAnnouncement(announce({ icon: 'https://evil.example/icon.png' }))!.icon).toBeNull();
    expect(parseAnnouncement(announce({ icon: 'data:text/html;base64,PHNjcmlwdD4=' }))!.icon).toBeNull();
    expect(parseAnnouncement(announce({ icon: `data:image/png;base64,${'A'.repeat(200_001)}` }))!.icon).toBeNull();
    expect(parseAnnouncement(announce({ icon: 5 }))!.icon).toBeNull();
  });
  test.each([
    ['no detail', null], ['no provider', announce({ provider: {} })], ['bad uuid', announce({ uuid: '' })], ['long uuid', announce({ uuid: 'u'.repeat(101) })],
    ['numeric uuid', announce({ uuid: 1 })], ['bad rdns', announce({ rdns: 'metamask' })], ['long rdns', announce({ rdns: `a.${'b'.repeat(100)}` })],
    ['no name', announce({ name: '   ' })], ['numeric name', announce({ name: 3 })], ['no info', { detail: { provider: prov() } }],
  ])('%s is ignored', (_n, e) => { expect(parseAnnouncement(e)).toBeNull(); });
  test('a detail whose getter throws is ignored', () => {
    expect(parseAnnouncement(Object.defineProperty({}, 'detail', { get() { throw new Error('x'); } }))).toBeNull();
  });
});

describe('EvmWalletStore', () => {
  test('two wallets announce: both listed by name, each with its own provider; window.ethereum ignored', () => {
    const legacy = prov('legacy');
    const { win, dispatched } = fakeWindow({ ethereum: legacy });
    const s = mk(win); const seen = vi.fn(); s.subscribe(seen);
    s.start();
    expect(dispatched).toEqual([REQUEST]);
    expect(s.getSnapshot().map((w) => w.id)).toEqual(['legacy']); // nothing announced yet
    const mm = prov('mm'), rabby = prov('rabby');
    win.emit(announce({ uuid: 'a', name: 'Rabby', rdns: 'io.rabby', provider: rabby }));
    win.emit(announce({ uuid: 'b', name: 'MetaMask', rdns: 'io.metamask', provider: mm }));
    expect(s.getSnapshot().map((w) => [w.name, w.provider])).toEqual([['MetaMask', mm], ['Rabby', rabby]]);
    win.emit(announce({ uuid: 'c', name: 'MetaMask', rdns: 'io.metamask', provider: mm })); // same provider, new uuid
    expect(s.getSnapshot().map((w) => w.id)).toEqual(['c', 'a']);
    const before = s.getSnapshot(); s.request(); expect(s.getSnapshot()).toBe(before); // unchanged list keeps its identity
    win.emit({ detail: null }); expect(s.getSnapshot()).toBe(before);
    const twin = prov('twin'); win.emit(announce({ uuid: '0', name: 'MetaMask', rdns: 'io.other', provider: twin })); // same name: ordered by id
    expect(s.getSnapshot().map((w) => w.id)).toEqual(['0', 'c', 'a']);
    expect(seen).toHaveBeenCalled();
    const last = s.getSnapshot();
    s.stop(); expect(win.count()).toBe(0);
    win.emit(announce({ uuid: 'd', name: 'Late', rdns: 'x.late' })); expect(s.getSnapshot()).toBe(last);
  });
  test('legacy window.ethereum: one entry with a label, read again on request; absent or broken means none', () => {
    const { win } = fakeWindow();
    const s = mk(win); s.start(); expect(s.getSnapshot()).toEqual([]);
    win.ethereum = { isSubWallet: true, request: async () => null }; s.request();
    expect(s.getSnapshot()[0]).toMatchObject({ id: 'legacy', name: 'SubWallet', legacy: true, icon: null });
    Object.defineProperty(win, 'ethereum', { get() { throw new Error('denied'); }, configurable: true }); s.request();
    expect(s.getSnapshot()).toEqual([]);
    s.start(); expect(win.count()).toBe(1); // starting twice on the same window keeps one listener
  });
  test('a window without events, a throwing dispatch, a missing window', () => {
    const p = prov();
    const bare = mk({ ethereum: p }); bare.start(); expect(bare.getSnapshot()[0]!.provider).toBe(p); bare.stop();
    const throwing = mk({ addEventListener: () => { throw new Error('no'); }, dispatchEvent: () => { throw new Error('no'); }, ethereum: p });
    throwing.start(); expect(throwing.getSnapshot()).toHaveLength(1);
    const removeThrows = mk({ addEventListener: () => {}, removeEventListener: () => { throw new Error('no'); } }); removeThrows.start(); removeThrows.stop();
    const none = mk(null); none.start(); expect(none.getSnapshot()).toEqual([]);
  });
  test('a throwing subscriber does not stop the others', () => {
    const { win } = fakeWindow(); const s = mk(win); const ok = vi.fn();
    s.subscribe(() => { throw new Error('bad'); }); const off = s.subscribe(ok); s.start();
    win.emit(announce({})); expect(ok).toHaveBeenCalledOnce(); off();
  });
  test('labels for window.ethereum', () => {
    expect(legacyName({ isNovaWallet: true }, null)).toBe('Nova Wallet');
    expect(legacyName({}, { walletExtension: { isNovaWallet: true } })).toBe('Nova Wallet');
    expect(legacyName({ isTalisman: true }, null)).toBe('Talisman');
    expect(legacyName({ isMetaMask: true }, null)).toBe('MetaMask');
    expect(legacyName({}, null)).toBe('');
    expect(legacyName(Object.defineProperty({}, 'isNovaWallet', { get() { throw new Error('x'); } }), null)).toBe('');
    expect((browserEvent(REQUEST) as Event).type).toBe(REQUEST);
  });
});

describe('ensureChain', () => {
  const C = { chainId: 11155111, chainName: 'Sepolia', rpcUrl: 'https://rpc.example', explorerUrl: 'https://scan.example', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 } };
  function wallet(o: { chain?: string; switchError?: unknown; addError?: unknown; after?: string } = {}) {
    let chain = o.chain ?? '0x1';
    const calls: string[] = [];
    const p: Eip1193 = { request: vi.fn(async ({ method, params }: { method: string; params?: unknown[] }) => {
      calls.push(method);
      if (method === 'eth_chainId') return chain;
      if (method === 'wallet_switchEthereumChain') { if (o.switchError) throw o.switchError; chain = o.after ?? (params![0] as { chainId: string }).chainId; return null; }
      if (method === 'wallet_addEthereumChain') { if (o.addError) throw o.addError; chain = o.after ?? '0xaa36a7'; return null; }
      return null;
    }) };
    return { p, calls };
  }
  test('already there: nothing asked', async () => {
    const w = wallet({ chain: '0xaa36a7' }); await ensureChain(w.p, C); expect(w.calls).toEqual(['eth_chainId']);
  });
  test('switch, then read again', async () => {
    const w = wallet(); await ensureChain(w.p, C); expect(w.calls).toEqual(['eth_chainId', 'wallet_switchEthereumChain', 'eth_chainId']);
  });
  test('unknown chain (4902): added with the configured name, RPC and explorer', async () => {
    const w = wallet({ switchError: { code: 4902 } }); await ensureChain(w.p, C);
    expect(w.calls).toEqual(['eth_chainId', 'wallet_switchEthereumChain', 'wallet_addEthereumChain', 'eth_chainId']);
    expect(vi.mocked(w.p.request).mock.calls[2]![0]).toEqual({ method: 'wallet_addEthereumChain', params: [{ chainId: '0xaa36a7', chainName: 'Sepolia',
      rpcUrls: ['https://rpc.example'], blockExplorerUrls: ['https://scan.example'], nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 } }] });
  });
  test('unknown chain reported as a wrapped error (4902 in data.originalError.code): added too', async () => {
    const w = wallet({ switchError: { code: -32603, data: { originalError: { code: 4902 } } } }); await ensureChain(w.p, C);
    expect(w.calls).toEqual(['eth_chainId', 'wallet_switchEthereumChain', 'wallet_addEthereumChain', 'eth_chainId']);
  });
  test('a wrapped error with another nested code, or a malformed data field, is not an add-chain request', async () => {
    for (const e of [{ code: -32603, data: { originalError: { code: 1 } } }, { code: -32603, data: 'x' }, { code: -32603, data: { originalError: null } }]) {
      const w = wallet({ switchError: e });
      await expect(ensureChain(w.p, C)).rejects.toThrow('move.wrongNetwork');
      expect(w.calls).not.toContain('wallet_addEthereumChain');
    }
  });
  test.each([
    ['switch declined', { switchError: { code: 4001 } }, 'move.switchRejected'],
    ['switch failed', { switchError: new Error('boom') }, 'move.wrongNetwork'],
    ['add declined', { switchError: { code: 4902 }, addError: { code: 4001 } }, 'move.switchRejected'],
    ['add failed', { switchError: { code: 4902 }, addError: 'x' }, 'move.wrongNetwork'],
    ['still elsewhere', { after: '0x5' }, 'move.wrongNetwork'],
  ] as const)('%s', async (_n, o, msg) => {
    await expect(ensureChain(wallet(o).p, C)).rejects.toThrow(msg);
  });
  test.each([1, 2, 3])('cancelled at check %s: no further wallet request', async (at) => {
    let n = 0; const w = wallet({ switchError: { code: 4902 } });
    await expect(ensureChain(w.p, C, () => ++n < at)).rejects.toThrow('move.cancelled');
    expect(w.calls).toEqual(['eth_chainId', 'wallet_switchEthereumChain', 'wallet_addEthereumChain'].slice(0, at));
  });
});
