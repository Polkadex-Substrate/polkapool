// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { activityKey, type ActivityRecord } from '../../src/core/activity/activity.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { movesKey } from '../../src/features/bridge/shared.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { flush, memoryStorage, TX_HASH } from '../helpers/fakeSession.ts';
import { ALICE, BOB } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const LOCAL = activityKey(TESTNET.id), MOVES = movesKey(TESTNET.id);
const localWarning = 'This browser could not save your latest swap and pool activity. Export Activity before leaving this page.';
const moveWarning = 'This browser could not save your latest move history. Export Activity before leaving this page.';
const button = (kind: 'local' | 'moves' = 'local') => screen.getByRole('button', { name: kind === 'local' ? 'Retry saving swaps and pools' : 'Retry saving moves' });
const feedback = (kind: 'local' | 'moves' = 'local') => screen.getByRole('status', { name: kind === 'local' ? 'Swap and pool save status' : 'Move history save status' });
function record(kind: ActivityRecord['kind'] = 'swap', patch: Partial<ActivityRecord> = {}): ActivityRecord {
  return { v: 1, id: 'abcd1234', network: TESTNET.id, account: ALICE, kind, state: 'finalized', createdMs: 5, updatedMs: 5,
    legs: [{ chain: 'polkadex', kind, state: 'finalized', txHash: TX_HASH, sentBlock: 10 }], amounts: { in: '1000000000000', outMin: '1', pdex: '1', usdt: '1' },
    ...(kind === 'swap' ? { pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' } as const } : {}), appCommit: 'test', supportCode: '0xabcd1234', ...patch };
}
const unknownMove = () => savedMove({ hash: null, commitment: null, state: 'unknown' });
async function open() {
  const storage = memoryStorage(); storage.setItem(LOCAL, JSON.stringify([record()])); storage.setItem(MOVES, encodeMoves([unknownMove()]));
  const denied = new Set<string>(), original = storage.setItem.bind(storage);
  const write = vi.spyOn(storage, 'setItem').mockImplementation((key, value) => { if (denied.has(key)) throw new Error('quota'); original(key, value); });
  const m = mountApp({ storage }); await settle(m); await waitFor(() => expect(m.services().move).not.toBeNull());
  const verify = vi.spyOn(m.services().session!, 'verify');
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await m.router.navigate('/activity'); await flush(); });
  await screen.findByRole('region', { name: t('activity.localTitle') });
  return { ...m, denied, write, verify, local: m.services().activity, move: m.services().move! };
}
function captureExport() {
  let blob!: Blob;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blob = b as Blob; return 'blob:test'; });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  return () => blob.text().then(JSON.parse);
}

test.each(['swap', 'poolAdd', 'poolRemove'] as const)('a failed %s history write is visible even when initial storage reads succeeded', async (kind) => {
  const m = await open(); m.denied.add(LOCAL);
  act(() => { m.local.upsert(record(kind)); });
  expect(screen.getByText(localWarning).getAttribute('role')).toBe('alert'); expect(button()).toBeTruthy();
  expect(m.local.readable).toBe(true); expect(m.local.writable()).toBe(false); expect(m.verify).not.toHaveBeenCalled();
});

test.each(['local', 'moves'] as const)('%s retry reports repeated failure, then saves the latest records without a network read or send', async (kind) => {
  const m = await open(), key = kind === 'local' ? LOCAL : MOVES; m.denied.add(key);
  act(() => { if (kind === 'local') m.local.upsert(record()); else m.move.importHistory(encodeMoves([unknownMove()])); });
  fireEvent.click(button(kind)); fireEvent.click(button(kind));
  expect(feedback(kind).textContent).toContain('Saving still failed.');
  act(() => {
    if (kind === 'local') m.local.upsert(record('poolAdd', { id: 'bbbb1111', account: BOB }));
    else m.move.importHistory(encodeMoves([savedMove({ id: 'second', sender: BOB, hash: null, commitment: null, state: 'unknown' })]));
  });
  m.denied.delete(key); fireEvent.click(button(kind));
  expect(feedback(kind).textContent).toBe(kind === 'local' ? 'Swap and pool activity saved in this browser.' : 'Move history saved in this browser.');
  expect(screen.queryByText(kind === 'local' ? localWarning : moveWarning)).toBeNull();
  expect(JSON.parse(m.storage.getItem(key)!)).toHaveLength(2);
  expect(m.verify).not.toHaveBeenCalled(); expect(m.chain.source).not.toHaveBeenCalled(); expect(m.f.sent).toHaveLength(0); expect(m.send).not.toHaveBeenCalled();
});

test('local and move failures remain independent, including while disconnected or filtered', async () => {
  const m = await open(); m.denied.add(LOCAL); m.denied.add(MOVES);
  act(() => { m.local.upsert(record()); m.move.importHistory(encodeMoves([unknownMove()])); });
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search activity' }), { target: { value: 'no-match' } });
  expect(screen.getByText(localWarning)).toBeTruthy(); expect(screen.getByText(moveWarning)).toBeTruthy();
  act(() => { m.services().wallet!.disconnect(); });
  m.denied.delete(LOCAL); fireEvent.click(button());
  expect(screen.queryByText(localWarning)).toBeNull(); expect(screen.getByText(moveWarning)).toBeTruthy();
  m.denied.delete(MOVES); fireEvent.click(button('moves')); expect(screen.queryByText(moveWarning)).toBeNull();
  expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

test('Export includes unsaved local and move changes and does not claim the browser saved them', async () => {
  const m = await open(), read = captureExport(); m.denied.add(LOCAL); m.denied.add(MOVES);
  act(() => {
    m.local.upsert(record('poolAdd', { id: 'bbbb1111', account: BOB }));
    m.move.importHistory(encodeMoves([savedMove({ id: 'second', hash: null, commitment: null, state: 'unknown' })]));
  });
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search activity' }), { target: { value: 'no-match' } });
  fireEvent.click(screen.getByRole('button', { name: t('activity.export') })); const backup = await read();
  expect(backup.activity).toHaveLength(2); expect(backup.moves).toHaveLength(2);
  expect(JSON.parse(m.storage.getItem(LOCAL)!)).toHaveLength(1); expect(JSON.parse(m.storage.getItem(MOVES)!)).toHaveLength(1);
  expect(screen.getByText(localWarning)).toBeTruthy(); expect(screen.getByText(moveWarning)).toBeTruthy();
});

test('a successful network check still warns when its new result cannot be saved; retry only writes the result', async () => {
  const m = await open(); m.denied.add(LOCAL);
  m.verify.mockResolvedValueOnce({ found: true, finalized: true, blockHash: TX_HASH, blockNumber: 11, outcome: { ok: true }, swap: null, liquidity: null, feePaid: 123n });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('activity.verify') })); await flush(); });
  expect(screen.getByText(t('activity.found'))).toBeTruthy(); expect(screen.getByText(localWarning)).toBeTruthy();
  m.denied.delete(LOCAL); fireEvent.click(button());
  expect(JSON.parse(m.storage.getItem(LOCAL)!)[0].amounts.feePaid).toBe('123'); expect(m.verify).toHaveBeenCalledTimes(1);
});

test('an import retained only in memory has a save warning and can be saved without reimporting', async () => {
  const m = await open(); m.denied.add(LOCAL); m.denied.add(MOVES);
  const withdrawal = record('poolRemove', { id: 'bbbb1111' });
  withdrawal.legs[0].txHash = '0x' + 'ef'.repeat(32);
  const file = new File([JSON.stringify({ v: 2, network: TESTNET.id, activity: [withdrawal],
    moves: JSON.parse(encodeMoves([savedMove({ id: 'second', hash: null, commitment: null, state: 'unknown' })])) })], 'activity.json', { type: 'application/json' });
  await act(async () => { fireEvent.change(screen.getByLabelText(t('activity.import')), { target: { files: [file] } }); await flush(); });
  expect(screen.getByText(localWarning)).toBeTruthy(); expect(screen.getByText(moveWarning)).toBeTruthy();
  m.denied.clear(); fireEvent.click(button()); fireEvent.click(button('moves'));
  expect(JSON.parse(m.storage.getItem(LOCAL)!)).toHaveLength(2); expect(JSON.parse(m.storage.getItem(MOVES)!)).toHaveLength(2);
  expect(JSON.parse(m.storage.getItem(LOCAL)!)).toContainEqual(expect.objectContaining({ id: withdrawal.id, unverified: true, state: 'unconfirmed' }));
});

test('retry preserves a removal instead of restoring the old on-disk record', async () => {
  const m = await open(); m.denied.add(LOCAL); act(() => { m.local.remove('abcd1234'); });
  expect(screen.getByText(localWarning)).toBeTruthy(); expect(JSON.parse(m.storage.getItem(LOCAL)!)).toHaveLength(1);
  m.denied.delete(LOCAL); fireEvent.click(button()); expect(JSON.parse(m.storage.getItem(LOCAL)!)).toEqual([]);
});
