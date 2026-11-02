import { afterEach, expect, test, vi } from 'vitest';
import type { ApiLike } from '../../src/chain/client.ts';

const mock = vi.hoisted(() => ({ disconnect: vi.fn(async () => {}) }));
vi.mock('@polkadot/api', () => ({
  ApiPromise: { create: vi.fn() },
  WsProvider: class {
    isReady = Promise.resolve();
    connect = async () => {};
    disconnect = mock.disconnect;
    on = () => () => {};
  },
}));

afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

test.each([false, true])('metadata timeout disconnects the provider and cleans up a late api, cleanup rejects = %s', async (reject) => {
  // Load the real registry fix before fake time, leaving only transport mocked.
  await import('@polkadot/types');
  const { defaultCreateApi, PROVIDER_TIMEOUT } = await import('../../src/chain/client.ts');
  vi.useFakeTimers();
  let resolveApi!: (api: ApiLike) => void;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => { started = resolve; });
  const finish = vi.fn(() => new Promise<ApiLike>((resolve) => { resolveApi = resolve; started(); }));
  const result = defaultCreateApi('wss://metadata-test.example', { timeoutMs: 100, finish })
    .then(() => null, (error: unknown) => error as Error);
  await ready;
  await vi.advanceTimersByTimeAsync(100);
  expect(finish).toHaveBeenCalledOnce();
  expect((await result)?.name).toBe(PROVIDER_TIMEOUT);
  expect(mock.disconnect).toHaveBeenCalledOnce();
  const disconnect = vi.fn(async () => { if (reject) throw new Error('already disconnected'); });
  resolveApi({ disconnect } as unknown as ApiLike);
  await vi.advanceTimersByTimeAsync(0);
  expect(disconnect).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
