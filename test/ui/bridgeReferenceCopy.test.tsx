// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MoveHistory, MoveProgress } from '../../src/features/bridge/MoveRecords.tsx';
import type { MoveController, MoveRecord, MoveSnapshot } from '../../src/features/bridge/controller.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { ALICE, ETH, hash } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { movesKey } from '../../src/features/bridge/shared.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function setup(records: MoveRecord[], history = false) {
  const snapshot = { account: ALICE, record: records[0], history: records, unchecked: [] } as unknown as MoveSnapshot;
  const controller = { getSnapshot: () => snapshot, subscribe: () => () => {}, poll: vi.fn(), recoverHash: vi.fn() } as unknown as MoveController;
  const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
  const content = () => <MemoryRouter>{history ? <MoveHistory svc={svc} c={controller} records={snapshot.history} /> : <MoveProgress svc={svc} c={controller} />}</MemoryRouter>;
  const view = render(content());
  return { snapshot, controller, view, rerender: () => view.rerender(content()) };
}
const copy = (kind: string) => screen.getByRole('button', { name: `Copy ${kind} reference` });
const status = (kind: string) => screen.getByRole('status', { name: `${kind} reference copy status` });

test.each(['in', 'out'] as const)('%s moves let users copy sending and delivery references independently without checking or submitting', async (direction) => {
  const record = savedMove(direction === 'in' ? { form: { direction, asset: 'USDT', text: '1', recipient: '' }, sender: ETH, recipient: ALICE } : {});
  const p = setup([record]), write = vi.fn().mockResolvedValue(undefined); vi.stubGlobal('navigator', { clipboard: { writeText: write } });
  await act(async () => { fireEvent.click(copy('Sending')); });
  expect(write).toHaveBeenLastCalledWith(record.hash); expect(status('Sending').textContent).toBe('Copied.'); expect(status('Delivery').textContent).toBe('');
  await act(async () => { fireEvent.click(copy('Delivery')); });
  expect(write.mock.calls.map((call) => call[0])).toEqual([record.hash, record.commitment]);
  expect(status('Delivery').textContent).toBe('Copied.');
  expect(p.controller.poll).not.toHaveBeenCalled(); expect(p.controller.recoverHash).not.toHaveBeenCalled();
  if (direction === 'in') expect(screen.getByRole('link', { name: `View on ${TESTNET.bridge!.explorerName}` }).getAttribute('href')).toContain(record.hash);
});

test('a delivery-reference copy failure selects the commitment, not the sending hash or receiving address', async () => {
  const record = savedMove(); setup([record]);
  vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new Error('denied')) } });
  await act(async () => { fireEvent.click(copy('Delivery')); });
  const field = screen.getByRole('textbox', { name: 'Delivery reference' }) as HTMLTextAreaElement;
  expect(field.value).toBe(record.commitment); expect(document.activeElement).toBe(field);
  expect(field.value.slice(field.selectionStart, field.selectionEnd)).toBe(record.commitment);
  expect(screen.getByText(record.hash!)).toBeTruthy(); expect(status('Sending').textContent).toBe('');
});

test('history copy controls belong to their own saved transfer', async () => {
  const first = savedMove({ id: 'first' }), second = savedMove({ id: 'second', hash: `0x${'55'.repeat(32)}`, commitment: `0x${'66'.repeat(32)}` });
  const p = setup([first, second], true), write = vi.fn().mockResolvedValue(undefined); vi.stubGlobal('navigator', { clipboard: { writeText: write } });
  const rows = screen.getAllByRole('listitem');
  await act(async () => { fireEvent.click(within(rows[1]!).getByRole('button', { name: 'Copy Sending reference' })); });
  expect(write).toHaveBeenCalledExactlyOnceWith(second.hash);
  expect(within(rows[0]!).getByRole('status', { name: 'Sending reference copy status' }).textContent).toBe('');
  expect(p.controller.poll).not.toHaveBeenCalled();
});

test.each(['resolve', 'reject'] as const)('changing the saved transfer ignores a late %s even if its reference is identical', async (result) => {
  let finish!: () => void, fail!: () => void;
  const p = setup([savedMove()]);
  vi.stubGlobal('navigator', { clipboard: { writeText: () => new Promise<void>((resolve, reject) => { finish = resolve; fail = () => reject(new Error('denied')); }) } });
  fireEvent.click(copy('Sending'));
  p.snapshot.record = savedMove({ id: 'different' }); p.rerender(); copy('Sending').focus();
  expect(status('Sending').textContent).toBe('');
  await act(async () => { if (result === 'resolve') finish(); else fail(); });
  expect(status('Sending').textContent).toBe(''); expect(document.activeElement).toBe(copy('Sending'));
  expect(screen.queryByRole('textbox')).toBeNull();
});

test('an unknown move without references keeps hash recovery and has no reference copy action', () => {
  setup([savedMove({ hash: null, commitment: null, state: 'unknown' })]);
  expect(screen.queryByRole('button', { name: 'Copy Sending reference' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Copy Delivery reference' })).toBeNull();
  expect(screen.getByRole('textbox')).toBeTruthy();
});

test.each(['resolve', 'reject'] as const)('disconnecting from Activity invalidates a pending copy before it %ss', async (result) => {
  const storage = memoryStorage(); storage.setItem(movesKey(TESTNET.id), encodeMoves([savedMove()]));
  const m = mountApp({ storage }); await settle(m);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await m.router.navigate('/activity'); await flush(); });
  const action = await screen.findByRole('button', { name: 'Copy Sending reference' });
  let finish!: () => void, fail!: () => void;
  vi.stubGlobal('navigator', { clipboard: { writeText: () => new Promise<void>((resolve, reject) => { finish = resolve; fail = () => reject(new Error('denied')); }) } });
  fireEvent.click(action);
  // With no wallet the move is still listed (audit UI-4), as a new row: the pending copy is discarded.
  act(() => { m.services().wallet!.disconnect(); });
  expect(status('Sending').textContent).toBe('');
  const other = screen.getByRole('heading', { name: 'Activity' }); other.setAttribute('tabindex', '-1'); other.focus();
  await act(async () => { if (result === 'resolve') finish(); else fail(); });
  expect(status('Sending').textContent).toBe(''); expect(document.activeElement).toBe(other);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); m.services().wallet!.select(ALICE, 'polkadot-js'); });
  expect(status('Sending').textContent).toBe(''); expect(screen.getByText(savedMove().hash!)).toBeTruthy();
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});
