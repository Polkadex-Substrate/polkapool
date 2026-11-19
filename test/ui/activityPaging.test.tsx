// @vitest-environment happy-dom
// UI-18: fifty rows at a time, the count follows the typing after 400 ms, the near-limit note.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { activityKey, type ActivityRecord } from '../../src/core/activity/activity.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { movesKey } from '../../src/features/bridge/shared.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';
import { ALICE } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });
const hex = (n: number, digit = 'a') => n.toString(16).padStart(8, '0') + digit.repeat(56);
const swap = (n: number): ActivityRecord => ({
  v: 1, id: hex(n).slice(0, 8), network: TESTNET.id, account: ALICE, kind: 'swap', createdMs: 1_000 + n, updatedMs: 1_000 + n, state: 'failed',
  legs: [{ chain: 'polkadex', kind: 'swap', state: 'failed', txHash: `0x${hex(n)}`, sentBlock: 10 }], amounts: { in: '1000000000000', outMin: '1000000' },
  pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' }, appCommit: 'test', supportCode: `0x${hex(n).slice(0, 8)}`,
});
const move = (n: number) => savedMove({ id: `mv${n}`, hash: `0x${hex(n, 'b')}`, created: 5_000 + n, state: 'delivered' });
async function open(swaps: number, moves = 0) {
  const storage = memoryStorage();
  storage.setItem(activityKey(TESTNET.id), JSON.stringify(Array.from({ length: swaps }, (_, i) => swap(i + 1))));
  if (moves) storage.setItem(movesKey(TESTNET.id), encodeMoves(Array.from({ length: moves }, (_, i) => move(i + 1))));
  const m = mountApp({ storage }); await settle(m);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await m.router.navigate('/activity'); await flush(); });
  await screen.findByRole('heading', { name: 'Activity' });
  await screen.findByRole('region', { name: t(swaps ? 'activity.localTitle' : 'move.historyTitle') });
  return m;
}
const swapSection = () => screen.getByRole('region', { name: t('activity.localTitle') });
const rows = (root: HTMLElement) => within(root).queryAllByRole('listitem').filter((li) => li.classList.contains('activity-item'));
const count = () => screen.getByRole('status', { name: 'Activity results' }).textContent;
const more = (root: HTMLElement = swapSection()) => within(root).queryByRole('button', { name: /^Show \d+ more$/ });

test('120 swaps: 50 rows, "Show 50 more", and the count says 120 found', async () => {
  await open(120);
  expect(rows(swapSection())).toHaveLength(50); expect(more()!.textContent).toBe('Show 50 more'); expect(count()).toBe('Items found: 120');
  expect(more()!.className).toContain('btn-secondary');
});
test('Show more by keyboard shows the next page and puts focus on the first new row, never on the button', async () => {
  await open(120);
  const user = userEvent.setup(); more()!.focus(); await user.keyboard('{Enter}');
  expect(rows(swapSection())).toHaveLength(100); expect(document.activeElement).toBe(rows(swapSection())[50]);
  expect(more()!.textContent).toBe('Show 20 more');
  more()!.focus(); await user.keyboard('{Enter}');
  expect(rows(swapSection())).toHaveLength(120); expect(more()).toBeNull(); expect(document.activeElement).toBe(rows(swapSection())[100]);
  expect(count()).toBe('Items found: 120');
});
test('a filter change, and Clear filters, go back to fifty', async () => {
  await open(120);
  fireEvent.click(more()!); expect(rows(swapSection())).toHaveLength(100);
  fireEvent.change(screen.getByRole('combobox', { name: 'Activity type' }), { target: { value: 'swap' } });
  expect(rows(swapSection())).toHaveLength(50);
  fireEvent.click(more()!); fireEvent.click(screen.getByRole('button', { name: t('activity.clearFilters') }));
  expect(rows(swapSection())).toHaveLength(50);
  fireEvent.click(more()!); fireEvent.change(screen.getByRole('searchbox', { name: 'Search activity' }), { target: { value: 'PDEX' } });
  expect(rows(swapSection())).toHaveLength(50);
});
test('search and the other controls act on the whole history, then the list is cut', async () => {
  await open(120);
  fireEvent.change(screen.getByRole('combobox', { name: 'Activity status' }), { target: { value: 'stopped' } });
  expect(count()).toBe('Items found: 120'); expect(rows(swapSection())).toHaveLength(50);
  fireEvent.change(screen.getByRole('combobox', { name: 'Activity status' }), { target: { value: 'completed' } });
  expect(count()).toBe('Items found: 0'); expect(screen.queryByRole('region', { name: t('activity.localTitle') })).toBeNull();
});
test('moves are cut the same way and their button moves focus to their first new row', async () => {
  await open(0, 120);
  const section = screen.getByRole('region', { name: t('move.historyTitle') });
  expect(rows(section)).toHaveLength(50); expect(more(section)!.textContent).toBe('Show 50 more');
  fireEvent.click(more(section)!);
  expect(rows(section)).toHaveLength(100); expect(document.activeElement).toBe(rows(section)[50]);
});
test('the count follows the typing 400 ms after the last key; the list follows at once; a select is at once', async () => {
  await open(3);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const input = screen.getByRole('searchbox', { name: 'Search activity' });
  fireEvent.change(input, { target: { value: 'zzz' } });
  expect(rows(screen.queryByRole('region', { name: t('activity.localTitle') }) ?? document.body)).toHaveLength(0);
  expect(count()).toBe('Items found: 3');
  act(() => { vi.advanceTimersByTime(399); }); expect(count()).toBe('Items found: 3');
  fireEvent.change(input, { target: { value: 'zzzz' } }); act(() => { vi.advanceTimersByTime(399); }); expect(count()).toBe('Items found: 3');
  act(() => { vi.advanceTimersByTime(1); }); expect(count()).toBe('Items found: 0');
  fireEvent.change(input, { target: { value: '' } }); act(() => { vi.advanceTimersByTime(400); }); expect(count()).toBe('Items found: 3');
  fireEvent.change(screen.getByRole('combobox', { name: 'Activity status' }), { target: { value: 'completed' } }); expect(count()).toBe('Items found: 0');
  fireEvent.change(input, { target: { value: 'zz' } }); fireEvent.click(screen.getByRole('button', { name: t('activity.clearFilters') })); expect(count()).toBe('Items found: 3');
});
test('the near-limit note appears at 90% of the cap in either list, and not before', async () => {
  await open(449); expect(screen.queryByText(/This browser keeps the newest/)).toBeNull(); cleanup();
  await open(450); expect(screen.getByText(t('activity.nearLimit', { max: '500' })).className).toBe('note');
  const note = screen.getByText(t('activity.nearLimit', { max: '500' })); expect(note.closest('[role="status"],[role="alert"]')).toBeNull();
  cleanup(); await open(0, 450); expect(screen.getByText(t('activity.nearLimit', { max: '500' }))).toBeTruthy();
});
