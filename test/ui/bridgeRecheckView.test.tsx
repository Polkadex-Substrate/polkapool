// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MoveProgress } from '../../src/features/bridge/MoveRecords.tsx';
import type { MoveController, MoveRecord, MoveSnapshot } from '../../src/features/bridge/controller.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { ALICE, ETH, hash } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { movesKey } from '../../src/features/bridge/shared.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function setup(record = savedMove()) {
  const snapshot = { record, unchecked: [] } as unknown as MoveSnapshot;
  const poll = vi.fn().mockResolvedValue('pending');
  const controller = () => ({ getSnapshot: () => snapshot, subscribe: () => () => {}, poll, recoverHash: vi.fn() }) as unknown as MoveController;
  let c = controller();
  const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
  const content = () => <MemoryRouter><MoveProgress svc={svc} c={c} /></MemoryRouter>;
  const view = render(content());
  return { snapshot, poll, view, rerender: () => view.rerender(content()), replaceController: () => { c = controller(); view.rerender(content()); } };
}
const button = () => screen.getByRole('button', { name: 'Check again' });
const status = () => screen.getByRole('status', { name: 'Move check status' });
const pendingText = 'No final result yet. Keep this reference and check again later.';

test('checking is visible and prevents duplicate requests until a read finishes', async () => {
  const f = setup(); let finish!: (value: string) => void;
  f.poll.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  expect(status().textContent).toBe(''); fireEvent.click(button());
  const checking = screen.getByRole('button', { name: 'Checking now' }) as HTMLButtonElement;
  expect(checking.disabled).toBe(true); expect(status().textContent).toBe('Checking this move...');
  fireEvent.click(checking); expect(f.poll).toHaveBeenCalledExactlyOnceWith('savedmove');
  await act(async () => { finish('pending'); });
  expect((button() as HTMLButtonElement).disabled).toBe(false); expect(status().textContent).toBe(pendingText);
});

test.each([
  ['pending', pendingText], ['complete', 'Check finished. See the result above.'],
  ['error', 'Could not finish this check. The previous status is still shown. Try again.'],
  ['busy', 'Another network check was in progress. Try again in a moment.'],
  ['unavailable', 'This move could not be checked. Keep its reference and try again.'],
])('%s has its own feedback and can be checked again', async (outcome, text) => {
  const f = setup(); f.poll.mockResolvedValueOnce(outcome);
  await act(async () => { fireEvent.click(button()); }); expect(status().textContent).toBe(text);
  await act(async () => { fireEvent.click(button()); }); expect(status().textContent).toBe(pendingText);
  expect(f.poll).toHaveBeenCalledTimes(2);
});

test('an unexpected rejected check offers retry and preserves the transfer status', async () => {
  const f = setup(); f.poll.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { fireEvent.click(button()); });
  expect(status().textContent).toBe('Could not finish this check. The previous status is still shown. Try again.');
  expect(screen.getByText('Sent. We still need the receiving network to confirm that the funds arrived.')).toBeTruthy();
  await act(async () => { fireEvent.click(button()); }); expect(status().textContent).toBe(pendingText);
});

test('a missing reference explains why Check again is disabled while keeping recovery available', () => {
  const f = setup(savedMove({ hash: null, commitment: null, state: 'unknown' }));
  expect((button() as HTMLButtonElement).disabled).toBe(true);
  expect(status().textContent).toBe('We need a reference to check this step.');
  expect(screen.getByRole('textbox', { name: 'Use the reference from the wallet you used for this step' })).toBeTruthy();
  fireEvent.click(button()); expect(f.poll).not.toHaveBeenCalled();
  f.snapshot.record = savedMove(); f.rerender(); expect((button() as HTMLButtonElement).disabled).toBe(false); expect(status().textContent).toBe('');
});

test.each([true, false])('the planned recipient is distinct from a transfer recipient (permission %s)', approval => {
  const record = savedMove({
    form: { direction: 'in', asset: 'USDT', text: '1', recipient: '' }, sender: ETH, recipient: ALICE,
    evmTx: { from: ETH, to: approval ? `0x${'55'.repeat(20)}` : TESTNET.bridge!.tokens.USDT, data: '0x4800', value: '0x0' },
    hash: null, commitment: null, timeoutSeconds: approval ? null : 0, approval, state: 'unknown',
  });
  const f = setup(record);
  const label = screen.getByText(approval ? 'Wallet that would get the funds' : 'Wallet that gets the funds');
  expect(label.nextElementSibling?.textContent).toContain(ALICE);
  expect(screen.queryByText(approval ? 'Wallet that gets the funds' : 'Wallet that would get the funds')).toBeNull();
  expect(screen.getByRole('textbox', { name: 'Use the reference from the wallet you used for this step' })).toBeTruthy();
  expect(status().textContent).toBe('We need a reference to check this step.');
  expect((button() as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(button()); expect(f.poll).not.toHaveBeenCalled();
});

test.each(['id', 'network', 'hash'] as const)('changing %s clears feedback and ignores the old in-flight result', async (field) => {
  const f = setup(); let finish!: (value: string) => void;
  f.poll.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  fireEvent.click(button()); f.snapshot.record = { ...savedMove(), [field]: 'changed' } as MoveRecord; f.rerender();
  expect(status().textContent).toBe(''); await act(async () => { finish('complete'); }); expect(status().textContent).toBe('');
});

test.each(['resolve', 'reject'] as const)('replacing the connection controller discards a late %s and allows a fresh check', async (outcome) => {
  const f = setup(); let finish!: (v: string) => void, fail!: (e: Error) => void;
  f.poll.mockImplementationOnce(() => new Promise((resolve, reject) => { finish = resolve; fail = reject; }));
  fireEvent.click(button()); f.replaceController();
  expect(status().textContent).toBe(''); expect((button() as HTMLButtonElement).disabled).toBe(false);
  await act(async () => { if (outcome === 'resolve') finish('complete'); else fail(new Error('offline')); });
  expect(status().textContent).toBe(''); await act(async () => { fireEvent.click(button()); }); expect(status().textContent).toBe(pendingText);
});

test.each(['resolve', 'reject'] as const)('disconnecting Activity discards a late %s and reconnecting starts with no check feedback', async (outcome) => {
  const storage = memoryStorage(); storage.setItem(movesKey(TESTNET.id), encodeMoves([savedMove()]));
  const m = mountApp({ storage }); await settle(m);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await m.router.navigate('/activity'); await flush(); });
  await screen.findByRole('button', { name: 'Check again' }); await act(flush);
  let finish!: (v: { state: 'pending' }) => void, fail!: (e: Error) => void;
  vi.mocked(m.chain.source).mockImplementationOnce(() => new Promise((resolve, reject) => { finish = resolve; fail = reject; }));
  fireEvent.click(button()); expect(status().textContent).toBe('Checking this move...');
  // With no wallet the move is still listed (audit UI-4), as a new row: the pending check's feedback is gone.
  act(() => { m.services().wallet!.disconnect(); }); expect(status().textContent).toBe('');
  await act(async () => { if (outcome === 'resolve') finish({ state: 'pending' }); else fail(new Error('offline')); await flush(); });
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); m.services().wallet!.select(ALICE, 'polkadot-js'); });
  expect(status().textContent).toBe(''); expect(screen.getByText(savedMove().hash!)).toBeTruthy();
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

test('Activity reports a background check as busy; filtering away a pending manual check discards only its feedback', async () => {
  const storage = memoryStorage(); storage.setItem(movesKey(TESTNET.id), encodeMoves([savedMove({ state: 'source', commitment: null })]));
  const m = mountApp({ storage }); await settle(m);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await m.router.navigate('/activity'); await flush(); });
  await screen.findByRole('button', { name: 'Check again' }); await act(flush);
  let finish!: (v: { state: 'pending' }) => void;
  vi.mocked(m.chain.source).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const background = m.services().move!.poll();
  await act(async () => { fireEvent.click(button()); });
  expect(status().textContent).toBe('Another network check was in progress. Try again in a moment.');
  await act(async () => { finish({ state: 'pending' }); await background; });
  expect(status().textContent).toBe('Another network check was in progress. Try again in a moment.');
  vi.mocked(m.chain.source).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  fireEvent.click(button()); expect(status().textContent).toBe('Checking this move...');
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search activity' }), { target: { value: 'no-match' } });
  expect(screen.queryByRole('status', { name: 'Move check status' })).toBeNull();
  await act(async () => { finish({ state: 'pending' }); await flush(); });
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' })); expect(status().textContent).toBe('');
  await act(async () => { fireEvent.click(button()); }); expect(status().textContent).toBe(pendingText);
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});
