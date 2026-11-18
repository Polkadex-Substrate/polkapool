import { expect, test } from 'vitest';
import { activityFilterFixture, BRIDGE_STATUS_COUNTS } from '../../e2e/support/activityFilterFixture.ts';
import { parseActivity } from '../../src/core/activity/activity.ts';
import { parseMoves, movesForAccount } from '../../src/features/bridge/history.ts';
import { movesKey, readStoredMoves } from '../../src/features/bridge/shared.ts';
import { memoryStorage } from '../helpers/fakeSession.ts';
import { filterLocalActivity, filterMoves } from '../../src/features/activity/filter.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { ALICE, hash } from '../helpers/moveSetup.ts';

test.each(BRIDGE_STATUS_COUNTS)('browser fixture expects %s count %s after production reload normalization', (status, n) => {
  const fixture = activityFilterFixture(ALICE, false, true);
  const local = parseActivity(JSON.stringify(fixture.records));
  const storage = memoryStorage(); storage.setItem(movesKey(TESTNET.id), JSON.stringify(fixture.moves));
  const bridge = readStoredMoves(storage, TESTNET);
  expect(local.rejected).toBe(0); expect(bridge.rejected).toBe(0);
  const moves = movesForAccount(bridge.records, ALICE, hash);
  const shown = filterLocalActivity(local.records, TESTNET, 'all', '', status).length
    + filterMoves(moves, TESTNET, 'all', '', status).length;
  expect(shown).toBe(Number(n));
});
test('own saved completions are kept after a reload; the same rows imported require verification again; approval identity survives', () => {
  const fixture = activityFilterFixture(ALICE, false, true);
  expect(fixture.moves.map((r) => r.state)).toEqual(['source', 'delivered', 'approved']);
  const storage = memoryStorage(); storage.setItem(movesKey(TESTNET.id), JSON.stringify(fixture.moves));
  expect(readStoredMoves(storage, TESTNET).records.map((r) => r.state)).toEqual(['source', 'delivered', 'approved']);
  const parsed = parseMoves(JSON.stringify(fixture.moves), TESTNET);
  expect(parsed.records.map((r) => r.state)).toEqual(['source', 'source', 'source']);
  expect(parsed.records.map((r) => r.approval)).toEqual([false, false, true]);
});
test('after the type loop leaves Token approvals selected, the browser spec sees the approval alone as completed, then both with every type', () => {
  const fixture = activityFilterFixture(ALICE, false, true);
  const storage = memoryStorage(); storage.setItem(movesKey(TESTNET.id), JSON.stringify(fixture.moves));
  const moves = movesForAccount(readStoredMoves(storage, TESTNET).records, ALICE, hash);
  expect(filterMoves(moves, TESTNET, 'approval', '', 'completed').map((r) => r.id)).toEqual(['approval']);
  expect(filterMoves(moves, TESTNET, 'all', '', 'completed').map((r) => r.id).sort()).toEqual(['approval', 'incoming']);
});
