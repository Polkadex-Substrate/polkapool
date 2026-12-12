// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ActivitySaveStatus } from '../../src/features/activity/ActivitySaveStatus.tsx';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { MoveController } from '../../src/features/bridge/controller.ts';
import { activityKey, type ActivityRecord } from '../../src/core/activity/activity.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { movesKey } from '../../src/features/bridge/shared.ts';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { t } from '../../src/copy/en.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';
import { ALICE, moveSetup } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
type Kind = 'local' | 'moves';
const keyOf = (kind: Kind) => kind === 'local' ? activityKey(TESTNET.id) : movesKey(TESTNET.id);
const blocked = (kind: Kind) => kind === 'local'
  ? 'Some saved swap and pool activity could not be loaded safely. Saving is paused to protect it. Export available activity, restore browser storage access or free space, then reload. The export may be incomplete.'
  : 'Some saved move history could not be loaded safely. Saving is paused to protect it. Export available activity, restore browser storage access or free space, then reload. The export may be incomplete.';
const partialExport = 'Export contains only the activity available in this visit. Some saved history could not be loaded. Keep this file, restore browser storage access, then reload to recover the preserved history.';
const local: ActivityRecord = { v: 1, id: 'abcd1234', network: TESTNET.id, account: ALICE, kind: 'poolAdd', state: 'finalized', createdMs: 1, updatedMs: 1,
  legs: [{ chain: 'polkadex', kind: 'poolAdd', state: 'finalized' }], amounts: {}, appCommit: 'test', supportCode: '0xabcd1234' };
const move = savedMove({ hash: null, commitment: null, state: 'unknown' });
const rawFor = (kind: Kind) => kind === 'local' ? JSON.stringify([local]) : encodeMoves([move]);
async function visit(storage: ReturnType<typeof memoryStorage>) {
  const m = mountApp({ storage }); await settle(m);
  act(() => { m.services().loadMove(); }); await waitFor(() => expect(m.services().move).not.toBeNull());
  return m;
}
async function activity(m: Awaited<ReturnType<typeof visit>>) {
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); m.services().wallet!.select(ALICE, 'polkadot-js'); await m.router.navigate('/activity'); await flush(); });
  // The deferred page has the same heading while the chunk is loading.
  await screen.findByRole('status', { name: t('activity.importStatus') });
}
async function failedLoad(kind: Kind, malformed = false) {
  const storage = memoryStorage(), key = keyOf(kind), original = malformed ? '[{"future":"record"}]' : rawFor(kind);
  storage.setItem(key, original);
  const get = storage.getItem.bind(storage);
  const read = vi.spyOn(storage, 'getItem').mockImplementation((k) => { if (!malformed && k === key) throw new Error('denied'); return get(k); });
  const write = vi.spyOn(storage, 'setItem');
  if (malformed) write.mockImplementation(() => { throw new Error('quota'); });
  const m = await visit(storage); read.mockRestore(); write.mockRestore(); await activity(m);
  return { ...m, key, original };
}
function assertBlocked(kind: Kind) {
  expect(screen.getByText(blocked(kind)).getAttribute('role')).toBe('alert');
  expect(screen.queryByRole('button', { name: t(`activity.save.${kind}.retry`) })).toBeNull();
  expect(screen.queryByRole('heading', { name: t('activity.emptyTitle') })).toBeNull();
}

test.each(['local', 'moves'] as const)('%s initial read failure stays visible after storage recovers, then a fresh visit loads the preserved history', async (kind) => {
  const m = await failedLoad(kind); assertBlocked(kind);
  expect(m.storage.getItem(m.key)).toBe(m.original);
  act(() => { m.services().wallet!.disconnect(); }); assertBlocked(kind);
  cleanup(); const next = await visit(m.storage); await activity(next);
  expect(screen.queryByText(blocked(kind))).toBeNull(); expect(screen.getAllByRole('listitem')).toHaveLength(1);
  expect(next.storage.getItem(m.key)).toBe(m.original); expect(next.send).not.toHaveBeenCalled(); expect(next.chain.send).not.toHaveBeenCalled();
});

test.each(['local', 'moves'] as const)('%s unavailable history is never labelled empty after an unrelated record update', async (kind) => {
  const m = await failedLoad(kind);
  // Force the page to re-read now-accessible storage. The controller/store still
  // lacks its original records; an accessible disk is not a complete in-memory list.
  act(() => { m.services().move!.importHistory('[]'); });
  expect(screen.queryByRole('heading', { name: t('activity.emptyTitle') })).toBeNull(); assertBlocked(kind);
  expect(m.storage.getItem(m.key)).toBe(m.original);
});

test.each(['local', 'moves'] as const)('%s new in-memory records can be exported with an explicit incomplete-backup notice without overwriting unavailable history', async (kind) => {
  const m = await failedLoad(kind), localRecord = { ...local, id: 'bbbb1111' }, moveRecord = { ...move, id: 'newmove' };
  act(() => { if (kind === 'local') m.services().activity.upsert(localRecord); else m.services().move!.importHistory(encodeMoves([moveRecord])); });
  let blob!: Blob;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blob = b as Blob; return 'blob:test'; });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  fireEvent.change(screen.getByRole('searchbox', { name: t('activity.search') }), { target: { value: 'no-match' } });
  expect(screen.getByText(t('activity.noMatchesPartial'))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t('activity.export') }));
  const backup = JSON.parse(await blob.text());
  expect(backup[kind === 'local' ? 'activity' : 'moves'].map((r: { id: string }) => r.id)).toEqual([kind === 'local' ? localRecord.id : moveRecord.id]);
  expect(screen.getByText(partialExport).closest('[role="status"]')).not.toBeNull();
  assertBlocked(kind); expect(m.storage.getItem(m.key)).toBe(m.original);
  expect(m.f.sent).toHaveLength(0); expect(m.send).not.toHaveBeenCalled(); expect(m.chain.send).not.toHaveBeenCalled();
  // The backup adds the unsaved record to the preserved history after a reload.
  cleanup(); const next = await visit(m.storage); await activity(next);
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  await act(async () => {
    fireEvent.change(screen.getByLabelText(t('activity.import')), { target: { files: [new File([JSON.stringify(backup)], 'backup.json', { type: 'application/json' })] } });
    await flush();
  });
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  expect(JSON.parse(m.storage.getItem(m.key)!).map((r: { id: string }) => r.id).sort()).toEqual((kind === 'local' ? [local.id, localRecord.id] : [move.id, moveRecord.id]).sort());
  expect(next.send).not.toHaveBeenCalled(); expect(next.chain.send).not.toHaveBeenCalled();
});

test.each(['local', 'moves'] as const)('%s unreadable rows that could not be set aside explain the reload requirement and never offer an ineffective save retry', async (kind) => {
  const m = await failedLoad(kind, true);
  act(() => { if (kind === 'local') m.services().activity.upsert(local); else m.services().move!.importHistory(encodeMoves([move])); });
  assertBlocked(kind); expect(m.storage.getItem(m.key)).toBe(m.original);
});

test('unavailable browser storage explains recovery for both histories before any writes', () => {
  const f = moveSetup(), c = new MoveController({ ...f.deps, storage: null });
  render(<ActivitySaveStatus activity={new ActivityStore(null, TESTNET.id)} move={c} />);
  assertBlocked('local'); assertBlocked('moves'); f.c.stop();
});
