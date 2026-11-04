import { describe, expect, test } from 'vitest';
import { routeLegs, routeMoveOf, swapLegOf } from '../../src/features/bridge/route.ts';
import type { MoveRecord } from '../../src/features/bridge/controller.ts';

const legs = (...a: Parameters<typeof routeLegs>) => routeLegs(...a).map((l) => `${l.key}:${l.state}`).join(' ');

describe('one tracker for a guided route (FR-R1)', () => {
  test('buy: move in, then a separately approved swap', () => {
    expect(legs({ route: 'buy', oneApproval: false, move: null, swap: 'none' })).toBe('moveIn:active swapIn:todo');
    expect(legs({ route: 'buy', oneApproval: false, move: 'unknown', swap: 'none' })).toBe('moveIn:active swapIn:todo');
    expect(legs({ route: 'buy', oneApproval: false, move: 'approved', swap: 'none' })).toBe('moveIn:active swapIn:todo');
    expect(legs({ route: 'buy', oneApproval: false, move: 'delivery', swap: 'none' })).toBe('moveIn:active swapIn:todo');
    expect(legs({ route: 'buy', oneApproval: false, move: 'failed', swap: 'none' })).toBe('moveIn:failed swapIn:todo');
    expect(legs({ route: 'buy', oneApproval: false, move: 'delivered', swap: 'none' })).toBe('moveIn:done swapIn:active');
    expect(legs({ route: 'buy', oneApproval: false, move: 'delivered', swap: 'pending' })).toBe('moveIn:done swapIn:active');
    expect(legs({ route: 'buy', oneApproval: false, move: 'delivered', swap: 'done' })).toBe('moveIn:done swapIn:done');
    expect(legs({ route: 'buy', oneApproval: false, move: 'delivered', swap: 'failed' })).toBe('moveIn:done swapIn:failed');
  });
  test('sell in two approvals: swap, then move the proceeds', () => {
    expect(legs({ route: 'sell', oneApproval: false, move: null, swap: 'none' })).toBe('swapOut:active moveOut:todo');
    expect(legs({ route: 'sell', oneApproval: false, move: null, swap: 'pending' })).toBe('swapOut:active moveOut:todo');
    expect(legs({ route: 'sell', oneApproval: false, move: null, swap: 'failed' })).toBe('swapOut:failed moveOut:todo');
    expect(legs({ route: 'sell', oneApproval: false, move: null, swap: 'done' })).toBe('swapOut:done moveOut:active');
    expect(legs({ route: 'sell', oneApproval: false, move: 'source', swap: 'none' })).toBe('swapOut:done moveOut:active');
    expect(legs({ route: 'sell', oneApproval: false, move: 'delivered', swap: 'none' })).toBe('swapOut:done moveOut:done');
  });
  test('sell as one approval: the batch, then delivery', () => {
    expect(legs({ route: 'sell', oneApproval: true, move: null, swap: 'none' })).toBe('sellOne:active delivery:todo');
    expect(legs({ route: 'sell', oneApproval: true, move: 'source', swap: 'none' })).toBe('sellOne:active delivery:todo');
    expect(legs({ route: 'sell', oneApproval: true, move: 'failed', swap: 'none' })).toBe('sellOne:failed delivery:todo');
    expect(legs({ route: 'sell', oneApproval: true, move: 'delivery', swap: 'none' })).toBe('sellOne:done delivery:active');
    expect(legs({ route: 'sell', oneApproval: true, move: 'delivered', swap: 'none' })).toBe('sellOne:done delivery:done');
  });
});

describe('route inputs from the move and swap state (FR-R1)', () => {
  const s = (o: Partial<Parameters<typeof swapLegOf>[0]>) => swapLegOf({ checkpointId: 'a', txId: 'a', txState: 'inBlock', checkpointFailed: false, recovered: false, ...o });
  test('the swap leg follows the live transaction, else the saved check', () => {
    expect(s({ checkpointId: null })).toBe('none');
    expect(s({})).toBe('pending'); expect(s({ txState: 'finalized' })).toBe('done');
    for (const ended of ['failed', 'rejected', 'invalid', 'dropped']) expect(s({ txState: ended })).toBe('failed');
    expect(s({ txId: null, txState: null })).toBe('pending'); expect(s({ txId: 'b', checkpointFailed: true })).toBe('failed'); expect(s({ txId: null, recovered: true })).toBe('done');
  });
  test('the move leg is the latest record in the route direction, in flight or started since the route opened', () => {
    const r = { form: { direction: 'in' }, created: 10, state: 'delivery' } as unknown as MoveRecord;
    expect(routeMoveOf('buy', null, false, 0)).toBeNull();
    expect(routeMoveOf('sell', r, true, 0)).toBeNull();
    expect(routeMoveOf('buy', r, false, 10)).toBe('delivery');
    expect(routeMoveOf('buy', r, false, 11)).toBeNull();
    expect(routeMoveOf('buy', r, true, 11)).toBe('delivery');
  });
});
