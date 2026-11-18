// @vitest-environment happy-dom
// Audit UI-3: a saved move not yet read in this visit never claims a live status.
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MoveHistory, MoveProgress } from '../../src/features/bridge/MoveRecords.tsx';
import type { MoveController, MoveRecord, MoveSnapshot } from '../../src/features/bridge/controller.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { ALICE, hash } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';

afterEach(cleanup);
const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
function controller(records: MoveRecord[], unchecked: string[]) {
  const snapshot = { account: ALICE, history: records, record: records[0] ?? null, unchecked } as unknown as MoveSnapshot;
  return { getSnapshot: () => snapshot, subscribe: () => () => {}, poll: vi.fn() } as unknown as MoveController;
}

test('Activity shows "not checked yet" instead of a saved in-progress state until the row is read', () => {
  const rows = [savedMove({ id: 'a', state: 'source', commitment: null }), savedMove({ id: 'b', state: 'delivery', created: 900 }), savedMove({ id: 'c', state: 'delivered', created: 800 })];
  render(<MemoryRouter><MoveHistory svc={svc} c={controller(rows, ['a', 'b'])} records={rows} /></MemoryRouter>);
  expect(screen.queryByText(t('move.state.source'))).toBeNull();
  expect(screen.queryByText(t('move.state.delivery'))).toBeNull();
  expect(screen.getAllByText(t('move.state.unchecked'))).toHaveLength(2);
  expect(screen.getByText(t('move.state.delivered'))).toBeTruthy();
});

test('the latest move on the Move screen says the same until its first read', () => {
  const rows = [savedMove({ id: 'a', state: 'source', commitment: null })];
  render(<MemoryRouter><MoveProgress svc={svc} c={controller(rows, ['a'])} /></MemoryRouter>);
  expect(screen.getByText(t('move.state.unchecked'))).toBeTruthy();
  cleanup();
  render(<MemoryRouter><MoveProgress svc={svc} c={controller(rows, [])} /></MemoryRouter>);
  expect(screen.getByText(t('move.state.source'))).toBeTruthy();
});
