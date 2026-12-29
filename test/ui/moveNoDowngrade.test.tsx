// @vitest-environment happy-dom
// Audit UI-13 / MON-18: "Check again" never makes a finished move unfinished,
// and a read never saves a state earlier than the stored one unless it proves failure.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MoveHistory } from '../../src/features/bridge/MoveRecords.tsx';
import type { MoveController, MoveRecord, MoveSnapshot } from '../../src/features/bridge/controller.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';
import { ALICE, COMMITMENT, hash, moveSetup } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';

afterEach(cleanup);
const KEY = 'polkapool:v2:polkadex-testnet:moves';
function stored(...rows: MoveRecord[]) { const s = memoryStorage(); s.setItem(KEY, encodeMoves(rows)); return s; }
const settle = async () => { for (let i = 0; i < 6; i++) await flush(); };

describe('the controller never saves a downgrade from a read', () => {
  test.each(['delivered', 'failed', 'approved'] as const)('a manual check of a %s move reads nothing and keeps it', async (state) => {
    const f = moveSetup({ storage: stored(savedMove({ id: 'old', created: 10 }), savedMove({ id: 'done', state, created: 5 })) });
    await settle(); vi.mocked(f.chain.source).mockClear(); vi.mocked(f.evm.delivered).mockClear();
    const before = f.c.getSnapshot().history.find((r) => r.id === 'done');
    expect(await f.c.poll('done')).toBe('complete');
    expect(f.c.getSnapshot().history.find((r) => r.id === 'done')).toEqual(before);
    expect(f.chain.source).not.toHaveBeenCalled(); expect(f.evm.delivered).not.toHaveBeenCalled();
    f.c.stop();
  });
  test('a manual check of a move in delivery that the sending node answers "not yet" keeps delivery and its reference', async () => {
    const f = moveSetup({ storage: stored(savedMove({ id: 'done', state: 'delivered', created: 10 }), savedMove({ id: 'm', state: 'delivery', created: 5 })) });
    await settle();
    expect(await f.c.poll('m')).toBe('pending');
    expect(f.c.getSnapshot().history.find((r) => r.id === 'm')).toMatchObject({ state: 'delivery', commitment: COMMITMENT });
    expect(JSON.parse(f.storage.getItem(KEY)!)[1]).toMatchObject({ state: 'delivery', commitment: COMMITMENT });
    f.c.stop();
  });
  test('a manual check that proves failure still settles a move in delivery', async () => {
    const f = moveSetup({ storage: stored(savedMove({ id: 'done', state: 'delivered', created: 10 }), savedMove({ id: 'm', state: 'delivery', created: 5 })) });
    await settle(); vi.mocked(f.chain.source).mockResolvedValue({ state: 'failed' });
    expect(await f.c.poll('m')).toBe('complete');
    expect(f.c.getSnapshot().history.find((r) => r.id === 'm')!.state).toBe('failed');
    f.c.stop();
  });
  // Review S2 L1: unreadable and "never sent" are not proof against a known delivery reference.
  test.each([
    ['unreadable', { state: 'unreadable' as const, block: 12 }],
    ['expired (never sent)', { state: 'expired' as const }],
  ])('a manual check of a move in delivery that an inconsistent node answers %s keeps delivery and its reference', async (_name, answer) => {
    const f = moveSetup({ storage: stored(savedMove({ id: 'done', state: 'delivered', created: 10 }), savedMove({ id: 'm', state: 'delivery', created: 5 })) });
    await settle(); vi.mocked(f.chain.source).mockResolvedValue(answer);
    await f.c.poll('m');
    expect(f.c.getSnapshot().history.find((r) => r.id === 'm')).toMatchObject({ state: 'delivery', commitment: COMMITMENT });
    expect(f.c.getSnapshot().history.find((r) => r.id === 'm')!.ended).toBeUndefined();
    f.c.stop();
  });
  test('a late "not yet" from the reload pass does not undo a delivery read in the meantime', async () => {
    const releases: Array<(v: { state: 'pending' } | { state: 'sent'; commitment: string; block: number }) => void> = [];
    const f = moveSetup({ storage: stored(savedMove({ id: 'done', state: 'delivered', created: 10 }), savedMove({ id: 'm', state: 'source', commitment: null, created: 5 })),
      sourceGate: () => new Promise((done) => { releases.push(done); }), evmDelivered: true });
    await flush(); expect(releases).toHaveLength(1); // the pass reads m
    const manual = f.c.poll('m'); await flush(); expect(releases).toHaveLength(2);
    releases[1]!({ state: 'sent', commitment: COMMITMENT, block: 12 }); expect(await manual).toBe('complete');
    releases[0]!({ state: 'pending' }); await settle();
    expect(f.c.getSnapshot().history.find((r) => r.id === 'm')).toMatchObject({ state: 'delivered', commitment: COMMITMENT, finalSource: { hash: savedMove().hash, block: 12 } });
    f.c.stop();
  });
});

describe('Check again on finished moves', () => {
  function show(records: MoveRecord[]) {
    const snapshot = { account: ALICE, history: records, unchecked: [] } as unknown as MoveSnapshot;
    const c = { getSnapshot: () => snapshot, subscribe: () => () => {}, poll: vi.fn() } as unknown as MoveController;
    const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
    render(<MemoryRouter><MoveHistory svc={svc} c={c} records={records} /></MemoryRouter>);
  }
  test('is not offered on a delivered, approved or failed move, and is on one in progress', () => {
    show([savedMove({ id: 'a', state: 'delivered' }), savedMove({ id: 'b', state: 'failed' }), savedMove({ id: 'c', state: 'approved' }), savedMove({ id: 'd', state: 'delivery' })]);
    expect(screen.getAllByRole('button', { name: t('move.recheck') })).toHaveLength(1);
  });
});
