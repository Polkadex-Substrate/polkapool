// @vitest-environment happy-dom
// Runtime 394 testnet sends use timeout 0, which Hyperbridge reads as no
// timeout (DECISIONS 187). Every saved move keeps the window it was reviewed
// with (DECISIONS 142), so a record saved with 0 must survive a reload, an
// export and import, the Activity filters and the recovery form, and must read
// as "no timeout", never as an unknown or invalid window (audit MON-1 (a)).
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TESTNET } from '../../src/config/networks.ts';
import { encodeMoves, parseMoves, parseMovesKeeping } from '../../src/features/bridge/history.ts';
import { movesKey } from '../../src/features/bridge/shared.ts';
import type { MoveController, MoveSnapshot } from '../../src/features/bridge/controller.ts';
import { MoveProgress } from '../../src/features/bridge/MoveRecords.tsx';
import { filterMoves } from '../../src/features/activity/filter.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { t } from '../../src/copy/en.ts';
import { supportCodeOf } from '../../src/core/activity/activity.ts';
import { memoryStorage } from '../helpers/fakeSession.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { waitingText } from '../helpers/noDeadlineText.ts';
import { hash, moveSetup, TX } from '../helpers/moveSetup.ts';

afterEach(() => cleanup());

/** A browser that saved these moves in an earlier session, then reloaded. */
function reloaded(records = [savedMove({ timeoutSeconds: 0 })]) {
  const storage = memoryStorage();
  storage.setItem(movesKey(TESTNET.id), encodeMoves(records));
  return moveSetup({ storage });
}

test('a saved timeout 0 record survives the backup round trip as "no timeout"', () => {
  const parsed = parseMoves(encodeMoves([savedMove({ timeoutSeconds: 0 })]), TESTNET);
  expect(parsed.rejected).toBe(0);
  expect(parsed.records).toHaveLength(1); expect(parsed.records[0]).toHaveProperty('timeoutSeconds', 0);
  expect(parseMovesKeeping(encodeMoves(parsed.records), TESTNET)).toMatchObject({ rejected: 0, unreadable: [] });
});

test('a reload keeps a timeout 0 record in history and Activity filters list it', () => {
  const f = reloaded(); const history = f.c.getSnapshot().history;
  expect(f.c.getSnapshot().error).toBeNull();
  expect(history.map((r) => [r.id, r.timeoutSeconds])).toEqual([['savedmove', 0]]);
  expect(filterMoves(history, TESTNET, 'all', '')).toHaveLength(1);
  expect(filterMoves(history, TESTNET, 'moveOut', 'savedmove')).toHaveLength(1);
  expect(filterMoves(history, TESTNET, 'all', '', 'all', 'oldest')).toHaveLength(1);
  f.c.stop();
});

test('export and import keep a timeout 0 record', () => {
  const f = reloaded(); const text = f.c.exportHistory(); f.c.stop();
  const fresh = moveSetup();
  expect(fresh.c.importHistory(text)).toMatchObject({ added: 1, rejected: 0 });
  expect(fresh.c.getSnapshot().history[0]).toHaveProperty('timeoutSeconds', 0);
  fresh.c.stop();
});

test('the recovery form attaches a verified reference to a reloaded timeout 0 record that had none', async () => {
  const f = reloaded([savedMove({ timeoutSeconds: 0, hash: null, commitment: null, state: 'unknown' })]);
  expect(f.c.getSnapshot().history).toHaveLength(1);
  f.chain.locate = vi.fn(async () => true); await f.c.recoverHash(TX, 'savedmove');
  expect(f.c.getSnapshot().history[0]).toMatchObject({ hash: TX, state: 'source', timeoutSeconds: 0 });
  f.c.stop();
});

test('a reloaded timeout 0 delivery is shown as having no deadline, not as an unknown window', () => {
  const f = reloaded(); const saved = f.c.getSnapshot().history[0]; f.c.stop();
  expect(saved).toBeDefined();
  const record = { ...saved!, state: 'delivery' as const };
  const snap = { record, history: [record], unchecked: [] } as unknown as MoveSnapshot;
  const c = { subscribe: () => () => {}, getSnapshot: () => snap, recoverHash: vi.fn(), poll: vi.fn() } as unknown as MoveController;
  const svc = { net: TESTNET, hash, factories: { now: () => 30 * 86_400_000 } } as unknown as AppServicesValue;
  render(<MemoryRouter><MoveProgress svc={svc} c={c} /></MemoryRouter>);
  expect(screen.queryByText(t('move.windowUnknownNote'))).toBeNull();
  expect(screen.queryByText(t('move.windowUnknown'))).toBeNull();
  expect(document.body.textContent).not.toMatch(/expired/i);
  expect(screen.getByText(waitingText(supportCodeOf(record.hash ?? undefined, record.id), false))).toBeTruthy();
});
