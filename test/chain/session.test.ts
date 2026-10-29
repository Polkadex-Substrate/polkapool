// Port of the explorer's wallet-session lifecycle (test/wallet-switch.test.js
// cases that apply here): persistent disconnect, explicit select, throwing storage.

import { describe, expect, test } from 'vitest';
import { WALLET_KEYS, createWalletSession, orderSources, pickSigningAccount, type StorageLike } from '../../src/wallets/session.ts';

function mapStorage(): StorageLike & { m: Map<string, string> } {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: (k) => { m.delete(k); } };
}
const throwing: StorageLike = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('quota'); }, removeItem: () => { throw new Error('x'); } };

describe('wallet session', () => {
  test('select, switch and disconnect; disconnect persists and blocks auto-pick until an explicit select', () => {
    const s = mapStorage();
    const changes: string[] = [];
    const ws = createWalletSession({ storage: s, onAccountChange: (c) => changes.push(`${c.reason}:${c.previous}->${c.current}`) });
    expect(ws.mayAutoPick()).toBe(true);
    expect(ws.select('esA', 'talisman')).toEqual({ changed: true, previous: '' });
    expect(ws.connected()).toBe('esA');
    expect(ws.source()).toBe('talisman');
    expect(ws.select('esA', 'talisman')).toEqual({ changed: false, previous: 'esA' });
    expect(ws.select('esB', '')).toEqual({ changed: true, previous: 'esA' });
    expect(s.m.has(WALLET_KEYS.source)).toBe(false);
    expect(ws.disconnect()).toEqual({ changed: true, previous: 'esB' });
    expect(ws.isDisconnected()).toBe(true);
    expect(ws.mayAutoPick()).toBe(false);
    // a new session on the same storage (reload) still respects the opt-out
    const again = createWalletSession({ storage: s });
    expect(again.mayAutoPick()).toBe(false);
    again.select('esC', 'polkadot-js');
    expect(again.isDisconnected()).toBe(false);
    expect(again.lastUsed()).toBe('esC');
    expect(changes).toEqual(['select:->esA', 'select:esA->esB', 'disconnect:esB->']);
    expect(createWalletSession({ storage: mapStorage() }).disconnect()).toEqual({ changed: false, previous: '' });
  });
  test('invalid addresses are refused; legacy forms are rewritten', () => {
    const s = mapStorage();
    s.m.set(WALLET_KEYS.address, '5Legacy');
    const ws = createWalletSession({ storage: s, isValid: (a) => a.startsWith('es') || a.startsWith('5'), toAddress: (a) => a.replace(/^5/, 'es') });
    expect(ws.connected()).toBe('esLegacy');
    expect(s.m.get(WALLET_KEYS.address)).toBe('esLegacy');
    expect(ws.select('0xdeadbeef')).toMatchObject({ changed: false, rejected: true });
  });
  test('storage that throws never breaks the session', () => {
    const ws = createWalletSession({ storage: throwing });
    expect(ws.connected()).toBe('');
    expect(() => ws.select('esA')).not.toThrow();
    expect(() => ws.disconnect()).not.toThrow();
  });
  test('signing account choice and source order', () => {
    const accts = [{ address: 'a', source: 'polkadot-js' }, { address: 'a', source: 'talisman' }, { address: 'b', source: 'nova' }];
    const same = (x: string, y: string) => x === y;
    expect(pickSigningAccount(accts, 'a', 'talisman', same)).toBe(accts[1]);
    expect(pickSigningAccount(accts, 'a', 'subwallet-js', same)).toBe(accts[0]);
    expect(pickSigningAccount(accts, 'z', '', same)).toBeNull();
    expect(orderSources(['polkadot-js', 'talisman', 'nova'], 'nova')).toEqual(['nova', 'polkadot-js', 'talisman']);
    expect(orderSources(['polkadot-js'], 'x')).toEqual(['polkadot-js']);
  });
});
