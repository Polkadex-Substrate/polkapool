import { describe, expect, test } from 'vitest';
import { connectionErrorView } from '../../src/core/status/connectionError.ts';

describe('connection failure to plain copy', () => {
  test('attempt lists decide: all wrong network, any timeout, otherwise unreachable', () => {
    expect(connectionErrorView({ attempts: [{ result: 'wrong-network' }] }).key).toBe('status.error.wrongNetwork');
    expect(connectionErrorView({ attempts: [{ result: 'wrong-network' }, { result: 'timeout' }] }).key).toBe('status.error.timeout');
    expect(connectionErrorView({ attempts: [{ result: 'error' }] }).key).toBe('status.error.unreachable');
    expect(connectionErrorView({ attempts: [] }).key).toBe('status.error.unreachable');
    expect(connectionErrorView({ attempts: [null, 3, { result: 7 }, { result: 'timeout' }] }).key).toBe('status.error.timeout');
    expect(connectionErrorView({ attempts: 'x' }).key).toBe('status.error.unreachable');
  });
  test('without attempts the text decides; the text is kept as the detail', () => {
    expect(connectionErrorView(new Error('runtime metadata did not finish loading'))).toEqual({ key: 'status.error.timeout', detail: 'runtime metadata did not finish loading' });
    expect(connectionErrorView('no websocket open within 8000 ms')).toEqual({ key: 'status.error.timeout', detail: 'no websocket open within 8000 ms' });
    expect(connectionErrorView(new Error('websocket error'))).toEqual({ key: 'status.error.unreachable', detail: 'websocket error' });
    expect(connectionErrorView(null)).toEqual({ key: 'status.error.unreachable', detail: '' });
    expect(connectionErrorView(42)).toEqual({ key: 'status.error.unreachable', detail: '' });
  });
});
