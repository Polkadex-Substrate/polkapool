// UI-26: the order the person asked for holds after an import (the import appends, the filter sorts).
import { expect, test } from 'vitest';
import { encodeMoves, movesNewestFirst } from '../../src/features/bridge/history.ts';
import { filterMoves } from '../../src/features/activity/filter.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { memoryStorage } from '../helpers/fakeSession.ts';
import { moveSetup } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';

const KEY = 'polkapool:v2:polkadex-testnet:moves';
const ids = (list: { id: string }[]) => list.map((r) => r.id);
test('after an import, oldest first is oldest first and newest first is newest first', () => {
  const storage = memoryStorage(); storage.setItem(KEY, encodeMoves([savedMove({ id: 'm2', created: 2000, state: 'delivered' })]));
  const f = moveSetup({ storage });
  f.c.importHistory(encodeMoves([savedMove({ id: 'm3', created: 3000, state: 'delivered' }), savedMove({ id: 'm1', created: 1000, state: 'delivered' })]));
  const history = f.c.getSnapshot().history;
  expect(ids(filterMoves(history, TESTNET, 'all', '', 'all', 'oldest'))).toEqual(['m1', 'm2', 'm3']);
  expect(ids(filterMoves(movesNewestFirst(history), TESTNET, 'all', '', 'all', 'newest'))).toEqual(['m3', 'm2', 'm1']);
  f.c.stop();
});
