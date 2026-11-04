import { describe, expect, test } from 'vitest';
import { routeLegs } from '../../src/features/bridge/route.ts';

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
