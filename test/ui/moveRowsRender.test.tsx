// @vitest-environment happy-dom
// UI-18 4.3: a history row re-renders only when its own inputs change.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MoveHistory } from '../../src/features/bridge/MoveRecords.tsx';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { COPY } from '../../src/copy/en.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { moveSetup, hash } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';

afterEach(cleanup);
// A row reads the clock once per render, so the clock's call count is the rows' render count.
test('a controller notification that changes no row re-renders none, and a keystroke in the Move form re-renders none', () => {
  const f = moveSetup();
  const now = vi.fn(() => 1000);
  const svc = { net: TESTNET, hash, factories: { now } } as unknown as AppServicesValue;
  const records = [savedMove({ id: 'a', state: 'delivered' }), savedMove({ id: 'b', state: 'delivered', created: 900 })];
  const view = render(<MemoryRouter><MoveHistory svc={svc} c={f.c} records={records} /></MemoryRouter>);
  const first = now.mock.calls.length; expect(first).toBeGreaterThanOrEqual(2);
  act(() => { f.c.setForm({ direction: 'out', text: '1' }); });
  act(() => { f.c.setForm({ direction: 'out', text: '12' }); });
  expect(now.mock.calls.length).toBe(first);
  view.rerender(<MemoryRouter><MoveHistory svc={svc} c={f.c} records={[...records]} /></MemoryRouter>);
  expect(now.mock.calls.length).toBe(first);
  view.rerender(<MemoryRouter><MoveHistory svc={svc} c={f.c} records={[records[0]!, { ...records[1]!, state: 'failed' }]} /></MemoryRouter>);
  expect(now.mock.calls.length).toBe(first + 1);
  f.c.stop();
});

test('a history row given no controller and no hint falls back to the saved facts, and a row without a record renders nothing', async () => {
  const { MoveProgress } = await import('../../src/features/bridge/MoveRecords.tsx');
  const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as unknown as AppServicesValue;
  const view = render(<MemoryRouter><MoveProgress svc={svc} c={null} record={savedMove({ id: 'a', state: 'source', commitment: null })} inHistory /></MemoryRouter>);
  expect(view.container.querySelector('.move-state')!.textContent).not.toBe('');
  cleanup();
  const empty = render(<MemoryRouter><MoveProgress svc={svc} c={null} /></MemoryRouter>);
  expect(empty.container.querySelector('.move-progress')).toBeNull();
});

test.each(['source', 'delivery', 'delivered', 'failed', 'cancelled', 'notSent', 'unchecked'] as const)(
  'the Move status exposes %s for colour without losing the live label', async state => {
    const { MoveProgress } = await import('../../src/features/bridge/MoveRecords.tsx');
    const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as unknown as AppServicesValue;
    const record = savedMove(state === 'cancelled' || state === 'notSent'
      ? { state: 'failed', ended: state } : { state: state === 'unchecked' ? 'delivered' : state });
    const view = render(<MemoryRouter><MoveProgress svc={svc} c={null} record={record} unchecked={state === 'unchecked'} inHistory /></MemoryRouter>);
    const line = view.container.querySelector('.move-state[role="status"]')!;
    expect(line.getAttribute('data-state')).toBe(state);
    expect(line.textContent).toContain(COPY[`move.state.${state}`]);
  },
);
