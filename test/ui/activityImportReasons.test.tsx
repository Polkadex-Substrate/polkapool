// @vitest-environment happy-dom
// UI-16: an import that fails says why. One test per row 1 to 8 of the design table.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import * as services from '../../src/ui/AppServices.tsx';
import { ActivityPage } from '../../src/features/activity/ActivityPage.tsx';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { activityKey } from '../../src/core/activity/activity.ts';
import { unreadableKey } from '../../src/core/storage/unreadable.ts';
import { movesKey } from '../../src/features/bridge/shared.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { t, tKey } from '../../src/copy/en.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { moveSetup } from '../helpers/moveSetup.ts';
import { flush } from '../helpers/fakeSession.ts';

const actors: ReturnType<typeof moveSetup>[] = [];
afterEach(() => { cleanup(); actors.splice(0).forEach((f) => f.c.stop()); vi.restoreAllMocks(); });
function setup(held: unknown[] = [], loading = false) {
  const f = moveSetup(); actors.push(f);
  if (held.length) f.storage.setItem(activityKey(TESTNET.id), JSON.stringify(held));
  const activity = new ActivityStore(f.storage, TESTNET.id);
  const svc = { net: f.net, hash: f.deps.hash, factories: { storage: f.storage, now: () => 1000 }, activity, session: null, move: loading ? null : f.c, loadMove: vi.fn(), moveLoadFailed: false, wallet: null } as unknown as services.AppServicesValue;
  vi.spyOn(services, 'useAppServices').mockImplementation(() => svc);
  render(<MemoryRouter><ActivityPage /></MemoryRouter>);
  return f;
}
const status = () => screen.getByRole('status', { name: 'Activity import status' });
async function pick(f: File) {
  await act(async () => { fireEvent.change(screen.getByLabelText(t('activity.import')), { target: { files: [f] } }); await flush(); });
}
const json = (v: unknown) => new File([JSON.stringify(v)], 'a.json', { type: 'application/json' });
function untouched(f: ReturnType<typeof setup>) {
  for (const k of [activityKey(TESTNET.id), movesKey(TESTNET.id), unreadableKey(TESTNET.id)]) expect(f.storage.getItem(k)).toBeNull();
}
const errorNote = () => status().querySelector('p.note.note-error');

test('1: a file over the limit says so, with the limit written as 2 MB, in the error style', async () => {
  const f = setup();
  const big = new File(['x'], 'a.json'); Object.defineProperty(big, 'size', { value: 2_000_001 });
  await pick(big);
  expect(status().textContent).toBe(t('activity.import.tooLarge', { size: '2 MB' }));
  expect(status().textContent).toContain('2 MB'); expect(status().textContent).toContain('Choose'); expect(errorNote()).toBeTruthy(); untouched(f);
});
test('2: a file the browser cannot read is unreadable', async () => {
  const f = setup(); const file = new File(['{}'], 'a.json'); vi.spyOn(file, 'text').mockRejectedValue(new Error('denied'));
  await pick(file);
  expect(status().textContent).toBe(t('activity.import.unreadable')); expect(errorNote()).toBeTruthy(); untouched(f);
});
test('3: text that is not JSON is unreadable and never reaches the legacy parser', async () => {
  const f = setup(); await pick(new File(['not json at all'], 'a.json'));
  expect(status().textContent).toBe(t('activity.import.unreadable')); untouched(f);
});
test('4: a JSON array is an old export and goes to the legacy parser', async () => {
  setup(); await pick(json([]));
  expect(status().textContent).toBe(t('activity.imported', { added: '0', skipped: '0' }));
  expect(status().querySelector('p.note-error, p.note-warn')).toBeNull();
});
test('5: JSON that is neither an object nor an array is unreadable', async () => {
  for (const v of [null, 5, 'text', true]) {
    cleanup(); const f = setup(); await pick(json(v));
    expect(status().textContent).toBe(t('activity.import.unreadable')); untouched(f);
  }
});
test('6: an object with another version names the format problem and prints nothing from the file', async () => {
  const f = setup(); await pick(json({ v: 'SECRET-VERSION', network: TESTNET.id, activity: [], moves: [] }));
  expect(status().textContent).toBe(t('activity.import.wrongVersion')); expect(status().textContent).not.toContain('SECRET'); untouched(f);
});
test('7: an object from another network names this network and prints nothing from the file', async () => {
  const f = setup(); await pick(json({ v: 2, network: 'SECRET-NET', activity: [], moves: [] }));
  expect(status().textContent).toBe(t('activity.import.wrongNetwork', { network: TESTNET.label })); expect(status().textContent).not.toContain('SECRET'); untouched(f);
});
test('8: an object whose activity or moves is not a list is unreadable', async () => {
  for (const b of [{ v: 2, network: TESTNET.id, activity: {}, moves: [] }, { v: 2, network: TESTNET.id, activity: [], moves: 'x' }]) {
    cleanup(); const f = setup(); await pick(json(b));
    expect(status().textContent).toBe(t('activity.import.unreadable')); untouched(f);
  }
});
test('9: a good file still imports and its result line is not a warning', async () => {
  setup(); await pick(json({ v: 2, network: TESTNET.id, activity: [], moves: [] }));
  expect(status().textContent).toBe(t('activity.imported', { added: '0', skipped: '0' })); expect(status().querySelector('p.note-error, p.note-warn')).toBeNull();
});
test('the region says "Reading" first so a repeat of the same failure is announced again', async () => {
  setup();
  await pick(new File(['nope'], 'a.json'));
  expect(status().textContent).toBe(t('activity.import.unreadable'));
  let resolve!: (s: string) => void; const slow = new File(['nope'], 'b.json'); vi.spyOn(slow, 'text').mockReturnValue(new Promise((r) => { resolve = r; }));
  await act(async () => { fireEvent.change(screen.getByLabelText(t('activity.import')), { target: { files: [slow] } }); await flush(); });
  expect(status().textContent).toBe(t('activity.importReading'));
  await act(async () => { resolve('nope'); await flush(); });
  expect(status().textContent).toBe(t('activity.import.unreadable'));
});

// Round 1 (25 Nov 2026): importing this browser's own export said "Added 0. Skipped 0." for a file of six
// records. Every record is accounted for: added, already here, or skipped with the reason.
const swap = (n: number, network: string = TESTNET.id) => ({
  v: 1, id: n.toString(16).padStart(8, '0'), network, account: 'esnNMVWvaZ7KMRdxEPjwJRmfo1QLQ8rx6gZTjLNaTM5dbifPw', kind: 'swap',
  createdMs: 1_000 + n, updatedMs: 1_000 + n, state: 'finalized', legs: [{ chain: 'polkadex', kind: 'swap', state: 'finalized', txHash: '0x' + n.toString(16).padStart(64, '0'), sentBlock: 100 }],
  amounts: { in: '10000000000000', outMin: '1777652' }, pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' }, appCommit: 'abc123', supportCode: '0xabababab',
});
test("this browser's own export, imported again, names the records already here", async () => {
  setup([swap(1), swap(2)]);
  await pick(json({ v: 2, network: TESTNET.id, activity: [swap(1), swap(2)], moves: [] }));
  expect(status().textContent).toBe(t('activity.imported', { added: '0', skipped: '0' }) + tKey('activity.importHeld', { n: '2' }));
});
test('each skipped record says why: unreadable, or for another network', async () => {
  setup();
  await pick(json({ v: 2, network: TESTNET.id, activity: [swap(1), swap(2, 'polkadex'), { v: 1, id: 'broken' }], moves: [] }));
  expect(status().textContent).toBe(t('activity.imported', { added: '1', skipped: '2' }) + tKey('activity.importSkippedUnreadable', { n: '1' }) + tKey('activity.importSkippedNetwork', { n: '1' }));
});

const summary = () => Array.from(status().querySelectorAll('p'), (p) => p.textContent);
const backup = (activity: unknown[], moves: unknown[], extra = {}) => ({ v: 2, network: TESTNET.id, activity, moves, ...extra });
const moveRow = () => JSON.parse(encodeMoves([savedMove()]))[0];

test.each(['legacy', 'bundle'])('%s import skips an older swap trimmed from full Activity history', async (format) => {
  const newer = Array.from({ length: 500 }, (_, i) => swap(i + 1));
  const f = setup(newer);
  await pick(json(format === 'legacy' ? [swap(0)] : backup([swap(0)], [])));
  expect(summary()).toEqual(['Added 0. Skipped 1.', '1 skipped because Activity history is full.']);
  const stored = JSON.parse(f.storage.getItem(activityKey(TESTNET.id))!);
  expect(stored).toHaveLength(500);
  expect(stored).not.toContainEqual(expect.objectContaining({ id: swap(0).id }));
});

test('two move rows with the same ID account for both rows and store one move', async () => {
  const f = setup(), row = moveRow();
  await pick(json(backup([], [row, row])));
  expect(summary()).toEqual(['Added 1. Skipped 1.', '1 skipped because the file repeats a move ID.']);
  expect(JSON.parse(f.storage.getItem(movesKey(TESTNET.id))!).map((r: { id: string }) => r.id)).toEqual([row.id]);
});

test.each([false, true])('move import distinguishes a genesis mismatch from malformed data, loading = %s', async (loading) => {
  const f = setup([], loading);
  await pick(json(backup([], [{ ...moveRow(), network: '0x' + '00'.repeat(32) }, null])));
  expect(summary()).toEqual(['Added 0. Skipped 2.', t('activity.importSkippedUnreadable', { n: '1' }), t('activity.importSkippedNetwork', { n: '1' })]);
  expect(f.c.getSnapshot().history).toEqual([]);
});

test('a recovery-only backup reports newly saved and already saved rows on consecutive imports', async () => {
  const f = setup();
  const row = { key: activityKey(TESTNET.id), raw: '{"future":1}', firstSeen: 15, reason: 'invalid' };
  const file = backup([], [], { activityUnreadable: [row] });
  await pick(json(file));
  expect(summary()).toEqual(['Added 1. Skipped 0.', '1 newly saved for recovery.']);
  await pick(json(file));
  expect(summary()).toEqual(['Added 0. Skipped 0.', '1 already saved for recovery.']);
  expect(JSON.parse(f.storage.getItem(unreadableKey(TESTNET.id))!)).toEqual([row]);
});

test('Activity counts rows retained after reconciling history saved by another tab during the file read', async () => {
  const f = setup();
  const newer = Array.from({ length: 500 }, (_, i) => swap(i + 1));
  f.storage.setItem(activityKey(TESTNET.id), JSON.stringify(newer));
  await pick(json([swap(0)]));
  expect(summary()).toEqual(['Added 0. Skipped 1.', '1 skipped because Activity history is full.']);
  expect(JSON.parse(f.storage.getItem(activityKey(TESTNET.id))!)).toHaveLength(500);
});

test('empty backup controls lead with Import and a failed file can be retried in place', async () => {
  const f = setup();
  const input = screen.getByLabelText(t('activity.import'));
  expect(screen.queryByText(t('activity.exportScope'))).toBeNull();
  expect(screen.queryByText(t('activity.exportRecovery'))).toBeNull();
  expect(input.closest('.toolbar')!.firstElementChild).toBe(input.closest('label'));
  await pick(json({ v: 2, network: 'elsewhere', activity: [], moves: [] }));
  expect(status().textContent).toContain('Choose');
  untouched(f);
  await pick(json({ v: 2, network: TESTNET.id, activity: [], moves: [] }));
  expect(status().textContent).toBe(t('activity.imported', { added: '0', skipped: '0' }));
  expect(screen.getByLabelText(t('activity.import'))).toBe(input);
});
