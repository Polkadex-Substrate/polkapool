import { expect, test, vi } from 'vitest';
import { planPair } from '../../src/features/bridge/tokenPair.ts';

const pdex = { network: 'local', asset: 'PDEX' } as const;
const usdt = { network: 'local', asset: 'USDT' } as const;
const remotePdex = { network: 'remote', asset: 'PDEX' } as const;
const remoteUsdt = { network: 'remote', asset: 'USDT' } as const;
const open = { swap: true, allows: () => true, allowsRoute: () => true };

test('the same balance and swaps on the other network are unavailable', () => {
  for (const balance of [pdex, usdt, remotePdex, remoteUsdt]) {
    expect(planPair(balance, balance, open)).toEqual({ blocked: 'same' });
  }
  expect(planPair(remotePdex, remoteUsdt, open)).toEqual({ blocked: 'remote' });
  expect(planPair(remoteUsdt, remotePdex, open)).toEqual({ blocked: 'remote' });
});

test('local swaps in either direction never require a bridge', () => {
  const gates = { swap: true, allows: vi.fn(), allowsRoute: vi.fn() };
  expect(planPair(pdex, usdt, gates)).toEqual({ kind: 'swap', from: 'PDEX' });
  expect(planPair(usdt, pdex, gates)).toEqual({ kind: 'swap', from: 'USDT' });
  expect(planPair(pdex, usdt, { ...gates, swap: false })).toEqual({ blocked: 'swap' });
  expect(gates.allows).not.toHaveBeenCalled();
  expect(gates.allowsRoute).not.toHaveBeenCalled();
});

test.each([[pdex, remotePdex], [usdt, remoteUsdt]] as const)('direct transfers of %o need only their own direction', (local, remote) => {
  const gates = { swap: false, allows: (direction: string): boolean => direction === 'in', allowsRoute: vi.fn() };
  expect(planPair(remote, local, gates)).toEqual({ kind: 'move', direction: 'in', asset: local.asset, swap: null, preset: null });
  expect(planPair(local, remote, gates)).toEqual({ blocked: 'move' });
  gates.allows = direction => direction === 'out';
  expect(planPair(remote, local, gates)).toEqual({ blocked: 'move' });
  expect(planPair(local, remote, gates)).toEqual({ kind: 'move', direction: 'out', asset: local.asset, swap: null, preset: null });
  expect(gates.allowsRoute).not.toHaveBeenCalled();
});

test.each([
  [remoteUsdt, pdex, 'in', 'USDT', 'after', 'buy'],
  [pdex, remoteUsdt, 'out', 'USDT', 'before', 'sell'],
  [remotePdex, usdt, 'in', 'PDEX', 'after', null],
  [usdt, remotePdex, 'out', 'PDEX', 'before', null],
] as const)('mixed pair %o to %o checks each step and never substitutes another token', (from, to, direction, asset, swap, preset) => {
  const gates = { ...open, allows: (d: string) => d === direction, allowsRoute: (d: string) => d === direction };
  expect(planPair(from, to, gates)).toEqual({ kind: 'move', direction, asset, swap, preset });
  expect(planPair(to, from, gates)).toEqual({ blocked: 'move' });
  expect(planPair(from, to, { ...gates, swap: false })).toEqual({ blocked: 'swap' });
  expect(planPair(from, to, { ...gates, allowsRoute: d => d !== direction })).toEqual({ blocked: 'route' });
});

test('each blocked pair has a distinct explanation in the copy file', async () => {
  const { pairReasons } = await import('../../src/features/bridge/tokenPair.ts');
  expect(pairReasons).toEqual({
    same: 'route.blocked.same', remote: 'route.blocked.remote', move: 'route.blocked.move',
    swap: 'route.blocked.swap', route: 'route.blocked.route',
  });
});
