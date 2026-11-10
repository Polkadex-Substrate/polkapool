import { afterEach, expect, test, vi } from 'vitest';
import { MoveController } from '../../src/features/bridge/controller.ts';
import { moveSetup, ALICE, BOB, COMMITMENT, TX } from '../helpers/moveSetup.ts';
import { flush } from '../helpers/fakeSession.ts';

afterEach(() => vi.restoreAllMocks());

test.each(['in', 'out', 'sell'] as const)('%s records retain the approved delivery window across account changes, reload and import', async (kind) => {
  const f = moveSetup({ bridge: { timeoutSeconds: 7200 }, sell: kind === 'sell' });
  if (kind === 'in') await f.c.connect(f.provider);
  else f.c.setForm({ direction: 'out' });
  await f.c.review(); expect(f.c.getSnapshot().review?.timeoutSeconds).toBe(7200);
  f.c.confirmRecipient(true); await f.c.confirm();
  expect(f.c.getSnapshot().record).toHaveProperty('timeoutSeconds', 7200);
  if (kind !== 'in') (kind === 'sell' ? f.sellHandlers() : f.handlers()).onTxHash!(TX);
  f.c.setAccount({ address: BOB, signer: {} });
  expect(f.c.getSnapshot().record).toHaveProperty('timeoutSeconds', 7200);
  const backup = f.c.exportHistory(); f.c.stop();
  const changed = { ...f.deps, net: { ...f.net, bridge: { ...f.net.bridge!, timeoutSeconds: 86400 } } };
  const restored = new MoveController(changed);
  expect(restored.getSnapshot().history[0]).toMatchObject({ timeoutSeconds: 7200, state: 'source', commitment: null });
  restored.stop();
  const imported = moveSetup();
  expect(imported.c.importHistory(backup)).toMatchObject({ added: 1, rejected: 0 });
  expect(imported.c.getSnapshot().history[0]).toHaveProperty('timeoutSeconds', 7200);
  expect(imported.chain.send).not.toHaveBeenCalled(); expect(imported.evm.send).not.toHaveBeenCalled(); imported.c.stop();
});

test('an allowance approval does not claim a transfer delivery window', async () => {
  const f = moveSetup(); await f.c.connect(f.provider);
  vi.mocked(f.evm.quote).mockResolvedValue({ ...f.q, approval: f.q.send });
  await f.c.review(); await f.c.confirm();
  expect(f.c.getSnapshot().record).toMatchObject({ approval: true, timeoutSeconds: null }); f.c.stop();
});

test('an uncertain wallet response retains the reviewed window for later recovery without resending', async () => {
  const f = moveSetup({ bridge: { timeoutSeconds: 3600 } }); await f.c.connect(f.provider);
  vi.mocked(f.evm.send).mockRejectedValue(new Error('lost response'));
  await f.c.review(); await f.c.confirm();
  expect(f.c.getSnapshot().record).toMatchObject({ state: 'unknown', hash: null, timeoutSeconds: 3600 });
  f.c.stop(); const restored = new MoveController(f.deps);
  expect(restored.getSnapshot().record).toMatchObject({ state: 'unknown', hash: null, timeoutSeconds: 3600 });
  expect(f.evm.send).toHaveBeenCalledTimes(1); restored.stop();
});

test('a changed account during final checks still cancels before any record or wallet request', async () => {
  const f = moveSetup(); f.c.setForm({ direction: 'out' }); await f.c.review(); f.c.confirmRecipient(true);
  let release!: (head: number) => void;
  vi.mocked(f.chain.head).mockImplementation(() => new Promise((resolve) => { release = resolve; }));
  const confirming = f.c.confirm(); await flush(); f.c.setAccount({ address: BOB, signer: {} }); release(10); await confirming;
  expect(f.c.getSnapshot().record).toBeNull(); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
});

test('an elapsed window keeps tracking and accepts a later verified delivery without sending again', async () => {
  const f = moveSetup({ bridge: { timeoutSeconds: 3600 } }); await f.c.connect(f.provider);
  vi.mocked(f.evm.sent).mockResolvedValue(COMMITMENT);
  await f.c.review(); await f.c.confirm(); await f.c.poll();
  expect(f.c.getSnapshot().record).toMatchObject({ state: 'delivery', timeoutSeconds: 3600 });
  f.deps.now = () => 100_000_000; await f.c.poll();
  expect(f.c.getSnapshot().record?.state).toBe('delivery');
  f.c.setAccount({ address: ALICE, signer: {} });
  vi.mocked(f.chain.delivered).mockResolvedValue(true); await f.c.poll();
  expect(f.c.getSnapshot().record).toMatchObject({ state: 'delivered', timeoutSeconds: 3600 });
  expect(f.evm.send).toHaveBeenCalledTimes(1); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
});
