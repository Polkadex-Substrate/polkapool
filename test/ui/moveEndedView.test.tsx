// @vitest-environment happy-dom
// How a failed move ended is said in its row (audit MON-9).
import { afterEach, expect, test } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MoveHistory } from '../../src/features/bridge/MoveRecords.tsx';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { hash } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { encodeMoves, parseMoves, parseMovesKeeping } from '../../src/features/bridge/history.ts';

afterEach(cleanup);
const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;

test('a move that never reached the network says nothing was spent; a plain failure keeps its own copy', () => {
  render(<MemoryRouter><MoveHistory svc={svc} c={null} records={[
    savedMove({ id: 'a', state: 'failed', ended: 'notSent', hash: null, commitment: null }),
    savedMove({ id: 'b', state: 'failed', commitment: null }),
  ]} /></MemoryRouter>);
  expect(screen.getByText(t('move.state.notSent'))).toBeTruthy();
  expect(screen.getByText('This transaction did not go through. Check the details before you try again.')).toBeTruthy();
});

// Review S2 L6: "nothing was sent and no fee was charged" is shown only on this app's own
// proof. An imported file is tracking input: a row's claim of how it ended is not kept.
test('an imported row keeps failed but not how it ended; this app\'s own store keeps both', () => {
  const row = savedMove({ id: 'a', state: 'failed', ended: 'notSent', hash: null, commitment: null });
  expect(parseMoves(encodeMoves([row]), TESTNET).records[0]).toMatchObject({ state: 'failed' });
  expect(parseMoves(encodeMoves([row]), TESTNET).records[0]!.ended).toBeUndefined();
  expect(parseMovesKeeping(encodeMoves([row]), TESTNET, true).records[0]).toMatchObject({ state: 'failed', ended: 'notSent' });
});
