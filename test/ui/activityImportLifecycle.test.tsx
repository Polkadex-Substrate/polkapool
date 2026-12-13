// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import * as services from '../../src/ui/AppServices.tsx';
import { ActivityPage } from '../../src/features/activity/ActivityPage.tsx';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { activityKey, type ActivityRecord } from '../../src/core/activity/activity.ts';
import { unreadableKey } from '../../src/core/storage/unreadable.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { movesKey } from '../../src/features/bridge/shared.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { ALICE, BOB, moveSetup } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';

const actors: ReturnType<typeof moveSetup>[] = [];
afterEach(() => { cleanup(); actors.splice(0).forEach((f) => f.c.stop()); vi.restoreAllMocks(); });
const status = () => screen.getByRole('status', { name: 'Activity import status' });
const cancel = () => screen.getByRole('button', { name: 'Cancel import' });
const record = (id: string): ActivityRecord => ({ v: 1, id, network: TESTNET.id, account: ALICE, kind: 'poolAdd', state: 'finalized', createdMs: 1, updatedMs: 1,
  legs: [{ chain: 'polkadex', kind: 'poolAdd', state: 'finalized' }], amounts: {}, appCommit: 'test', supportCode: '0xabcd1234' });
function bundle(id = 'aaaa1111') {
  return JSON.stringify({ v: 2, network: TESTNET.id, activity: [record(id)],
    moves: JSON.parse(encodeMoves([savedMove({ id: `move-${id}`, hash: null, commitment: null, state: 'unknown' })])),
    otherUnreadable: [{ key: 'future', raw: JSON.stringify({ future: id }), reason: 'invalid', firstSeen: 1 }] });
}
function file(text = bundle(), name = 'activity.json') { return new File([text], name, { type: 'application/json' }); }
function deferredFile(text = bundle()) {
  const f = file(text); let resolve!: (text: string) => void, reject!: (error: Error) => void;
  vi.spyOn(f, 'text').mockImplementation(() => new Promise<string>((ok, fail) => { resolve = ok; reject = fail; }));
  return { file: f, finish: () => resolve(text), fail: () => reject(new Error('denied')) };
}
function choose(f: File) { fireEvent.change(screen.getByLabelText(t('activity.import')), { target: { files: [f] } }); }
async function finish(f: ReturnType<typeof deferredFile>, reject = false) {
  await act(async () => { if (reject) f.fail(); else f.finish(); await flush(); });
}
function setup(waitingForMove = false) {
  const f = moveSetup(); actors.push(f);
  const activity = new ActivityStore(f.storage, TESTNET.id);
  const initial = { net: f.net, hash: f.deps.hash, factories: { storage: f.storage, now: () => 1000 }, activity, session: null,
    move: waitingForMove ? null : f.c, loadMove: vi.fn(), moveLoadFailed: false, wallet: null } as unknown as services.AppServicesValue;
  let current: services.AppServicesValue | null = initial;
  vi.spyOn(services, 'useAppServices').mockImplementation(() => current);
  const view = render(<MemoryRouter><ActivityPage /></MemoryRouter>);
  return { ...f, activity, svc: initial, view, replace(next: services.AppServicesValue | null) {
    current = next; view.rerender(<MemoryRouter><ActivityPage /></MemoryRouter>);
  } };
}
function expectEmpty(f: ReturnType<typeof setup>) {
  expect(f.activity.getSnapshot()).toEqual([]); expect(f.c.getSnapshot().history).toEqual([]);
  for (const key of [activityKey(TESTNET.id), movesKey(TESTNET.id), unreadableKey(TESTNET.id)]) expect(f.storage.getItem(key)).toBeNull();
}

test('a pending read announces progress and imports all record types only when it finishes', async () => {
  const f = setup(), read = deferredFile(); choose(read.file);
  expect(status().textContent).toBe('Reading activity file...'); expect(cancel()).toBeTruthy(); expectEmpty(f);
  await finish(read);
  expect(status().textContent).toBe('Added 3. Skipped 0.1 newly saved for recovery.'); expect(screen.queryByRole('button', { name: 'Cancel import' })).toBeNull();
  expect(f.activity.getSnapshot().map((r) => r.id)).toEqual(['aaaa1111']); expect(f.c.getSnapshot().history.map((r) => r.id)).toEqual(['move-aaaa1111']);
  expect(f.storage.getItem(unreadableKey(TESTNET.id))).toContain('aaaa1111');
  expect(f.chain.send).not.toHaveBeenCalled(); expect(f.evm.send).not.toHaveBeenCalled();
});

test.each(['resolve', 'reject'] as const)('a superseded file cannot overwrite the latest import result or add records after it %s', async (outcome) => {
  const f = setup(), old = deferredFile(); choose(old.file);
  await act(async () => { choose(file(bundle('bbbb2222'))); await flush(); }); await finish(old, outcome === 'reject');
  expect(f.activity.getSnapshot().map((r) => r.id)).toEqual(['bbbb2222']);
  expect(f.c.getSnapshot().history.map((r) => r.id)).toEqual(['move-bbbb2222']);
  expect(f.storage.getItem(unreadableKey(TESTNET.id))).not.toContain('aaaa1111');
  expect(screen.getByText('Added 3. Skipped 0.')).toBeTruthy();
});

test.each(['resolve', 'reject'] as const)('cancelling a file read discards its eventual %s without writing or replacing the cancellation notice', async (outcome) => {
  const f = setup(), read = deferredFile(); choose(read.file); fireEvent.click(cancel()); await finish(read, outcome === 'reject');
  expectEmpty(f); expect(status().textContent).toBe('Import cancelled. No records were added.');
  expect(screen.queryByRole('button', { name: 'Cancel import' })).toBeNull();
});

test('leaving Activity invalidates a pending import before any local, move or unreadable rows can be written', async () => {
  const f = setup(), read = deferredFile(); choose(read.file); f.view.unmount(); await finish(read); expectEmpty(f);
});

test.each(['leave', 'return', 'return on rejection'] as const)('navigation cancels a read before React removes Activity: %s', async (action) => {
  const m = mountApp({ path: '/activity' }); await settle(m);
  await screen.findByLabelText(t('activity.import'));
  const read = deferredFile(); choose(read.file); cancel().focus();
  await act(async () => {
    await m.router.navigate('/');
    expect(m.router.state.location.pathname).toBe('/');
    expect(status().textContent).toBe(t('activity.importReading')); // Old page is still mounted.
    if (action !== 'leave') await m.router.navigate(-1);
    if (action === 'return on rejection') read.fail(); else read.finish();
    await flush();
  });
  for (const key of [activityKey(TESTNET.id), movesKey(TESTNET.id), unreadableKey(TESTNET.id)]) expect(m.storage.getItem(key)).toBeNull();
  if (action === 'leave') await act(async () => { await m.router.navigate('/activity'); });
  await screen.findByLabelText(t('activity.import')); expect(status().textContent).toBe('');
  if (action !== 'leave') expect(document.activeElement === screen.getByLabelText(t('activity.import'))).toBe(true);
  const fresh = deferredFile(bundle('bbbb2222')); choose(fresh.file); await finish(fresh);
  expect(status().textContent).toContain('Added 3. Skipped 0.');
  expect(m.storage.getItem(activityKey(TESTNET.id))).toContain('bbbb2222');
});

test('a picker returning to the outgoing page cannot start an import after navigation', async () => {
  const m = mountApp({ path: '/activity' }); await settle(m);
  await screen.findByLabelText(t('activity.import'));
  const input = file(); const read = vi.spyOn(input, 'text');
  await act(async () => {
    await m.router.navigate('/');
    choose(input); await flush();
  });
  expect(read).not.toHaveBeenCalled();
  for (const key of [activityKey(TESTNET.id), movesKey(TESTNET.id), unreadableKey(TESTNET.id)]) expect(m.storage.getItem(key)).toBeNull();
});

test.each(['pending', 'fresh'] as const)('an encoded Activity path permits a %s import', async (when) => {
  const m = mountApp({ path: '/activity' }); await settle(m);
  await screen.findByLabelText(t('activity.import'));
  const read = deferredFile();
  if (when === 'pending') choose(read.file);
  await act(async () => { await m.router.navigate('/%61ctivity'); });
  if (when === 'fresh') choose(read.file);
  expect(status().textContent).toBe(t('activity.importReading'));
  await finish(read); expect(m.storage.getItem(activityKey(TESTNET.id))).toContain('aaaa1111');
});

test('a query change within Activity keeps the pending file', async () => {
  const m = mountApp({ path: '/activity' }); await settle(m);
  await screen.findByLabelText(t('activity.import'));
  const read = deferredFile(); choose(read.file);
  await act(async () => { await m.router.navigate('/activity?view=history'); });
  await finish(read); expect(status().textContent).toContain('Added 3. Skipped 0.');
});

test.each(['network', 'activity', 'storage'] as const)('replacing the %s cancels the read without writing either context', async (kind) => {
  const f = setup(), read = deferredFile(); choose(read.file);
  const storage = memoryStorage(), activity = new ActivityStore(storage, TESTNET.id);
  f.replace({ ...f.svc, ...(kind === 'network' ? { net: { ...f.net, id: 'polkadex' } }
    : kind === 'activity' ? { activity } : { factories: { ...f.svc.factories, storage } }) });
  await finish(read); expectEmpty(f); expect(activity.getSnapshot()).toEqual([]);
  expect(storage.getItem(activityKey(TESTNET.id))).toBeNull(); expect(status().textContent).toBe('');
});

test('a move controller that finishes loading during the read receives the imported moves immediately', async () => {
  const f = setup(true), read = deferredFile(); choose(read.file); f.replace({ ...f.svc, move: f.c }); await finish(read);
  expect(f.c.getSnapshot().history.map((r) => r.id)).toEqual(['move-aaaa1111']);
  expect(screen.queryByText(t('activity.importMovesWait'))).toBeNull(); expect(status().textContent).toBe('Added 3. Skipped 0.1 newly saved for recovery.');
});

test('a replacement move controller receives the import instead of the abandoned controller', async () => {
  const f = setup(), read = deferredFile(); choose(read.file);
  const next = moveSetup({ storage: f.storage }); actors.push(next); f.replace({ ...f.svc, move: next.c }); await finish(read);
  expect(next.c.getSnapshot().history.map((r) => r.id)).toEqual(['move-aaaa1111']); expect(f.c.getSnapshot().history).toEqual([]);
});

test('an oversized replacement invalidates the older read even though the new file is rejected', async () => {
  const f = setup(), old = deferredFile(); choose(old.file);
  choose(file('x'.repeat(2_000_001))); await finish(old); expectEmpty(f);
  expect(status().textContent).toBe(t('activity.import.tooLarge', { size: '2 MB' }));
});

test('a repeat of the too-large failure replaces the message node so it is announced again (fidelity S3)', () => {
  setup(); choose(file('x'.repeat(2_000_001)));
  const first = screen.getByText(t('activity.import.tooLarge', { size: '2 MB' }));
  choose(file('x'.repeat(2_000_001)));
  const second = screen.getByText(t('activity.import.tooLarge', { size: '2 MB' }));
  expect(second).not.toBe(first); expect(first.isConnected).toBe(false);
});

// Characterizations of the guarded lifecycle and the existing merge/backup contracts.
test.each(['resolve', 'reject'] as const)('an older %s cannot clear progress while the replacement is still reading', async (outcome) => {
  const f = setup(), old = deferredFile(), next = deferredFile(bundle('bbbb2222')); choose(old.file); choose(next.file);
  await finish(old, outcome === 'reject'); expectEmpty(f); expect(status().textContent).toBe('Reading activity file...'); expect(cancel()).toBeTruthy();
  await finish(next); expect(f.activity.getSnapshot().map((r) => r.id)).toEqual(['bbbb2222']);
});

test('dismissing the file picker does not cancel a pending read, and the same file can be selected again after cancellation', async () => {
  const f = setup(), read = deferredFile(); choose(read.file); fireEvent.click(cancel()); await finish(read); expectEmpty(f);
  choose(read.file);
  fireEvent.change(screen.getByLabelText(t('activity.import')), { target: { files: [] } });
  expect(status().textContent).toBe('Reading activity file...');
  await finish(read); expect(f.activity.getSnapshot()).toHaveLength(1); expect(status().textContent).toBe('Added 3. Skipped 0.1 newly saved for recovery.');
  expect((screen.getByLabelText(t('activity.import')) as HTMLInputElement).value).toBe('');
});

test.each(['resolve', 'reject'] as const)('losing services discards the pending %s even when the same services return', async (outcome) => {
  const f = setup(), read = deferredFile(); choose(read.file); f.replace(null); f.replace(f.svc);
  await finish(read, outcome === 'reject'); expectEmpty(f); expect(status().textContent).toBe('');
});

test('a service refresh within the same scope merges into the latest history without losing records added during the read', async () => {
  const f = setup(), read = deferredFile(); choose(read.file);
  f.replace({ ...f.svc, session: f.f.session, conn: 'offline' });
  act(() => { f.activity.upsert(record('bbbb2222')); });
  await finish(read); expect(f.activity.getSnapshot().map((r) => r.id).sort()).toEqual(['aaaa1111', 'bbbb2222']);
  expect(status().textContent).toBe('Added 3. Skipped 0.1 newly saved for recovery.');
});

test('an unavailable move controller retains the existing import-again guidance', async () => {
  const f = setup(true), read = deferredFile(); choose(read.file); await finish(read);
  expect(f.activity.getSnapshot()).toHaveLength(1); expect(f.c.getSnapshot().history).toEqual([]);
  expect(status().textContent).toBe(`Added 2. Skipped 0.1 newly saved for recovery.${t('activity.importMovesWait')}`);
});

test.each(['resolve', 'reject'] as const)('export feedback stays separate while an import is reading and after its %s', async (outcome) => {
  const f = setup(); act(() => { f.activity.upsert(record('bbbb2222')); });
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => { throw new Error('unavailable'); });
  const read = deferredFile(); choose(read.file); fireEvent.click(screen.getByRole('button', { name: t('activity.export') }));
  expect(screen.getByText(t('activity.exportFailed'))).toBeTruthy(); expect(status().textContent).toBe('Reading activity file...');
  await finish(read, outcome === 'reject');
  expect(screen.getByText(t('activity.exportFailed'))).toBeTruthy();
  expect(status().textContent).toBe(outcome === 'reject' ? t('activity.import.unreadable') : 'Added 3. Skipped 0.1 newly saved for recovery.');
});

test('a synchronous file read error ends progress and retains rejection feedback', () => {
  const f = setup(), input = file(); vi.spyOn(input, 'text').mockImplementation(() => { throw new Error('denied'); });
  choose(input); expectEmpty(f); expect(status().textContent).toBe(t('activity.import.unreadable'));
  expect(screen.queryByRole('button', { name: 'Cancel import' })).toBeNull();
});

test.each(['switch', 'disconnect'] as const)('wallet %s during a read preserves the browser-wide import without exposing the old account', async (action) => {
  const m = mountApp(); await settle(m);
  const wallet = m.services().wallet!, win = m.services().factories.win as any;
  win.injectedWeb3['polkadot-js'].enable = async () => ({ signer: {}, accounts: { get: async () => [{ address: ALICE }, { address: BOB }] } });
  await act(async () => { await wallet.connect('polkadot-js'); wallet.select(ALICE, 'polkadot-js'); await m.router.navigate('/activity'); await flush(); });
  await screen.findByRole('status', { name: t('activity.importStatus') }); await settle(m);
  const read = deferredFile(); choose(read.file);
  act(() => { if (action === 'switch') wallet.select(BOB, 'polkadot-js'); else wallet.disconnect(); });
  await finish(read);
  expect(status().textContent).toBe('Added 3. Skipped 0.1 newly saved for recovery.'); expect(m.services().activity.getSnapshot()).toHaveLength(1);
  // Another account sees the old account's move only as a count; with none connected every saved move is listed (audit UI-4).
  expect(JSON.parse(m.storage.getItem(movesKey(TESTNET.id))!)).toHaveLength(1); expect(screen.queryAllByRole('listitem')).toHaveLength(action === 'switch' ? 0 : 1);
  if (action === 'switch') expect(screen.getByText(t('activity.otherMoves', { n: '1' }))).toBeTruthy();
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

test.each(['cancel', 'resolve', 'reject'] as const)('ending a read by %s returns focus from the disappearing Cancel button to Import', async (outcome) => {
  setup(); const read = deferredFile(); choose(read.file); cancel().focus();
  expect(document.activeElement).toBe(cancel());
  if (outcome === 'cancel') fireEvent.click(cancel());
  await finish(read, outcome === 'reject');
  expect(document.activeElement).toBe(screen.getByLabelText(t('activity.import')));
});

test('completing an import does not steal focus from another control', async () => {
  const f = setup(); act(() => { f.activity.upsert(record('bbbb2222')); });
  const read = deferredFile(); choose(read.file);
  const button = screen.getByRole('button', { name: t('activity.export') }); button.focus();
  await finish(read); expect(document.activeElement).toBe(button);
});
