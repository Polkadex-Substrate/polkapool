// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { activityKey, type ActivityRecord } from '../../src/core/activity/activity.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { movesKey } from '../../src/features/bridge/shared.ts';
import { waitForActivityPage } from '../helpers/activityPage.ts';
import { pageLoaders } from '../../src/ui/pageLoaders.ts';
import { loaders } from '../../src/features/bridge/loaders.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';
import { ALICE, BOB, ETH, COMMITMENT } from '../helpers/moveSetup.ts';
import { EvmBridge } from '../../src/bridge/evm.ts';
import { savedMove } from '../helpers/savedMove.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const HASH = (digit: string) => `0x${digit.repeat(64)}`;
const local = (kind: ActivityRecord['kind'], digit: string): ActivityRecord => ({
  v: 1, id: digit.repeat(8), network: TESTNET.id, account: ALICE, kind, createdMs: 1000, updatedMs: 1000,
  state: 'failed', legs: [{ chain: 'polkadex', kind, state: 'failed', txHash: HASH(digit), sentBlock: 10 }],
  amounts: kind === 'swap' ? { in: '1000000000000', outMin: '1000000' } : { pdex: '1000000000000', usdt: '1000000', pdexMin: '1', usdtMin: '1', shares: '10' },
  ...(kind === 'swap' ? { pair: { from: 'PDEX' as const, to: 'USDT' as const, kind: 'exactIn' as const } } : {}),
  appCommit: 'test', supportCode: `0x${digit.repeat(8)}`,
});
const locals = [local('swap', 'a'), local('poolAdd', 'b'), local('poolRemove', 'c')];
const usdt = savedMove({ id: 'usdt', hash: HASH('d'), created: 1000 });
const pdex = savedMove({ id: 'pdex', hash: HASH('e'), created: 2000, recipient: `0x${'22'.repeat(20)}`,
  form: { direction: 'out', asset: 'PDEX', text: '1', recipient: `0x${'22'.repeat(20)}` },
  route: { ...usdt.route, asset: 'PDEX', assetId: '0', localDecimals: 12, evmDecimals: 18 }, amount: '1000000000000' });
const other = savedMove({ id: 'other', sender: BOB, hash: HASH('f'), created: 3000 });
const search = () => screen.getByRole('searchbox', { name: 'Search activity' }) as HTMLInputElement;
const type = () => screen.getByRole('combobox', { name: 'Activity type' }) as HTMLSelectElement;
const count = () => screen.getByRole('status', { name: 'Activity results' }).textContent;
// The count follows typing 400 ms after the last key (UI-18 4.2), so a search waits for it.
const setSearch = async (text: string) => { fireEvent.change(search(), { target: { value: text } }); await act(async () => { await new Promise((r) => setTimeout(r, 420)); }); };
const setType = (value: string) => fireEvent.change(type(), { target: { value } });
const noMatches = () => screen.queryByRole('heading', { name: 'No matching activity' });

async function open(options: { pending?: boolean; unreadable?: boolean; moves?: ReturnType<typeof savedMove>[] } = {}) {
  let releaseMoves = () => {}, releasePage = () => {};
  if (options.pending) {
    // Render the loading heading before Activity. Its Move history loads separately.
    const page = pageLoaders.activity, held = new Promise<void>(resolve => { releasePage = resolve; });
    vi.spyOn(pageLoaders, 'activity').mockImplementationOnce(async () => { await held; return page(); });
    const real = loaders.controller, gate = new Promise<void>((resolve) => { releaseMoves = resolve; });
    vi.spyOn(loaders, 'controller').mockImplementation(async () => { await gate; return real(); });
  }
  const storage = memoryStorage(); storage.setItem(activityKey(TESTNET.id), JSON.stringify(locals));
  storage.setItem(movesKey(TESTNET.id), encodeMoves(options.unreadable ? [usdt, pdex, other, { future: true } as any] : options.moves ?? [usdt, pdex, other]));
  const m = mountApp({ storage }); await settle(m);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await m.router.navigate('/activity'); await flush(); });
  if (options.pending) {
    expect(screen.getByText(t('page.loading', { page: t('nav.activity') }))).toBeTruthy();
    releasePage();
  }
  await waitForActivityPage();
  if (!options.pending) await screen.findByRole('region', { name: t('move.historyTitle') });
  return { ...m, releaseMoves };
}

test('Activity offers named type and search controls and counts only the selected account', async () => {
  const m = await open();
  expect(screen.getByRole('search', { name: 'Filter activity' })).toBeTruthy();
  expect(search().placeholder).toBe('Asset, network, address or reference'); expect(search().maxLength).toBe(200);
  expect(type().value).toBe('all'); expect([...type().options].map((o) => o.text)).toEqual(['All activity', 'Swaps', 'Pool changes', 'Pool deposits', 'Pool withdrawals', 'Network moves', 'Incoming transfers', 'Outgoing transfers', 'Token approvals']);
  expect(count()).toBe('Items found: 5'); expect(screen.getAllByRole('listitem')).toHaveLength(5);
  expect(screen.queryByText(other.hash!)).toBeNull(); expect(m.f.sent).toHaveLength(0);
});

test.each([['swap', 1], ['pool', 2], ['move', 2]] as const)('%s filters the visible types without losing stored history', async (kind, n) => {
  const m = await open(); const before = m.services().activity.exportText(), moves = m.services().move!.exportHistory();
  setType(kind); expect(count()).toBe(`Items found: ${n}`); expect(screen.getAllByRole('listitem')).toHaveLength(n);
  if (kind === 'swap') expect(screen.getByText(t('activity.swapLine', { from: 'PDEX', to: 'tUSDT' }))).toBeTruthy();
  if (kind === 'pool') for (const key of ['activity.poolAddLine', 'activity.poolRemoveLine'] as const) expect(screen.getByText(t(key))).toBeTruthy();
  if (kind === 'move') expect(screen.getByText(pdex.hash!)).toBeTruthy();
  expect(m.services().activity.exportText()).toBe(before); expect(m.services().move!.exportHistory()).toBe(moves);
});

test.each([['pDeX', 4], ['tUsDt', 4], [ALICE, 5], [ETH, 1], ['aaaaaaaaaaaa', 1], ['0xcccccccc', 1]])('search %s matches assets, addresses and full or partial references', async (query, n) => {
  await open(); await setSearch(query); expect(count()).toBe(`Items found: ${n}`); expect(screen.getAllByRole('listitem')).toHaveLength(n);
});

test('type and whitespace-separated search terms combine, and Clear filters restores all account activity', async () => {
  await open(); setType('move'); await setSearch('  usdt\n  dddd  ');
  expect(count()).toBe('Items found: 1'); expect(screen.getByText(usdt.hash!)).toBeTruthy(); expect(screen.queryByText(pdex.hash!)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(type().value).toBe('all'); expect(search().value).toBe(''); expect(count()).toBe('Items found: 5');
});

test('no matches, including a literal regex character, never means no saved activity', async () => {
  await open(); await setSearch('[');
  expect(noMatches()).toBeTruthy(); expect(screen.getByText('Try another search or activity type.')).toBeTruthy();
  expect(count()).toBe('Items found: 0'); expect(screen.queryByRole('heading', { name: t('activity.emptyTitle') })).toBeNull();
  await setSearch(other.hash!); expect(noMatches()).toBeTruthy(); expect(screen.queryByText(other.hash!)).toBeNull();
});

test.each(['loading', 'unreadable'] as const)('%s history keeps its warning and qualifies filtered empty results', async (kind) => {
  await open(kind === 'loading' ? { pending: true } : { unreadable: true }); await setSearch('no-such-reference');
  expect(noMatches()).toBeTruthy(); expect(screen.getByText('Only the activity available now has been searched.')).toBeTruthy();
  expect(screen.queryByText('Try another search or activity type.')).toBeNull();
  expect(screen.getByText(t(kind === 'loading' ? 'activity.movesLoading' : 'activity.unreadable', { n: '1' }))).toBeTruthy();
});

test('a verified delivery reference becomes searchable as tracking updates', async () => {
  // Read again from the sending network: no delivery reference is saved yet.
  const m = await open({ moves: [usdt, pdex, other].map((r) => ({ ...r, state: 'source' as const, commitment: null })) }); setType('move'); await setSearch(COMMITMENT);
  expect(noMatches()).toBeTruthy();
  vi.mocked(m.chain.source).mockResolvedValue({ state: 'sent', commitment: COMMITMENT });
  await act(async () => { await m.services().move!.poll(usdt.id); });
  expect(noMatches()).toBeNull(); expect(count()).toBe('Items found: 1'); expect(screen.getByText(usdt.hash!)).toBeTruthy();
  expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

test('a newly imported matching move appears in the current filter without resending anything', async () => {
  const user = userEvent.setup(), m = await open(); const added = savedMove({ id: 'imported', hash: HASH('7'), created: 9000 });
  setType('move'); await setSearch(added.hash!); expect(noMatches()).toBeTruthy();
  const bundle = JSON.stringify({ v: 2, network: TESTNET.id, activity: [], moves: JSON.parse(encodeMoves([added])) });
  await user.upload(screen.getByLabelText(t('activity.import')), new File([bundle], 'activity.json', { type: 'application/json' }));
  expect(await screen.findByText(added.hash!)).toBeTruthy(); expect(count()).toBe('Items found: 1');
  expect(type().value).toBe('move'); expect(search().value).toBe(added.hash);
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

test('Export remains a complete backup when the visible filter has no results', async () => {
  await open(); setType('pool'); await setSearch('none');
  let blob!: Blob;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blob = b as Blob; return 'blob:backup'; });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {}); vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  fireEvent.click(screen.getByRole('button', { name: t('activity.export') }));
  const backup = JSON.parse(await blob.text()); expect(backup.activity).toHaveLength(3); expect(backup.moves).toHaveLength(3);
  expect(backup.moves.map((r: { id: string }) => r.id)).toContain(other.id);
});

test('account changes and disconnect discard filters and do not expose the previous account', async () => {
  const m = await open(); setType('pool'); await setSearch('not-found');
  const wallet = m.services().wallet!, win = m.services().factories.win as any;
  win.injectedWeb3['polkadot-js'].enable = async () => ({ signer: {}, accounts: { get: async () => [{ address: ALICE }, { address: BOB }] } });
  await act(async () => { await wallet.connect('polkadot-js'); wallet.select(BOB, 'polkadot-js'); });
  expect(type().value).toBe('all'); expect(search().value).toBe(''); expect(count()).toBe('Items found: 1');
  expect(screen.getByText(other.hash!)).toBeTruthy(); expect(screen.queryByText(usdt.hash!)).toBeNull();
  // With no wallet every saved move is listed (audit UI-4), with fresh filters; swaps and pool changes are not.
  await setSearch('none'); act(() => { wallet.disconnect(); });
  expect(search().value).toBe(''); expect(count()).toBe('Items found: 3');
  expect(screen.getByText(other.hash!)).toBeTruthy(); expect(screen.getByText(usdt.hash!)).toBeTruthy();
  await act(async () => { await wallet.connect('polkadot-js'); wallet.select(ALICE, 'polkadot-js'); });
  expect(search().value).toBe(''); expect(type().value).toBe('all'); expect(count()).toBe('Items found: 5');
});

test('searching and switching type never initiates another network check or writes a backup', async () => {
  const m = await open(), writes = vi.spyOn(m.storage, 'setItem'), poll = vi.spyOn(m.services().move!, 'poll');
  await setSearch('USDT'); setType('move'); await setSearch(''); setType('pool');
  expect(writes).not.toHaveBeenCalled(); expect(poll).not.toHaveBeenCalled();
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

test('a delayed history load replaces the saved rows in the filtered result without resetting the current search', async () => {
  const m = await open({ pending: true }); setType('move'); await setSearch(usdt.hash!);
  // While the history loads the saved move is listed as stored, read-only (audit UI-10).
  expect(noMatches()).toBeNull(); expect(screen.getByText(usdt.hash!)).toBeTruthy(); expect(screen.getByText(t('move.check.offline'))).toBeTruthy();
  expect(count()).toBe('Items found: 1');
  await act(async () => { m.releaseMoves(); await flush(); });
  expect(await screen.findByText(usdt.hash!)).toBeTruthy(); expect(screen.queryByText(t('move.check.offline'))).toBeNull();
  expect(type().value).toBe('move'); expect(search().value).toBe(usdt.hash); expect(count()).toBe('Items found: 1');
});


test('network search scopes to the connected account and combines with asset and type filters', async () => {
  await open(); await setSearch('sEpOlIa'); expect(count()).toBe('Items found: 2');
  expect(screen.queryByText(other.hash!)).toBeNull();
  await setSearch('Sepolia PDEX'); expect(count()).toBe('Items found: 1');
  expect(screen.getByText(pdex.hash!)).toBeTruthy();
  setType('pool'); expect(count()).toBe('Items found: 0');
  await setSearch(TESTNET.label); expect(count()).toBe('Items found: 2');
  setType('all'); expect(count()).toBe('Items found: 5');
});


test.each([['poolAdd', 'Pool deposits', 'b'], ['poolRemove', 'Pool withdrawals', 'c']])('%s separates pool operations without changing the saved history', async (kind, label, digit) => {
  const m = await open(), user = userEvent.setup();
  const before = m.services().activity.getSnapshot();
  await user.selectOptions(type(), screen.getByRole('option', { name: label }));
  expect(type().value).toBe(kind); expect(count()).toBe('Items found: 1');
  await setSearch(`${TESTNET.label} ${digit.repeat(8)}`); expect(count()).toBe('Items found: 1');
  await setSearch('no-match'); expect(count()).toBe('Items found: 0');
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(type().value).toBe('all'); expect(search().value).toBe(''); expect(count()).toBe('Items found: 5');
  expect(m.services().activity.getSnapshot()).toEqual(before);
});


test.each([['moveIn', 'Incoming transfers', 'incoming'], ['moveOut', 'Outgoing transfers', 'usdt'], ['approval', 'Token approvals', 'approval']])('%s filters bridge actions without exposing another account', async (kind, label, id) => {
  const incoming = savedMove({ id: 'incoming', hash: HASH('1'), state: 'delivered', sender: ETH, recipient: ALICE,
    form: { direction: 'in', asset: 'USDT', text: '1', recipient: ALICE }, evmTx: { from: ETH, to: ETH, data: '0x4800', value: '0x0' } });
  const approval = { ...incoming, id: 'approval', hash: HASH('2'), approval: true, state: 'approved' as const, timeoutSeconds: null };
  const m = await open({ moves: [usdt, incoming, approval, other] }), user = userEvent.setup();
  const before = m.services().move!.getSnapshot().history;
  await user.selectOptions(type(), screen.getByRole('option', { name: label }));
  expect(type().value).toBe(kind); expect(count()).toBe('Items found: 1');
  await setSearch(`Sepolia ${id}`); expect(count()).toBe('Items found: 1');
  expect(screen.queryByText(other.hash!)).toBeNull();
  await setSearch('no-match'); expect(count()).toBe('Items found: 0');
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(count()).toBe('Items found: 6'); setType('move'); expect(count()).toBe('Items found: 3');
  expect(m.services().move!.getSnapshot().history).toEqual(before);
});

test('status combines with type and search, and Clear filters restores all statuses', async () => {
  await open(); const user = userEvent.setup();
  const status = screen.getByRole('combobox', { name: 'Activity status' }) as HTMLSelectElement;
  expect([...status.options].map((o) => o.text)).toEqual(['All statuses', 'Pending or uncertain', 'Completed', 'Stopped']);
  await user.selectOptions(status, 'pending'); expect(count()).toBe('Items found: 2');
  setType('swap'); expect(count()).toBe('Items found: 0');
  await user.selectOptions(status, 'stopped'); expect(count()).toBe('Items found: 1');
  await setSearch('no-match'); expect(count()).toBe('Items found: 0');
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(status.value).toBe('all'); expect(type().value).toBe('all'); expect(search().value).toBe('');
  expect(count()).toBe('Items found: 5');
  await user.selectOptions(status, 'completed'); expect(count()).toBe('Items found: 0');
  expect(noMatches()).toBeTruthy(); expect(screen.queryByRole('heading', { name: t('activity.emptyTitle') })).toBeNull();
});

// Characterization: the filter follows the existing controller's verified updates.
test('a delivered move leaves the pending filter without resetting its controls', async () => {
  const m = await open(); const status = screen.getByRole('combobox', { name: 'Activity status' }) as HTMLSelectElement;
  fireEvent.change(status, { target: { value: 'pending' } }); setType('move'); await setSearch(usdt.hash!);
  expect(count()).toBe('Items found: 1');
  vi.mocked(m.chain.source).mockResolvedValue({ state: 'sent', commitment: COMMITMENT });
  vi.spyOn(EvmBridge.prototype, 'delivered').mockResolvedValue(true);
  await act(async () => { await m.services().move!.poll(usdt.id); });
  expect(count()).toBe('Items found: 0'); expect(status.value).toBe('pending'); expect(search().value).toBe(usdt.hash);
  fireEvent.change(status, { target: { value: 'completed' } }); expect(count()).toBe('Items found: 1');
  expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

test('oldest-first ordering combines with filters and Clear filters restores newest first', async () => {
  const m = await open(), user = userEvent.setup(); const before = m.services().move!.getSnapshot().history;
  const order = screen.getByRole('combobox', { name: 'Activity order' }) as HTMLSelectElement;
  expect([...order.options].map((o) => o.text)).toEqual(['Newest first', 'Oldest first']);
  setType('move'); await user.selectOptions(order, 'oldest');
  const rows = () => [...document.querySelectorAll('.move-history > li')].map((row) => row.textContent);
  expect(rows()[0]).toContain(usdt.hash); expect(rows()[1]).toContain(pdex.hash);
  await setSearch(usdt.hash!); expect(count()).toBe('Items found: 1'); expect(order.value).toBe('oldest');
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(order.value).toBe('newest'); expect(rows()[0]).toContain(pdex.hash); expect(rows()[1]).toContain(usdt.hash);
  expect(count()).toBe('Items found: 5'); expect(m.services().move!.getSnapshot().history).toEqual(before);
});

test.each([false, true])('Activity follows another tab without writing back, Move loading %s', async pending => {
  const m = await open({ pending, moves: [usdt] });
  const key = activityKey(TESTNET.id), moveKey = movesKey(TESTNET.id);
  const current = m.services().move?.getSnapshot().record;
  m.storage.setItem(key, JSON.stringify([...locals, local('swap', '8')]));
  m.storage.setItem(moveKey, encodeMoves([pdex, usdt]));
  const write = vi.spyOn(m.storage, 'setItem');
  const notify = (key: string | null) => act(() => { window.dispatchEvent(new StorageEvent('storage', { key })); });
  notify('unrelated');
  expect(screen.getAllByRole('listitem')).toHaveLength(4);
  notify(key);
  expect(screen.getAllByRole('listitem')).toHaveLength(5);
  notify(moveKey);
  expect(screen.getAllByRole('listitem')).toHaveLength(6);
  expect(screen.getByText(pdex.hash!)).toBeTruthy();
  expect(m.services().move?.getSnapshot().record).toBe(current);
  expect(write).not.toHaveBeenCalled();
  m.storage.setItem(key, JSON.stringify(locals));
  write.mockClear();
  notify(null);
  expect(screen.getAllByRole('listitem')).toHaveLength(5);
  expect(write).not.toHaveBeenCalled();
  expect(m.f.sent).toHaveLength(0);
  if (pending) await act(async () => { m.releaseMoves(); await flush(); });
});

test('Export reads both histories before the storage event, keeping unsaved local rows', async () => {
  const m = await open({ moves: [usdt] });
  const write = vi.spyOn(m.storage, 'setItem').mockImplementationOnce(() => { throw new Error('full'); });
  act(() => { expect(m.services().activity.upsert(local('swap', '9'))).toBe(false); });
  m.storage.setItem(activityKey(TESTNET.id), JSON.stringify([...locals, local('swap', '8')]));
  m.storage.setItem(movesKey(TESTNET.id), encodeMoves([pdex, usdt]));
  write.mockClear();
  let blob!: Blob;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blob = b as Blob; return 'blob:backup'; });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {}); vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  fireEvent.click(screen.getByRole('button', { name: t('activity.export') }));
  const backup = JSON.parse(await blob.text());
  expect(backup.activity.map((r: ActivityRecord) => r.id)).toEqual(expect.arrayContaining(['88888888', '99999999']));
  expect(backup.moves.map((r: { id: string }) => r.id)).toEqual(['pdex', 'usdt']);
  expect(write).not.toHaveBeenCalled();
});

test('a failed refresh keeps the list and a mixed backup still picks up valid swaps', async () => {
  const m = await open();
  const read = vi.spyOn(m.storage, 'getItem').mockImplementation(() => { throw new Error('offline'); });
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key: null })); });
  expect(screen.getAllByRole('listitem')).toHaveLength(5);
  read.mockRestore();
  m.storage.setItem(activityKey(TESTNET.id), JSON.stringify([...locals, local('swap', '8'), { future: true }]));
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key: activityKey(TESTNET.id) })); });
  expect(screen.getAllByRole('listitem')).toHaveLength(6);
});

test('a second tab finishing a Move clears its unchecked label', async () => {
  const m = await open({ moves: [usdt] });
  const key = movesKey(TESTNET.id);
  const sync = (row: typeof pdex) => {
    m.storage.setItem(key, encodeMoves([row, usdt]));
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key })); });
  };
  const pinned = { ...pdex, route: { ...pdex.route, contract: TESTNET.bridge!.tokens.PDEX } };
  sync(pinned);
  expect(m.services().move!.getSnapshot().unchecked).toContain(pdex.id);
  sync({ ...pinned, state: 'delivered' });
  expect(m.services().move!.getSnapshot().unchecked).not.toContain(pdex.id);
  expect(screen.getByText(pdex.hash!).closest('li')!.textContent).toContain(t('move.state.delivered'));
});

test('Export and list pick up a replacement hash at the same Move stage', async () => {
  const m = await open({ moves: [usdt] });
  const key = movesKey(TESTNET.id);
  const replace = (digit: string) => m.storage.setItem(key, encodeMoves([{ ...usdt, hash: HASH(digit) }]));
  replace('7');
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key })); });
  expect(screen.queryByText(HASH('7'))).toBeTruthy();
  replace('8');
  act(() => { expect(JSON.parse(m.services().move!.exportHistory())[0].hash).toBe(HASH('8')); });
});
