// Audit MON-11: two tabs on one browser storage must not overwrite each
// other's Activity or move records. Each save reads what is stored, keeps the
// other tab's rows and changes, and writes the merge.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { activityKey, type ActivityRecord } from '../../src/core/activity/activity.ts';
import { unreadableKey } from '../../src/core/storage/unreadable.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { movesKey, readStoredMoves } from '../../src/features/bridge/shared.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';
import { ALICE, COMMITMENT, moveSetup } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';

afterEach(() => vi.restoreAllMocks());
const NET = TESTNET.id, AKEY = activityKey(NET), MKEY = movesKey(NET);
const rec = (id: string, p: Partial<ActivityRecord> = {}): ActivityRecord => ({ v: 1, id, network: NET, account: ALICE, kind: 'swap', state: 'broadcast', createdMs: 1, updatedMs: 1,
  legs: [{ chain: 'polkadex', kind: 'swap', state: 'broadcast', txHash: `0x${'ab'.repeat(32)}`, sentBlock: 1 }], amounts: {}, pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' },
  appCommit: 'test', supportCode: `0x${id}`, ...p });
const ids = (list: readonly { id: string }[]) => list.map((r) => r.id).sort();

describe('Activity in two tabs', () => {
  test('each tab keeps the other tab\'s new rows, and a third tab reads both', () => {
    const storage = memoryStorage(), a = new ActivityStore(storage, NET), b = new ActivityStore(storage, NET);
    expect(a.upsert(rec('aaaa0001'))).toBe(true);
    expect(b.upsert(rec('bbbb0002'))).toBe(true);
    expect(ids(new ActivityStore(storage, NET).getSnapshot())).toEqual(['aaaa0001', 'bbbb0002']);
    expect(ids(b.getSnapshot())).toEqual(['aaaa0001', 'bbbb0002']);
  });
  test('a stale copy in one tab never replaces a newer update saved by the other', () => {
    const storage = memoryStorage(), a = new ActivityStore(storage, NET);
    a.upsert(rec('aaaa0001'));
    const b = new ActivityStore(storage, NET);
    a.upsert(rec('aaaa0001', { state: 'finalized', updatedMs: 5 }));
    b.upsert(rec('bbbb0002'));
    const stored = new ActivityStore(storage, NET).getSnapshot();
    expect(stored.find((r) => r.id === 'aaaa0001')!.state).toBe('finalized');
    expect(b.getSnapshot().find((r) => r.id === 'aaaa0001')!.state).toBe('finalized');
  });
  // Review S2 L2: a finished row never moves on, so a later unfinished copy is stale whatever its time.
  test('a later unfinished copy from a stale tab never replaces a finished row, whichever tab saves last', () => {
    const storage = memoryStorage(), a = new ActivityStore(storage, NET);
    a.upsert(rec('aaaa0001'));
    const b = new ActivityStore(storage, NET);
    a.upsert(rec('aaaa0001', { state: 'finalized', updatedMs: 5 }));
    b.upsert(rec('aaaa0001', { state: 'inBlock', updatedMs: 9 }));
    expect(new ActivityStore(storage, NET).getSnapshot().find((r) => r.id === 'aaaa0001')!.state).toBe('finalized');
    expect(b.getSnapshot().find((r) => r.id === 'aaaa0001')!.state).toBe('finalized');
    expect(a.retrySave()).toBe(true);
    expect(new ActivityStore(storage, NET).getSnapshot().find((r) => r.id === 'aaaa0001')!.state).toBe('finalized');
  });
  test('a row dismissed in one tab is not brought back by the other tab\'s next save', () => {
    const storage = memoryStorage(); storage.setItem(AKEY, JSON.stringify([rec('aaaa0001'), rec('cccc0003')]));
    const a = new ActivityStore(storage, NET), b = new ActivityStore(storage, NET);
    a.remove('aaaa0001');
    b.upsert(rec('bbbb0002'));
    expect(ids(new ActivityStore(storage, NET).getSnapshot())).toEqual(['bbbb0002', 'cccc0003']);
  });
  test('an unsaved change is kept for the retry, which still merges the other tab\'s rows', () => {
    const storage = memoryStorage(), a = new ActivityStore(storage, NET), b = new ActivityStore(storage, NET);
    const write = vi.spyOn(storage, 'setItem').mockImplementationOnce(() => { throw new Error('quota'); });
    expect(a.upsert(rec('aaaa0001'))).toBe(false);
    write.mockRestore();
    b.upsert(rec('bbbb0002'));
    expect(a.retrySave()).toBe(true);
    expect(ids(new ActivityStore(storage, NET).getSnapshot())).toEqual(['aaaa0001', 'bbbb0002']);
  });
  test('a row the other tab wrote that this build cannot read is set aside before the merge is written', () => {
    const storage = memoryStorage(), a = new ActivityStore(storage, NET);
    storage.setItem(AKEY, JSON.stringify([rec('bbbb0002'), { future: true }]));
    expect(a.upsert(rec('aaaa0001'))).toBe(true);
    expect(storage.getItem(unreadableKey(NET))).toContain('future');
    expect(ids(new ActivityStore(storage, NET).getSnapshot())).toEqual(['aaaa0001', 'bbbb0002']);
  });
  test('when such a row cannot be set aside, nothing is written over it', () => {
    const storage = memoryStorage(), a = new ActivityStore(storage, NET);
    const raw = JSON.stringify([rec('bbbb0002'), { future: true }]); storage.setItem(AKEY, raw);
    const set = storage.setItem.bind(storage);
    vi.spyOn(storage, 'setItem').mockImplementation((k, v) => { if (k === unreadableKey(NET)) throw new Error('quota'); set(k, v); });
    expect(a.upsert(rec('aaaa0001'))).toBe(false);
    expect(storage.getItem(AKEY)).toBe(raw);
  });
  test('when the stored list cannot be read at save time, nothing is written', () => {
    const storage = memoryStorage(), a = new ActivityStore(storage, NET);
    vi.spyOn(storage, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    expect(a.upsert(rec('aaaa0001'))).toBe(false);
    expect(storage.m.get(AKEY)).toBeUndefined();
  });
});

describe('moves in two tabs', () => {
  test('each tab keeps the other tab\'s moves, and a fresh read has both', () => {
    const storage = memoryStorage(), a = moveSetup({ storage }), b = moveSetup({ storage });
    expect(a.c.importHistory(encodeMoves([savedMove({ id: 'one' })])).saved).toBe(true);
    expect(b.c.importHistory(encodeMoves([savedMove({ id: 'two' })])).saved).toBe(true);
    expect(ids(readStoredMoves(storage, TESTNET).records)).toEqual(['one', 'two']);
    expect(ids(b.c.getSnapshot().history)).toEqual(['one', 'two']);
    a.c.stop(); b.c.stop();
  });
  test('the further-along state saved by one tab survives a stale save by the other', async () => {
    const storage = memoryStorage(); storage.setItem(MKEY, encodeMoves([savedMove({ id: 'm', state: 'source', commitment: null })]));
    const a = moveSetup({ storage, sourceGate: async () => ({ state: 'sent', commitment: COMMITMENT }), evmDelivered: true });
    const b = moveSetup({ storage });
    await flush(); await flush(); await flush();
    expect(readStoredMoves(storage, TESTNET).records[0]!.state).toBe('delivered');
    b.c.importHistory(encodeMoves([savedMove({ id: 'other' })]));
    expect(readStoredMoves(storage, TESTNET).records.find((r) => r.id === 'm')!.state).toBe('delivered');
    expect(b.c.getSnapshot().history.find((r) => r.id === 'm')!.state).toBe('delivered');
    a.c.stop(); b.c.stop();
  });
  // Review S2 M1: the store's order is the tracking order (newest first, DECISIONS 143); a save by a
  // tab that has not seen a newer move must not push that move down, or a reload tracks the wrong one.
  test('an older tab\'s save keeps the newest in-flight move first, so a reload still tracks it', () => {
    const storage = memoryStorage(); storage.setItem(MKEY, encodeMoves([savedMove({ id: 'old', state: 'delivered' })]));
    const older = moveSetup({ storage });
    storage.setItem(MKEY, encodeMoves([savedMove({ id: 'new', state: 'source', commitment: null, created: 2000 }), savedMove({ id: 'old', state: 'delivered' })]));
    expect(older.c.retrySaveHistory()).toBe(true);
    expect(readStoredMoves(storage, TESTNET).records.map((r) => r.id)).toEqual(['new', 'old']);
    const fresh = moveSetup({ storage });
    expect(fresh.c.getSnapshot().record?.id).toBe('new');
    expect(fresh.c.pending()).toBe(true);
    older.c.stop(); fresh.c.stop();
  });
  test('two tabs with a move each in flight settle on one order instead of swapping it on every save', () => {
    const storage = memoryStorage(), base = savedMove({ id: 'base', state: 'delivered' });
    storage.setItem(MKEY, encodeMoves([savedMove({ id: 'a', state: 'source', commitment: null }), base]));
    const a = moveSetup({ storage });
    storage.setItem(MKEY, encodeMoves([savedMove({ id: 'b', state: 'source', commitment: null }), base]));
    const b = moveSetup({ storage });
    const order = () => readStoredMoves(storage, TESTNET).records.map((r) => r.id);
    a.c.retrySaveHistory(); const first = order();
    b.c.retrySaveHistory(); expect(order()).toEqual(first);
    a.c.retrySaveHistory(); expect(order()).toEqual(first);
    b.c.retrySaveHistory(); expect(order()).toEqual(first);
    expect(first.at(-1)).toBe('base');
    a.c.stop(); b.c.stop();
  });
  test('a move row the other tab wrote that this build cannot read is set aside before the merge is written', () => {
    const storage = memoryStorage(), a = moveSetup({ storage });
    storage.setItem(MKEY, `[${encodeMoves([savedMove({ id: 'two' })]).slice(1, -1)},{"future":true}]`);
    expect(a.c.importHistory(encodeMoves([savedMove({ id: 'one' })])).saved).toBe(true);
    expect(storage.getItem(unreadableKey(NET))).toContain('future');
    expect(ids(readStoredMoves(storage, TESTNET).records)).toEqual(['one', 'two']);
    a.c.stop();
  });
  test('when such a row cannot be set aside, or the store cannot be read, nothing is written over it', () => {
    const storage = memoryStorage(), a = moveSetup({ storage });
    const raw = `[${encodeMoves([savedMove({ id: 'two' })]).slice(1, -1)},{"future":true}]`; storage.setItem(MKEY, raw);
    const set = storage.setItem.bind(storage);
    const write = vi.spyOn(storage, 'setItem').mockImplementation((k, v) => { if (k === unreadableKey(NET)) throw new Error('quota'); set(k, v); });
    expect(a.c.importHistory(encodeMoves([savedMove({ id: 'one' })])).saved).toBe(false);
    expect(storage.getItem(MKEY)).toBe(raw);
    write.mockRestore();
    vi.spyOn(storage, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    expect(a.c.retrySaveHistory()).toBe(false);
    expect(storage.m.get(MKEY)).toBe(raw);
    a.c.stop();
  });
});
