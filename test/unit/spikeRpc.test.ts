import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { rpcClient } from '../../scripts/spikes/rpc.mjs';

class FakeSocket extends EventTarget {
  static latest: FakeSocket;
  send = vi.fn();
  close = vi.fn();
  constructor(_url: string) { super(); FakeSocket.latest = this; }
  emit(name: string) { this.dispatchEvent(new Event(name)); }
  message(value: unknown) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(value) })); }
}
function observe(promise: Promise<unknown>) {
  const result: { value?: unknown; error?: unknown; settled: boolean } = { settled: false };
  void promise.then((value) => { result.value = value; result.settled = true; }, (error) => { result.error = error; result.settled = true; });
  return result;
}
const clients: ReturnType<typeof rpcClient>[] = [];
function setup(timeoutMs = 20) {
  const client = rpcClient('wss://example.invalid', { timeoutMs }); clients.push(client);
  return { ...client, socket: FakeSocket.latest };
}
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('WebSocket', FakeSocket); });
afterEach(() => { for (const client of clients.splice(0)) client.close(); vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

test('silent startup rejects all waiting reads by the configured deadline and never sends after a late open', async () => {
  const c = setup(), first = observe(c.call('first')), second = observe(c.call('second'));
  await vi.advanceTimersByTimeAsync(19); expect(first.settled).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(first.error).toBeInstanceOf(Error); expect(second.error).toBeInstanceOf(Error);
  expect(String(first.error)).toMatch(/timed out.*20/); expect(c.socket.close).toHaveBeenCalledOnce();
  c.socket.emit('open'); const later = observe(c.call('later')); await vi.advanceTimersByTimeAsync(0);
  expect(later.error).toBeInstanceOf(Error); expect(c.socket.send).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
});

test('the default startup deadline is twenty seconds', async () => {
  const client = rpcClient('wss://example.invalid'); clients.push(client); const result = observe(client.call('read'));
  await vi.advanceTimersByTimeAsync(19999); expect(result.settled).toBe(false);
  await vi.advanceTimersByTimeAsync(1); expect(result.error).toBeInstanceOf(Error);
});

test.each(['client', 'close', 'error'] as const)('%s before opening settles queued reads and prevents any later send', async (event) => {
  const c = setup(), result = observe(c.call('read'));
  if (event === 'client') c.close(); else c.socket.emit(event);
  await vi.advanceTimersByTimeAsync(0);
  expect(result.error).toBeInstanceOf(Error); expect(vi.getTimerCount()).toBe(0);
  c.socket.emit('open'); const later = observe(c.call('late')); await vi.advanceTimersByTimeAsync(0);
  expect(later.error).toBeInstanceOf(Error); expect(c.socket.send).not.toHaveBeenCalled();
  c.close(); c.close(); expect(c.socket.close).toHaveBeenCalledTimes(event === 'close' ? 0 : 1);
});

test.each(['client', 'close', 'error'] as const)('%s after opening rejects every in-flight read immediately', async (event) => {
  const c = setup(); c.socket.emit('open');
  const first = observe(c.call('one')), second = observe(c.call('two')); await vi.advanceTimersByTimeAsync(0);
  expect(c.socket.send).toHaveBeenCalledTimes(2);
  if (event === 'client') c.close(); else c.socket.emit(event);
  await vi.advanceTimersByTimeAsync(0);
  expect(first.error).toBeInstanceOf(Error); expect(second.error).toBeInstanceOf(Error); expect(vi.getTimerCount()).toBe(0);
  const late = observe(c.call('three')); c.socket.message({ id: 1, result: 'stale' }); await vi.advanceTimersByTimeAsync(0);
  expect(late.error).toBeInstanceOf(Error); expect(first.value).toBeUndefined(); expect(c.socket.send).toHaveBeenCalledTimes(2);
});

test('close between open and the awaiting call continuation prevents a send', async () => {
  const c = setup(), result = observe(c.call('read'));
  c.socket.emit('open'); c.close(); await vi.advanceTimersByTimeAsync(0);
  expect(result.error).toBeInstanceOf(Error); expect(c.socket.send).not.toHaveBeenCalled();
});

test('successful open clears its deadline and independent reads match their response ids', async () => {
  const c = setup(); c.socket.emit('open'); await vi.advanceTimersByTimeAsync(50);
  const first = observe(c.call('first')), second = observe(c.call('second', ['arg'])); await vi.advanceTimersByTimeAsync(0);
  expect(JSON.parse(c.socket.send.mock.calls[1]![0])).toEqual({ jsonrpc: '2.0', id: 2, method: 'second', params: ['arg'] });
  c.socket.message({ id: 2, result: 42 }); c.socket.message({ id: 1, result: 'one' }); await vi.advanceTimersByTimeAsync(0);
  expect(first.value).toBe('one'); expect(second.value).toBe(42); expect(vi.getTimerCount()).toBe(0);
});

test('an unanswered read retains its response timeout without shutting down the connection', async () => {
  const c = setup(); c.socket.emit('open'); const result = observe(c.call('slow')); await vi.advanceTimersByTimeAsync(20);
  expect(String(result.error)).toBe('Error: slow: timed out after 20 ms'); expect(c.socket.close).not.toHaveBeenCalled();
  const next = observe(c.call('next')); await vi.advanceTimersByTimeAsync(0);
  c.socket.message({ id: 2, result: 'ok' }); await vi.advanceTimersByTimeAsync(0); expect(next.value).toBe('ok');
});

test('a synchronous send failure clears its pending timeout', async () => {
  const c = setup(); c.socket.emit('open'); c.socket.send.mockImplementation(() => { throw new Error('send failed'); });
  const result = observe(c.call('read')); await vi.advanceTimersByTimeAsync(0);
  expect(String(result.error)).toBe('Error: send failed'); expect(vi.getTimerCount()).toBe(0);
});

test('malformed and unknown replies are ignored while a matching RPC error rejects only its read', async () => {
  const c = setup(); c.socket.emit('open'); const result = observe(c.call('read')); await vi.advanceTimersByTimeAsync(0);
  c.socket.dispatchEvent(new MessageEvent('message', { data: 'not json' })); c.socket.message({ id: 999, result: 'wrong' });
  await vi.advanceTimersByTimeAsync(0); expect(result.settled).toBe(false);
  c.socket.message({ id: 1, error: { message: 'refused' } }); await vi.advanceTimersByTimeAsync(0);
  expect(String(result.error)).toBe('Error: read: refused'); expect(vi.getTimerCount()).toBe(0);
});

test('closing a client with no read handles shutdown without an unhandled rejection', async () => {
  const c = setup(); c.close(); await vi.advanceTimersByTimeAsync(20); expect(vi.getTimerCount()).toBe(0);
});
