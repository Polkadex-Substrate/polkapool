import { afterEach, expect, test, vi } from 'vitest';
import type { MoveRecord } from '../../src/features/bridge/controller.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { moveSetup, ALICE, ETH, CONTRACT, COMMITMENT } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';

afterEach(() => vi.restoreAllMocks());
function setup(patch: Partial<MoveRecord> = {}) {
  const f = moveSetup(), record = savedMove(patch);
  expect(f.c.importHistory(encodeMoves([record])).added).toBe(1);
  return { ...f, id: record.id };
}
const incoming = (approval = false): Partial<MoveRecord> => ({
  form: { direction: 'in', asset: 'USDT', text: '1', recipient: '' }, sender: ETH, recipient: ALICE,
  evmTx: { from: ETH, to: CONTRACT, value: '0x0', data: '0xaabb' }, callHex: '0xaabb', approval,
});

test('a successful source read can still mean pending; a final delivery returns complete without sending', async () => {
  const f = setup();
  expect(await f.c.poll(f.id)).toBe('pending');
  vi.mocked(f.chain.source).mockResolvedValue({ state: 'sent', commitment: COMMITMENT });
  expect(await f.c.poll(f.id)).toBe('pending'); expect(f.c.getSnapshot().history[0]!.state).toBe('delivery');
  vi.mocked(f.evm.delivered).mockResolvedValue(true);
  expect(await f.c.poll(f.id)).toBe('complete'); expect(f.c.getSnapshot().history[0]!.state).toBe('delivered');
  expect(f.chain.source).toHaveBeenCalledTimes(3); expect(f.c.getSnapshot().record).toBeNull();
  expect(f.chain.send).not.toHaveBeenCalled(); expect(f.evm.send).not.toHaveBeenCalled(); f.c.stop();
});

test.each([false, true])('incoming checks distinguish waiting from confirmed (approval=%s)', async (approval) => {
  const f = setup(incoming(approval));
  expect(await f.c.poll(f.id)).toBe('pending');
  if (approval) vi.mocked(f.evm.receipt).mockResolvedValue({ status: '0x1' } as never);
  else { vi.mocked(f.evm.sent).mockResolvedValue(COMMITMENT); vi.mocked(f.chain.delivered).mockResolvedValue(true); }
  expect(await f.c.poll(f.id)).toBe('complete');
  expect(f.c.getSnapshot().history[0]!.state).toBe(approval ? 'approved' : 'delivered'); f.c.stop();
});

test('confirmed source failure is a completed check, not a failed network check', async () => {
  const f = setup(); vi.mocked(f.chain.source).mockResolvedValue({ state: 'failed' });
  expect(await f.c.poll(f.id)).toBe('complete'); expect(f.c.getSnapshot().history[0]!.state).toBe('failed'); f.c.stop();
});

test.each(['move.rpc', 'move.failed'])('%s reports the check result without inventing a delivery', async (error) => {
  const f = setup(incoming()); vi.mocked(f.evm.sent).mockRejectedValueOnce(new Error(error));
  expect(await f.c.poll(f.id)).toBe(error === 'move.failed' ? 'complete' : 'error');
  expect(f.c.getSnapshot().history[0]!.state).toBe(error === 'move.failed' ? 'failed' : 'source');
  // A move proven failed is finished: a later check reads nothing and keeps it (audit UI-13).
  expect(await f.c.poll(f.id)).toBe(error === 'move.failed' ? 'complete' : 'pending');
  expect(f.c.getSnapshot().history[0]!.state).toBe(error === 'move.failed' ? 'failed' : 'source'); f.c.stop();
});

test('a busy check is explicitly skipped; the next request checks its own saved record', async () => {
  const f = setup(), second = savedMove({ id: 'second', hash: `0x${'66'.repeat(32)}` });
  f.c.importHistory(encodeMoves([second]));
  let finish!: (v: { state: 'pending' }) => void;
  vi.mocked(f.chain.source).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const active = f.c.poll(f.id);
  expect(await f.c.poll(second.id)).toBe('busy'); expect(f.chain.source).toHaveBeenCalledTimes(1);
  finish({ state: 'pending' }); expect(await active).toBe('pending');
  expect(await f.c.poll(second.id)).toBe('pending');
  expect(vi.mocked(f.chain.source).mock.lastCall![0]).toBe(second.hash); f.c.stop();
});

test('missing records, missing references and a stopped controller report unavailable', async () => {
  const f = setup({ hash: null, commitment: null, state: 'unknown' });
  expect(await f.c.poll('missing')).toBe('unavailable'); expect(await f.c.poll(f.id)).toBe('unavailable');
  expect(await f.c.poll()).toBe('unavailable'); f.c.stop(); expect(await f.c.poll(f.id)).toBe('unavailable');
  expect(f.chain.source).not.toHaveBeenCalled(); expect(f.timers.size()).toBe(0);
});

test.each(['resolve', 'reject'] as const)('stop during a check makes a late %s unavailable and preserves the saved record', async (outcome) => {
  const f = setup(); let finish!: (v: { state: 'failed' }) => void, fail!: (e: Error) => void;
  vi.mocked(f.chain.source).mockImplementationOnce(() => new Promise((resolve, reject) => { finish = resolve; fail = reject; }));
  const before = f.c.exportHistory(), pending = f.c.poll(f.id); f.c.stop();
  if (outcome === 'resolve') finish({ state: 'failed' }); else fail(new Error('move.failed'));
  expect(await pending).toBe('unavailable'); expect(f.c.exportHistory()).toBe(before); expect(f.timers.size()).toBe(0);
});

test.each(['resolve', 'reject'] as const)('a restarted controller cannot accept a %s from its previous lifetime', async (outcome) => {
  const f = setup(); let finish!: (v: { state: 'failed' }) => void, fail!: (e: Error) => void;
  vi.mocked(f.chain.source).mockImplementationOnce(() => new Promise((resolve, reject) => { finish = resolve; fail = reject; }));
  const before = f.c.exportHistory(), pending = f.c.poll(f.id); f.c.stop(); f.c.start();
  if (outcome === 'resolve') finish({ state: 'failed' }); else fail(new Error('move.failed'));
  expect(await pending).toBe('unavailable'); expect(f.c.exportHistory()).toBe(before);
  expect(await f.c.poll(f.id)).toBe('pending'); f.c.stop();
});

test('a verified delivery is not read again by a manual check, so no later failure can touch it', async () => {
  const f = setup(); vi.mocked(f.chain.source).mockResolvedValue({ state: 'sent', commitment: COMMITMENT });
  vi.mocked(f.evm.delivered).mockResolvedValue(true); expect(await f.c.poll(f.id)).toBe('complete');
  const before = f.c.exportHistory(), reads = vi.mocked(f.chain.source).mock.calls.length; vi.mocked(f.chain.source).mockRejectedValueOnce(new Error('offline'));
  expect(await f.c.poll(f.id)).toBe('complete'); expect(f.c.exportHistory()).toBe(before);
  expect(f.chain.source).toHaveBeenCalledTimes(reads);
  expect(f.c.getSnapshot().history[0]!.state).toBe('delivered'); f.c.stop();
});

test('a failed manual read preserves a delivery in progress instead of treating a transport failure as a failed transfer', async () => {
  const f = setup(); vi.mocked(f.chain.source).mockResolvedValue({ state: 'sent', commitment: COMMITMENT });
  expect(await f.c.poll(f.id)).toBe('pending'); expect(f.c.getSnapshot().history[0]!.state).toBe('delivery');
  const before = f.c.exportHistory(); vi.mocked(f.chain.source).mockRejectedValueOnce(new Error('offline'));
  expect(await f.c.poll(f.id)).toBe('error'); expect(f.c.exportHistory()).toBe(before);
  expect(f.c.getSnapshot().history[0]!.state).toBe('delivery'); f.c.stop();
});
