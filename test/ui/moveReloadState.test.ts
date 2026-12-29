// Audit UI-3 / MON-8: after a reload, saved moves keep their last known final
// state, and every move still in progress is read again (a few at a time), not
// only the newest. Imported files still start again from the sending network.
import { describe, expect, test, vi } from 'vitest';
import { encodeMoves, parseMoves } from '../../src/features/bridge/history.ts';
import { readStoredMoves } from '../../src/features/bridge/shared.ts';
import { filterMoves } from '../../src/features/activity/filter.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';
import { COMMITMENT, moveSetup } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';

const KEY = 'polkapool:v2:polkadex-testnet:moves';
const TX2 = `0x${'66'.repeat(32)}`, C2 = `0x${'77'.repeat(32)}`;
const sell = { amountIn: '1000000000000', minOut: '1000000', quoteOut: '2000000', tokenFee: '0', actualOut: '1900000', leftover: '899900' };
function stored(...rows: ReturnType<typeof savedMove>[]) {
  const s = memoryStorage(); s.setItem(KEY, encodeMoves(rows)); return s;
}
const settle = async () => { for (let i = 0; i < 6; i++) await flush(); };

describe('own saved moves after a reload', () => {
  test('final states, the delivery reference and settled sale figures are kept; imports still start again', () => {
    const rows = [savedMove({ id: 'a', state: 'delivered', created: 4000 }), savedMove({ id: 'b', state: 'failed', created: 3000, commitment: null }),
      savedMove({ id: 'c', state: 'delivery', created: 2000, sell }), savedMove({ id: 'd', state: 'source', created: 1000, commitment: null }),
      savedMove({ id: 'e', state: 'delivery', created: 500, commitment: null })];
    const own = readStoredMoves(stored(...rows), TESTNET).records;
    expect(own.map((r) => [r.id, r.state, r.commitment])).toEqual([['a', 'delivered', COMMITMENT], ['b', 'failed', null], ['c', 'delivery', COMMITMENT],
      ['d', 'source', null], ['e', 'source', null]]);
    expect(own[2]!.sell).toEqual(sell);
    const imported = parseMoves(encodeMoves(rows), TESTNET).records;
    expect(imported.map((r) => [r.state, r.commitment])).toEqual(rows.map(() => ['source', null]));
    expect(imported[2]!.sell).toMatchObject({ actualOut: null, leftover: null });
  });
  test('saved sale figures that are not amounts are dropped, not trusted', () => {
    const own = readStoredMoves(stored(savedMove({ state: 'delivery', sell: { ...sell, actualOut: '-1', leftover: 7 as unknown as string } })), TESTNET).records;
    expect(own[0]!.sell).toMatchObject({ actualOut: null, leftover: null });
  });
  test('the status filter reads the kept states', () => {
    const own = readStoredMoves(stored(savedMove({ id: 'a', state: 'delivered' }), savedMove({ id: 'b', state: 'failed' }), savedMove({ id: 'c', state: 'source' })), TESTNET).records;
    expect(filterMoves(own, TESTNET, 'all', '', 'completed').map((r) => r.id)).toEqual(['a']);
    expect(filterMoves(own, TESTNET, 'all', '', 'stopped').map((r) => r.id)).toEqual(['b']);
    expect(filterMoves(own, TESTNET, 'all', '', 'pending').map((r) => r.id)).toEqual(['c']);
  });
  test('a finished newest move never locks the Move screen, even when the sending network cannot be read', async () => {
    const f = moveSetup({ storage: stored(savedMove({ state: 'delivered' })), sourceGate: async () => { throw new Error('pruned'); } });
    await settle(); f.timers.runAll(); await settle();
    expect(f.c.pending()).toBe(false);
    expect(f.c.getSnapshot().history[0]!.state).toBe('delivered');
    expect(f.chain.source).not.toHaveBeenCalled();
    f.c.stop();
  });
  test('every move in progress is read again after a reload, not only the newest, and final ones are not', async () => {
    const storage = stored(savedMove({ id: 'a', state: 'delivered', created: 5000 }), savedMove({ id: 'b', state: 'source', created: 4000, commitment: null }),
      savedMove({ id: 'c', state: 'delivery', created: 3000 }), savedMove({ id: 'd', state: 'source', created: 2000, hash: TX2, commitment: null }),
      savedMove({ id: 'f', state: 'failed', created: 1000 }));
    const f = moveSetup({ storage, sourceGate: async (h) => ({ state: 'sent' as const, commitment: h === TX2 ? C2 : COMMITMENT }), evmDelivered: true });
    expect(f.c.getSnapshot().unchecked).toEqual(['b', 'c', 'd']);
    await settle();
    const states = Object.fromEntries(f.c.getSnapshot().history.map((r) => [r.id, r.state]));
    expect(states).toEqual({ a: 'delivered', b: 'delivered', c: 'delivered', d: 'delivered', f: 'failed' });
    expect(f.c.getSnapshot().unchecked).toEqual([]);
    // The delivery row kept its reference, so only its delivery was read.
    expect(vi.mocked(f.chain.source).mock.calls.map((c) => c[0]).sort()).toEqual([savedMove().hash, TX2].sort());
    expect(JSON.parse(storage.getItem(KEY)!).map((r: { state: string }) => r.state)).toEqual(['delivered', 'delivered', 'delivered', 'delivered', 'failed']);
    f.c.stop();
  });
  test('the reload pass reads at most three moves at a time and reads them all', async () => {
    const rows = Array.from({ length: 7 }, (_, i) => savedMove({ id: `m${i}`, state: 'source', created: 9000 - i, commitment: null, hash: `0x${String(i + 1).repeat(64)}` }));
    let open = 0, most = 0;
    const releases: Array<() => void> = [];
    const storage = stored(...rows);
    const f = moveSetup({ storage, sourceGate: () => {
      open++; most = Math.max(most, open);
      return new Promise((done) => { releases.push(() => { open--; done({ state: 'pending' }); }); });
    } });
    for (let i = 0; i < 30; i++) { await flush(); releases.splice(0).forEach((r) => r()); }
    // The newest is the active move and is read by the regular check as well (one more at a time).
    expect(most).toBeLessThanOrEqual(4);
    expect(new Set(vi.mocked(f.chain.source).mock.calls.map((c) => c[0])).size).toBe(7);
    f.c.stop();
  });
  test('stop ends the reload pass: nothing more is read or saved', async () => {
    const rows = Array.from({ length: 6 }, (_, i) => savedMove({ id: `m${i}`, state: 'source', created: 9000 - i, commitment: null, hash: `0x${String(i + 1).repeat(64)}` }));
    const storage = stored(...rows);
    const releases: Array<() => void> = [];
    const f = moveSetup({ storage, sourceGate: () => new Promise((done) => { releases.push(() => done({ state: 'sent', commitment: COMMITMENT })); }) });
    await flush(); const begun = vi.mocked(f.chain.source).mock.calls.length;
    expect(begun).toBeLessThan(6);
    const before = storage.getItem(KEY);
    f.c.stop(); releases.splice(0).forEach((r) => r()); await settle();
    expect(vi.mocked(f.chain.source).mock.calls.length).toBe(begun);
    expect(storage.getItem(KEY)).toBe(before);
  });
  test('a read error leaves a move marked as not checked, with its saved state and no error on the Move screen', async () => {
    const f = moveSetup({ storage: stored(savedMove({ id: 'a', state: 'delivered', created: 5000 }), savedMove({ id: 'b', state: 'source', created: 4000, commitment: null })),
      sourceGate: async () => { throw new Error('offline'); } });
    await settle();
    expect(f.c.getSnapshot().unchecked).toEqual(['b']);
    expect(f.c.getSnapshot().history[1]!.state).toBe('source');
    expect(f.c.getSnapshot().error).toBeNull();
    f.c.stop();
  });
  test('a read that proves failure settles a move in the pass', async () => {
    const f = moveSetup({ storage: stored(savedMove({ id: 'a', state: 'delivered', created: 5000 }), savedMove({ id: 'b', state: 'source', created: 4000, commitment: null }),
      savedMove({ id: 'c', state: 'source', created: 3000, commitment: null, hash: TX2 })),
      sourceGate: async (h) => { if (h === TX2) throw new Error('move.failed'); return { state: 'failed' as const }; } });
    await settle();
    expect(f.c.getSnapshot().history.map((r) => r.state)).toEqual(['delivered', 'failed', 'failed']);
    expect(f.c.getSnapshot().unchecked).toEqual([]);
    f.c.stop();
  });
  test('a move already read by "Check again" is not read again by the pass', async () => {
    const rows = Array.from({ length: 5 }, (_, i) => savedMove({ id: `m${i}`, state: 'source', created: 9000 - i, commitment: null, hash: `0x${String(i + 1).repeat(64)}` }));
    const releases: Array<() => void> = [];
    const f = moveSetup({ storage: stored(...rows), sourceGate: () => new Promise((done) => { releases.push(() => done({ state: 'pending' })); }) });
    await flush(); expect(releases).toHaveLength(4);
    releases.shift()!(); await settle(); // the regular check of the newest
    const manual = f.c.poll('m4'); await flush(); releases.pop()!(); expect(await manual).toBe('pending');
    releases.splice(0).forEach((r) => r()); await settle();
    const reads = vi.mocked(f.chain.source).mock.calls.map((c) => c[0]);
    expect(reads.filter((h) => h === rows[4]!.hash)).toHaveLength(1);
    expect(f.c.getSnapshot().unchecked).toEqual([]);
    f.c.stop();
  });
  test('the newest move in progress is marked until its regular check has read it', async () => {
    const f = moveSetup({ storage: stored(savedMove({ id: 'b', state: 'source', commitment: null })) });
    expect(f.c.getSnapshot().unchecked).toEqual(['b']);
    await settle();
    expect(f.c.getSnapshot().unchecked).toEqual([]);
    f.c.stop();
  });
});

test.each(['sent', 'failed'] as const)('a proven %s source keeps its block locally but imports must recheck', async state => {
  const storage = stored(savedMove({ hash: TX2, state: 'source', commitment: null }));
  const f = moveSetup({ storage, sourceGate: async () => ({ state, block: 14, commitment: C2 }) });
  try {
    await settle();
    const local = readStoredMoves(storage, TESTNET).records[0]!;
    expect(local).toMatchObject({ state: state === 'sent' ? 'delivery' : 'failed', finalSource: { hash: TX2, block: 14 } });
    const imported = parseMoves(encodeMoves([local]), TESTNET).records[0]!;
    expect(imported.state).toBe('source');
    expect(imported.finalSource).toBeUndefined();
  } finally { f.c.stop(); }
});

test.each([0, -1, 9, 10.2, 2 ** 55])('an invalid source block %s cannot damage recovery or supply a link', block => {
  const row = savedMove({ hash: TX2, finalSource: { hash: TX2, block } });
  const local = readStoredMoves(stored(row), TESTNET).records[0]!;
  expect(local.hash).toBe(TX2);
  expect(local.finalSource).toBeUndefined();
});
