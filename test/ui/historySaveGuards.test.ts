import { afterEach, expect, test, vi } from 'vitest';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { MoveController } from '../../src/features/bridge/controller.ts';
import { activityKey, type ActivityRecord } from '../../src/core/activity/activity.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { movesKey } from '../../src/features/bridge/shared.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { memoryStorage } from '../helpers/fakeSession.ts';
import { moveSetup, ALICE } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';

afterEach(() => vi.restoreAllMocks());
const local: ActivityRecord = { v: 1, id: 'abcd1234', network: TESTNET.id, account: ALICE, kind: 'poolAdd', state: 'finalized', createdMs: 1, updatedMs: 1,
  legs: [{ chain: 'polkadex', kind: 'poolAdd', state: 'finalized' }], amounts: {}, appCommit: 'test', supportCode: '0xabcd1234' };

test('a local history that could not be loaded is not overwritten by a new record or retry, even when storage becomes writable', () => {
  const storage = memoryStorage(), key = activityKey(TESTNET.id), original = JSON.stringify([local]); storage.setItem(key, original);
  const get = storage.getItem.bind(storage), read = vi.spyOn(storage, 'getItem').mockImplementation((k) => { if (k === key) throw new Error('denied'); return get(k); });
  const store = new ActivityStore(storage, TESTNET.id); read.mockRestore();
  expect(store.upsert({ ...local, id: 'bbbb1111' })).toBe(false);
  expect(store.retrySave()).toBe(false); expect(storage.getItem(key)).toBe(original);
  expect(store.getSnapshot().map((r) => r.id)).toEqual(['bbbb1111']);
});

test('a move history that could not be loaded is not overwritten by an import or retry', () => {
  const storage = memoryStorage(), key = movesKey(TESTNET.id), original = encodeMoves([savedMove()]); storage.setItem(key, original);
  const get = storage.getItem.bind(storage), read = vi.spyOn(storage, 'getItem').mockImplementation((k) => { if (k === key) throw new Error('denied'); return get(k); });
  const f = moveSetup({ storage }); read.mockRestore();
  expect(f.c.importHistory(encodeMoves([savedMove({ id: 'new' })])).saved).toBe(false);
  expect(f.c.retrySaveHistory()).toBe(false); expect(storage.getItem(key)).toBe(original);
  expect(f.c.getSnapshot().history.map((r) => r.id)).toEqual(['new']); f.c.stop();
});

test('local retries notify save-status subscribers without replacing records or changing timestamps', () => {
  const storage = memoryStorage(), store = new ActivityStore(storage, TESTNET.id), write = vi.spyOn(storage, 'setItem').mockImplementationOnce(() => { throw new Error('quota'); });
  store.upsert(local); const records = store.getSnapshot(), listener = vi.fn(), off = store.subscribe(listener);
  expect(store.retrySave()).toBe(true); expect(store.getSnapshot()).toBe(records); expect(records[0]).toBe(local);
  expect(listener).toHaveBeenCalledTimes(1); expect(write).toHaveBeenCalledTimes(2); expect(JSON.parse(storage.getItem(activityKey(TESTNET.id))!)).toEqual([local]); off();
});

test('missing storage keeps retries unsuccessful without losing current records', () => {
  const store = new ActivityStore(null, TESTNET.id); store.upsert(local); expect(store.retrySave()).toBe(false); expect(store.getSnapshot()).toEqual([local]);
  expect(store.importText(JSON.stringify([local]))).toMatchObject({ added: 0, held: 1, saved: false });
  const f = moveSetup(), withoutStorage = new MoveController({ ...f.deps, storage: null });
  withoutStorage.importHistory(encodeMoves([savedMove()])); expect(withoutStorage.retrySaveHistory()).toBe(false); expect(withoutStorage.getSnapshot().history).toHaveLength(1); f.c.stop();
});

test.each(['local', 'moves'] as const)('%s retries cannot replace unreadable rows that could not be set aside', (kind) => {
  const storage = memoryStorage(), key = kind === 'local' ? activityKey(TESTNET.id) : movesKey(TESTNET.id), raw = '[{"future":"record"}]'; storage.setItem(key, raw);
  const write = vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  if (kind === 'local') {
    const store = new ActivityStore(storage, TESTNET.id); store.upsert(local); write.mockRestore(); expect(store.retrySave()).toBe(false); expect(store.getSnapshot()).toEqual([local]);
  } else {
    const f = moveSetup({ storage }); f.c.importHistory(encodeMoves([savedMove()])); write.mockRestore(); expect(f.c.retrySaveHistory()).toBe(false); expect(f.c.getSnapshot().history).toHaveLength(1); f.c.stop();
  }
  expect(storage.getItem(key)).toBe(raw);
});
