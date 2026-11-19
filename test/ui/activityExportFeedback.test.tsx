// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import * as services from '../../src/ui/AppServices.tsx';
import { ActivityPage } from '../../src/features/activity/ActivityPage.tsx';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { activityKey, type ActivityRecord } from '../../src/core/activity/activity.ts';
import { unreadableKey } from '../../src/core/storage/unreadable.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { ALICE, BOB, moveSetup } from '../helpers/moveSetup.ts';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { savedMove } from '../helpers/savedMove.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { movesKey } from '../../src/features/bridge/shared.ts';

const actors: ReturnType<typeof moveSetup>[] = [];
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
afterEach(() => { cleanup(); actors.splice(0).forEach((f) => f.c.stop()); vi.runOnlyPendingTimers(); vi.useRealTimers(); vi.restoreAllMocks(); });
const requested = "Backup download requested. Check your browser's downloads before leaving.";
const scope = 'Export includes swap, pool and move history for all accounts on this network, including records hidden by filters.';
const recovery = 'Swap recovery details needed to continue a swap across networks are not included.';
const button = () => screen.getByRole('button', { name: t('activity.export') });
const status = () => screen.getByRole('status', { name: 'Activity export status' });
const record: ActivityRecord = { v: 1, id: 'aaaa1111', network: TESTNET.id, account: ALICE, kind: 'poolAdd', state: 'finalized', createdMs: 1, updatedMs: 1,
  legs: [{ chain: 'polkadex', kind: 'poolAdd', state: 'finalized' }], amounts: {}, appCommit: 'test', supportCode: '0xabcd1234' };

function setup(options: { partial?: boolean; unreadable?: boolean } = {}) {
  const f = moveSetup(); actors.push(f);
  const read = vi.spyOn(f.storage, 'getItem');
  if (options.partial) { const get = read.getMockImplementation()!; read.mockImplementation((key) => { if (key === activityKey(TESTNET.id)) throw new Error('denied'); return get(key); }); }
  const activity = new ActivityStore(f.storage, TESTNET.id); read.mockRestore(); activity.upsert(record);
  if (options.unreadable) f.storage.setItem(unreadableKey(TESTNET.id), JSON.stringify([{ key: 'future', raw: '{"unknown":true}', reason: 'invalid', firstSeen: 1 }]));
  const initial = { net: f.net, hash: f.deps.hash, factories: { storage: f.storage, now: () => 1000 }, activity, session: null,
    move: f.c, loadMove: vi.fn(), moveLoadFailed: false, wallet: null } as unknown as services.AppServicesValue;
  let current: services.AppServicesValue | null = initial;
  vi.spyOn(services, 'useAppServices').mockImplementation(() => current);
  let blob!: Blob, anchor!: HTMLAnchorElement, connected = false;
  const create = vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blob = b as Blob; return 'blob:activity'; });
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { anchor = this; connected = this.isConnected; });
  const view = render(<MemoryRouter><ActivityPage /></MemoryRouter>);
  return { ...f, activity, svc: initial, view, create, revoke, click, blob: () => blob, anchor: () => anchor, connected: () => connected,
    replace(next: services.AppServicesValue | null) { current = next; view.rerender(<MemoryRouter><ActivityPage /></MemoryRouter>); } };
}

test('a successful export announces the download request without claiming the file was saved', () => {
  setup(); fireEvent.click(button()); expect(status().textContent).toBe(requested);
});

test('retrying a failed download clears its old failure when the next request succeeds', () => {
  const f = setup(); f.click.mockImplementationOnce(() => { throw new Error('blocked'); });
  fireEvent.click(button()); expect(screen.getByText(t('activity.exportFailed'))).toBeTruthy();
  fireEvent.click(button()); expect(screen.queryByText(t('activity.exportFailed'))).toBeNull(); expect(status().textContent).toBe(requested);
});

test('a partial export reports preserved unreadable records as well as unavailable history', () => {
  setup({ partial: true, unreadable: true }); fireEvent.click(button());
  expect(screen.getByText(t('activity.exportPartial'))).toBeTruthy();
  expect(screen.getByText(t('activity.exportUnreadable', { n: '1' }))).toBeTruthy(); expect(status().textContent).toContain(requested);
});

test.each(['network', 'activity', 'storage', 'controller', 'unavailable'] as const)('replacing the %s clears feedback from the old export context', (kind) => {
  const f = setup(); f.create.mockImplementationOnce(() => { throw new Error('denied'); }); fireEvent.click(button());
  expect(screen.getByText(t('activity.exportFailed'))).toBeTruthy();
  if (kind === 'unavailable') { f.replace(null); f.replace(f.svc); }
  else {
    const storage = memoryStorage(), next = moveSetup({ storage: f.storage }); actors.push(next);
    f.replace({ ...f.svc, ...(kind === 'network' ? { net: { ...f.net, id: 'polkadex' } }
      : kind === 'activity' ? { activity: new ActivityStore(storage, TESTNET.id) }
      : kind === 'storage' ? { factories: { ...f.svc.factories, storage } } : { move: next.c }) });
  }
  expect(screen.queryByText(t('activity.exportFailed'))).toBeNull(); expect(status().textContent).toBe('');
});

test('the Export button describes the all-account backup and its swap recovery limitation before downloading', () => {
  setup(); const info = screen.getByText(scope), limitation = screen.getByText(recovery);
  const ids = button().getAttribute('aria-describedby')!.split(' ');
  expect(ids).toContain(info.id); expect(ids).toContain(limitation.id); expect(info.id).not.toBe(''); expect(limitation.id).not.toBe('');
});

test('the download link is attached when clicked and is removed afterward', () => {
  const f = setup(); fireEvent.click(button()); expect(f.connected()).toBe(true);
  expect(f.anchor().isConnected).toBe(false); expect(f.anchor().download).toBe('polkapool-activity-polkadex-testnet.json');
});

test('a download URL stays usable during the request and is released afterward even when the page unmounts', () => {
  const f = setup(); fireEvent.click(button()); expect(f.revoke).not.toHaveBeenCalled();
  f.view.unmount(); vi.advanceTimersByTime(1000); expect(f.revoke).toHaveBeenCalledExactlyOnceWith('blob:activity');
});

test.each(['click', 'createLink'] as const)('a failed %s still releases its allocated download URL', (failure) => {
  const f = setup();
  if (failure === 'click') f.click.mockImplementationOnce(() => { throw new Error('blocked'); });
  else {
    const create = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((name, options) => { if (name === 'a') throw new Error('denied'); return create(name, options); });
  }
  fireEvent.click(button()); expect(screen.getByText(t('activity.exportFailed'))).toBeTruthy();
  vi.advanceTimersByTime(1000); expect(f.revoke).toHaveBeenCalledExactlyOnceWith('blob:activity');
  expect(document.querySelector('a[download]')).toBeNull();
});

test('a URL cleanup failure cannot turn a requested download into a reported export failure', () => {
  const f = setup(); f.revoke.mockImplementation(() => { throw new Error('unavailable'); });
  fireEvent.click(button()); expect(() => vi.advanceTimersByTime(1000)).not.toThrow();
  expect(screen.queryByText(t('activity.exportFailed'))).toBeNull(); expect(status().textContent).toBe(requested);
});

// Passing characterizations of the full backup and independent feedback contracts.
test('the requested JSON keeps the network, readable history and raw unreadable rows unchanged', async () => {
  const f = setup({ unreadable: true }), before = f.activity.exportText();
  fireEvent.click(button());
  expect(f.blob().type).toBe('application/json');
  expect(JSON.parse(await f.blob().text())).toEqual({ v: 2, network: TESTNET.id, activity: JSON.parse(before), moves: [],
    otherUnreadable: [{ key: 'future', raw: '{"unknown":true}', reason: 'invalid', firstSeen: 1 }] });
  expect(status().textContent).toBe(requested + t('activity.exportUnreadable', { n: '1' }));
  expect(f.activity.exportText()).toBe(before); expect(f.chain.send).not.toHaveBeenCalled(); expect(f.evm.send).not.toHaveBeenCalled();
});

test('a failed attempt replaces the previous request and backup notices', () => {
  const f = setup({ partial: true, unreadable: true }); fireEvent.click(button());
  f.click.mockImplementationOnce(() => { throw new Error('blocked'); }); fireEvent.click(button());
  expect(status().textContent).toBe(t('activity.exportFailed')); expect(screen.queryByText(requested)).toBeNull();
  expect(screen.queryByText(t('activity.exportPartial'))).toBeNull(); expect(screen.queryByText(t('activity.exportUnreadable', { n: '1' }))).toBeNull();
});

test('failed storage reads replace earlier feedback, block the download and permit retry when reads recover', () => {
  const f = setup(); fireEvent.click(button());
  const get = f.storage.getItem.bind(f.storage), read = vi.spyOn(f.storage, 'getItem').mockImplementation((key) => {
    if (key === unreadableKey(TESTNET.id)) throw new Error('denied'); return get(key);
  });
  fireEvent.click(button()); expect(status().textContent).toBe(t('activity.movesUnreadable')); expect(f.click).toHaveBeenCalledTimes(1); expect(f.create).toHaveBeenCalledTimes(1);
  read.mockRestore(); fireEvent.click(button()); expect(status().textContent).toBe(requested); expect(f.click).toHaveBeenCalledTimes(2);
});

test('a serialization failure never allocates a URL and can be retried', () => {
  const f = setup(); vi.spyOn(f.activity, 'exportText').mockReturnValueOnce('{');
  fireEvent.click(button()); expect(status().textContent).toBe(t('activity.exportFailed')); expect(f.create).not.toHaveBeenCalled();
  fireEvent.click(button()); expect(status().textContent).toBe(requested);
});

test('a URL allocation failure is reported without scheduling cleanup of a nonexistent URL', () => {
  const f = setup(); f.create.mockImplementationOnce(() => { throw new Error('denied'); });
  fireEvent.click(button()); vi.runOnlyPendingTimers(); expect(f.revoke).not.toHaveBeenCalled(); expect(f.click).not.toHaveBeenCalled();
  expect(status().textContent).toBe(t('activity.exportFailed'));
});

test('ordinary service refreshes preserve feedback and each new download includes current records', async () => {
  const f = setup(); fireEvent.click(button());
  f.replace({ ...f.svc, session: f.f.session, conn: 'offline', factories: { ...f.svc.factories } }); expect(status().textContent).toBe(requested);
  act(() => { f.activity.upsert({ ...record, id: 'bbbb2222' }); }); fireEvent.click(button());
  expect(JSON.parse(await f.blob().text()).activity).toHaveLength(2); expect(status().textContent).toBe(requested);
});

test('requesting a backup does not clear unsaved-history warnings or mark history saved', () => {
  const f = setup(); vi.spyOn(f.storage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  act(() => { f.activity.upsert({ ...record, id: 'bbbb2222' }); }); fireEvent.click(button());
  expect(status().textContent).toBe(requested); expect(f.activity.writable()).toBe(false);
  expect(screen.getByText(t('activity.save.local.warning'))).toBeTruthy();
});

test('download cleanup does not move keyboard focus away from Export', () => {
  setup(); const control = button(); control.focus(); fireEvent.click(control); vi.advanceTimersByTime(1000);
  expect(document.activeElement).toBe(control);
});

test('export feedback and import feedback remain independent in both directions', async () => {
  setup();
  await act(async () => { fireEvent.change(screen.getByLabelText(t('activity.import')), { target: { files: [new File(['[]'], 'history.json')] } }); });
  const imported = screen.getByRole('status', { name: t('activity.importStatus') }); expect(imported.textContent).toBe('Added 0. Skipped 0.');
  fireEvent.click(button()); expect(imported.textContent).toBe('Added 0. Skipped 0.'); expect(status().textContent).toBe(requested);
  await act(async () => { fireEvent.change(screen.getByLabelText(t('activity.import')), { target: { files: [new File(['invalid'], 'history.json')] } }); });
  expect(imported.textContent).toBe(t('activity.import.unreadable')); expect(status().textContent).toBe(requested);
});

test('filters and wallet changes leave the full network backup and its feedback intact', async () => {
  vi.useRealTimers(); const storage = memoryStorage();
  storage.setItem(activityKey(TESTNET.id), JSON.stringify([record, { ...record, id: 'bbbb2222', account: BOB }]));
  storage.setItem(movesKey(TESTNET.id), encodeMoves([savedMove({ hash: null, commitment: null, state: 'unknown' })]));
  const m = mountApp({ storage }); await settle(m); await waitFor(() => expect(m.services().move).not.toBeNull());
  const wallet = m.services().wallet!, win = m.services().factories.win as any;
  win.injectedWeb3['polkadot-js'].enable = async () => ({ signer: {}, accounts: { get: async () => [{ address: ALICE }, { address: BOB }] } });
  await act(async () => { await wallet.connect('polkadot-js'); wallet.select(ALICE, 'polkadot-js'); await m.router.navigate('/activity'); await flush(); });
  await screen.findByRole('region', { name: t('move.historyTitle') });
  let blob!: Blob;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blob = b as Blob; return 'blob:activity'; });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {}); vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  fireEvent.change(screen.getByRole('searchbox', { name: t('activity.search') }), { target: { value: 'no-match' } }); fireEvent.click(button());
  const backup = JSON.parse(await blob.text()); expect(backup.activity).toHaveLength(2); expect(backup.moves).toHaveLength(1);
  act(() => { wallet.select(BOB, 'polkadot-js'); }); expect(status().textContent).toBe(requested);
  act(() => { wallet.disconnect(); }); expect(status().textContent).toBe(requested); fireEvent.click(button());
  expect(JSON.parse(await blob.text())).toEqual(backup); expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});
