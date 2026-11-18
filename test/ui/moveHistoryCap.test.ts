// UI-18 section 4.4 (CEO decision 2): move history is capped like swaps (ACTIVITY_CAP);
// only finished moves drop, oldest first; an unfinished, unreadable or active one never does.
import { describe, expect, test } from 'vitest';
import { ACTIVITY_CAP } from '../../src/core/activity/activity.ts';
import { encodeMoves, trimMoves, MOVE_HISTORY_CAP } from '../../src/features/bridge/history.ts';
import { readStoredMoves } from '../../src/features/bridge/shared.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { memoryStorage } from '../helpers/fakeSession.ts';
import { moveSetup } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';

const KEY = 'polkapool:v2:polkadex-testnet:moves';
const rows = (n: number, patch: (i: number) => Partial<ReturnType<typeof savedMove>> = () => ({})) =>
  Array.from({ length: n }, (_, i) => savedMove({ id: `m${i}`, state: 'delivered', created: 10_000 - i, ...patch(i) }));

describe('trimMoves', () => {
  test('the cap is the same constant as swaps', () => { expect(MOVE_HISTORY_CAP).toBe(ACTIVITY_CAP); expect(MOVE_HISTORY_CAP).toBe(500); });
  test('at the cap nothing is dropped; one over drops the oldest finished move', () => {
    const list = rows(500); expect(trimMoves(list)).toBe(list);
    const over = trimMoves([...rows(500), savedMove({ id: 'new', state: 'source', commitment: null, created: 20_000 })]);
    expect(over).toHaveLength(500); expect(over.some((r) => r.id === 'm499')).toBe(false); expect(over.some((r) => r.id === 'new')).toBe(true);
  });
  test('an in-flight, unreadable or active move is never dropped even when it is the oldest', () => {
    const list = rows(503, (i) => (i === 502 ? { state: 'source' as const, commitment: null } : i === 501 ? { state: 'unreadable' as const, sourceBlock: 3 } : i === 500 ? { state: 'delivery' as const } : {})),
      kept = trimMoves(list, 500, new Set(['m0']));
    expect(kept.map((r) => r.id)).toEqual(expect.arrayContaining(['m502', 'm501', 'm500', 'm0']));
    expect(kept).toHaveLength(500);
    expect(kept.some((r) => r.id === 'm499')).toBe(false); expect(kept.some((r) => r.id === 'm498')).toBe(false); expect(kept.some((r) => r.id === 'm497')).toBe(false);
  });
  test('the active move is never dropped, even finished and oldest', () => {
    const kept = trimMoves(rows(501), 500, new Set(['m500']));
    expect(kept.some((r) => r.id === 'm500')).toBe(true); expect(kept.some((r) => r.id === 'm499')).toBe(false);
  });
  test('when only unfinished moves are over the cap, nothing is dropped', () => {
    const list = rows(502, () => ({ state: 'source' as const, commitment: null })); expect(trimMoves(list)).toHaveLength(502);
  });
  test('the order of the list is kept', () => {
    const list = rows(502); expect(trimMoves(list).map((r) => r.id)).toEqual(list.slice(0, 500).map((r) => r.id));
  });
});

describe('the controller keeps the saved list within the cap', () => {
  test('an import past the cap drops the oldest finished moves and the store holds the trimmed list', () => {
    const storage = memoryStorage(); storage.setItem(KEY, encodeMoves(rows(500)));
    const f = moveSetup({ storage });
    const r = f.c.importHistory(encodeMoves([savedMove({ id: 'fresh', state: 'source', commitment: null, created: 50_000 })]));
    expect(r.added).toBe(1);
    const ids = f.c.getSnapshot().history.map((x) => x.id);
    expect(ids).toHaveLength(500); expect(ids).toContain('fresh'); expect(ids).not.toContain('m499');
    expect(readStoredMoves(storage, TESTNET).records).toHaveLength(500);
    f.c.stop();
  });
  test('an in-flight move at the end of a full list stays; the finished ones go instead', () => {
    const storage = memoryStorage(); storage.setItem(KEY, encodeMoves(rows(500, (i) => (i === 499 ? { state: 'delivery' as const } : {}))));
    const f = moveSetup({ storage });
    f.c.importHistory(encodeMoves(rows(2, (i) => ({ id: `x${i}`, state: 'source' as const, commitment: null, created: 60_000 + i }))));
    const ids = f.c.getSnapshot().history.map((x) => x.id);
    expect(ids).toHaveLength(500); expect(ids).toContain('m499'); expect(ids).not.toContain('m498'); expect(ids).not.toContain('m497');
    f.c.stop();
  });
  test('a finished move being recorded is kept even when every other move is unfinished', () => {
    const storage = memoryStorage(); storage.setItem(KEY, encodeMoves(rows(500, () => ({ state: 'source' as const, commitment: null }))));
    const f = moveSetup({ storage });
    // A failed move with no hash is final at once; it is the only one that could drop.
    const ids = (f.c as unknown as { record(r: ReturnType<typeof savedMove>): void });
    ids.record(savedMove({ id: 'fin', state: 'failed', hash: null, commitment: null, created: 70_000 }));
    expect(f.c.getSnapshot().history.map((x) => x.id)).toContain('fin'); expect(f.c.getSnapshot().record?.id).toBe('fin');
    f.c.stop();
  });
});
