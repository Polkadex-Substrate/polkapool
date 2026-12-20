// @vitest-environment happy-dom
// Review S1 L2: a restored or imported move whose token contract is not the
// one pinned in config is kept and shown, with a warning, and never tracked.
// Review S1 L3: the expired notice never links to a Help question the
// network's Help page does not have.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MoveHistory, MoveProgress } from '../../src/features/bridge/MoveRecords.tsx';
import type { MoveController, MoveRecord, MoveSnapshot } from '../../src/features/bridge/controller.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { encodeMoves, parseMoves, pinMismatch } from '../../src/features/bridge/history.ts';
import { movesKey, readStoredMoves } from '../../src/features/bridge/shared.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';
import { ALICE, ETH, hash, moveSetup } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';

afterEach(cleanup);
const TOKENS = TESTNET.bridge!.tokens, OTHER = `0x${'99'.repeat(20)}`;
const pinned = (p: Partial<MoveRecord> = {}) => savedMove({ route: { ...savedMove().route, contract: TOKENS.USDT }, ...p });
const foreign = (p: Partial<MoveRecord> = {}) => savedMove({ route: { ...savedMove().route, contract: OTHER }, ...p });
const incoming = (contract: string, to: string, approval = false) => savedMove({ form: { direction: 'in', asset: 'USDT', text: '1', recipient: '' }, sender: ETH, recipient: ALICE,
  route: { ...savedMove().route, contract }, evmTx: { from: ETH, to, data: '0x4800', value: '0x0' }, approval, state: approval ? 'approved' : 'source', commitment: null });

describe('the pinned token contract (review S1 L2)', () => {
  test('a row naming another contract is kept, not refused, and flagged; the pinned one in any case is not', () => {
    const s = memoryStorage(); s.setItem(movesKey(TESTNET.id), encodeMoves([foreign({ id: 'f' }), pinned({ id: 'p', route: { ...pinned().route, contract: TOKENS.USDT.toUpperCase().replace('0X', '0x') } })]));
    const read = readStoredMoves(s, TESTNET);
    expect(read.rejected).toBe(0);
    expect(read.records.map((r) => [r.id, pinMismatch(r, TESTNET)])).toEqual([['f', true], ['p', false]]);
    expect(parseMoves(encodeMoves([foreign()]), TESTNET).records.map((r) => pinMismatch(r, TESTNET))).toEqual([true]);
  });
  test('a move in must call the pinned contract; an approval names the token it approves', () => {
    expect(pinMismatch(incoming(TOKENS.USDT, TOKENS.USDT), TESTNET)).toBe(false);
    expect(pinMismatch(incoming(TOKENS.USDT, OTHER), TESTNET)).toBe(true);
    expect(pinMismatch(incoming(TOKENS.USDT, OTHER, true), TESTNET)).toBe(false);
    expect(pinMismatch(incoming(OTHER, OTHER, true), TESTNET)).toBe(true);
    expect(pinMismatch(foreign(), { ...TESTNET, bridge: null })).toBe(false);
  });
  test('the controller never tracks such a row: not the active move, not read, not checkable, never locks the Move screen', async () => {
    const storage = memoryStorage(); storage.setItem(movesKey(TESTNET.id), encodeMoves([foreign({ id: 'f', state: 'source', commitment: null, created: 9000 })]));
    const f = moveSetup({ storage });
    expect(f.c.getSnapshot().record).toBeNull(); expect(f.c.pending()).toBe(false);
    expect(f.c.getSnapshot().unchecked).toEqual([]);
    await flush(); await flush();
    expect(f.chain.source).not.toHaveBeenCalled();
    expect(await f.c.poll('f')).toBe('unavailable'); expect(f.chain.source).not.toHaveBeenCalled();
    expect(f.c.getSnapshot().history.map((r) => r.id)).toEqual(['f']);
    f.c.stop();
  });
  test('nor is a reference recovered into it', () => {
    const storage = memoryStorage(); storage.setItem(movesKey(TESTNET.id), encodeMoves([foreign({ id: 'u', state: 'unknown', hash: null, commitment: null })]));
    const f = moveSetup({ storage });
    f.c.recoverHash(`0x${'ab'.repeat(32)}`, 'u');
    expect(f.c.getSnapshot().history[0]).toMatchObject({ hash: null, state: 'unknown' });
    f.c.stop();
  });
  test.each([true, false])('a missing reference does not imply a transfer or an outcome (permission %s)', approval => {
    const row = { ...incoming(TOKENS.USDT, approval ? OTHER : TOKENS.USDT, approval), state: 'unknown' as const, hash: null };
    const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
    render(<MemoryRouter><MoveHistory svc={svc} c={null} records={[row]} /></MemoryRouter>);
    const status = screen.getByText(t('move.state.unknown'));
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent).toContain('Check your wallet.');
    expect(status.textContent).toContain('This app has no reference for this step yet.');
    expect(status.textContent).toContain('Do not send again while the result is unknown.');
    if (approval) expect(status.textContent).not.toMatch(/transfer/i);
  });
  test('a permission for an unpinned route describes the tracking limit without calling it a move', () => {
    const row = { ...incoming(OTHER, TOKENS.USDT, true), state: 'unknown' as const, hash: null };
    const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
    render(<MemoryRouter><MoveHistory svc={svc} c={null} records={[row]} /></MemoryRouter>);
    const warning = screen.getByText(t('move.pinMismatch'));
    expect(warning.textContent).toContain('This saved step lists a token contract this app does not use.');
    expect(warning.textContent).toContain('We show the details as saved.');
    expect(warning.textContent).toContain('We do not check or track this step.');
  });
  test('Activity shows it as saved with a warning and no Check again or recovery', () => {
    const rows = [foreign({ id: 'f', state: 'source', commitment: null }), foreign({ id: 'u', state: 'unknown', hash: null, commitment: null, created: 10 })];
    const snapshot = { account: ALICE, history: rows, unchecked: [] } as unknown as MoveSnapshot;
    const c = { getSnapshot: () => snapshot, subscribe: () => () => {}, poll: vi.fn() } as unknown as MoveController;
    render(<MemoryRouter><MoveHistory svc={{ net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue} c={c} records={rows} /></MemoryRouter>);
    expect(screen.getAllByText(t('move.pinMismatch'))).toHaveLength(2);
    expect(screen.getByText(t('move.state.source'))).toBeTruthy();
    expect(screen.queryByRole('button', { name: t('move.recheck') })).toBeNull();
    expect(screen.queryByLabelText(t('move.recoverHash'))).toBeNull();
  });
});

describe('the expired notice links to a question Help has (review S1 L3)', () => {
  const expired = pinned({ state: 'delivery', created: 0, timeoutSeconds: 3600 });
  function show(timeoutSeconds: number) {
    const net = { ...TESTNET, bridge: { ...TESTNET.bridge!, timeoutSeconds } };
    const snapshot = { account: ALICE, record: expired, history: [expired], unchecked: [] } as unknown as MoveSnapshot;
    const c = { getSnapshot: () => snapshot, subscribe: () => () => {}, poll: vi.fn() } as unknown as MoveController;
    render(<MemoryRouter><MoveProgress svc={{ net, hash, factories: { now: () => 10 * 3600_000 } } as AppServicesValue} c={c} /></MemoryRouter>);
  }
  test('on a network without a delivery deadline the link is the question Help shows there', () => {
    show(0);
    expect(screen.getByText(t('move.expired', { window: t('move.windowHour') }))).toBeTruthy();
    expect(screen.getByRole('link', { name: t('help.q.noDeadline') })).toBeTruthy();
    expect(screen.queryByRole('link', { name: t('help.q.expired') })).toBeNull();
  });
  test('on a network with a window it stays "Transfer expired"', () => {
    show(3600);
    expect(screen.getByRole('link', { name: t('help.q.expired') })).toBeTruthy();
  });
});
