import { afterEach, expect, test, vi } from 'vitest';
import { MoveController } from '../../src/features/bridge/controller.ts';
import type { SwapSnapshot } from '../../src/features/swap/controller.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { journeyKey } from '../../src/features/bridge/shared.ts';
import { moveSetup, ALICE, TX } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';

afterEach(() => vi.restoreAllMocks());
function checkpoint(f: ReturnType<typeof moveSetup>) {
  f.c.setForm({ direction: 'out' }); f.c.setWorkspace({ stage: 'localOut', outAsset: 'USDT' });
  vi.spyOn(f.deps.session, 'describe').mockReturnValue({ callHex: '0x2e00', section: 'assetConversion', method: 'swap', args: {} });
  f.c.observeSwap({ head: { number: 10 }, tx: { staged: true, from: 'PDEX', to: 'USDT', plan: {}, record: { id: 'local1', account: ALICE, legs: [{ txHash: TX, sentBlock: 10 }] } } } as unknown as SwapSnapshot);
}

test('saving move history cannot hide an unsaved swap checkpoint', () => {
  const f = moveSetup(), original = f.storage.setItem.bind(f.storage);
  vi.spyOn(f.storage, 'setItem').mockImplementation((key, value) => { if (key === journeyKey(f.net.id)) throw new Error('quota'); original(key, value); });
  checkpoint(f); expect(f.c.getSnapshot().saved).toBe(false);
  expect(f.c.importHistory(encodeMoves([savedMove()])).saved).toBe(true);
  expect(f.c.getSnapshot().saved).toBe(false); f.c.stop();
});

test('successfully saving a changed checkpoint clears that failure when move history is saved', () => {
  const f = moveSetup(), write = vi.spyOn(f.storage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  checkpoint(f); expect(f.c.getSnapshot().saved).toBe(false); write.mockRestore();
  f.c.setForm({ text: '2' }); expect(f.c.getSnapshot().saved).toBe(true); f.c.stop();
});

test('saving history cannot hide a checkpoint read failure', () => {
  const f = moveSetup(), read = f.storage.getItem.bind(f.storage);
  vi.spyOn(f.storage, 'getItem').mockImplementation((key) => { if (key === journeyKey(f.net.id)) throw new Error('denied'); return read(key); });
  const c = new MoveController(f.deps); expect(c.getSnapshot().saved).toBe(false);
  c.importHistory('[]'); expect(c.getSnapshot().saved).toBe(false); f.c.stop();
});

test('history retries preserve the active move and all transaction fields, and do not clear a failed checkpoint', () => {
  const f = moveSetup(), original = f.storage.setItem.bind(f.storage);
  const write = vi.spyOn(f.storage, 'setItem').mockImplementation(() => { throw new Error('quota'); }); checkpoint(f);
  f.c.importHistory(encodeMoves([savedMove()])); const before = f.c.getSnapshot();
  write.mockImplementation((key, value) => { if (key === journeyKey(f.net.id)) throw new Error('quota'); original(key, value); });
  expect(f.c.retrySaveHistory()).toBe(true);
  expect(f.c.getSnapshot()).toEqual({ ...before, historySaved: true });
  expect(f.chain.source).not.toHaveBeenCalled(); expect(f.chain.send).not.toHaveBeenCalled(); expect(f.evm.send).not.toHaveBeenCalled(); f.c.stop();
});

test('saving a checkpoint cannot hide failed history, and history retry recovers only after both writes succeed', () => {
  const f = moveSetup(), write = vi.spyOn(f.storage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  f.c.importHistory(encodeMoves([savedMove()])); write.mockRestore(); checkpoint(f);
  expect(f.c.getSnapshot().saved).toBe(false); expect(f.c.getSnapshot().historySaved).toBe(false);
  expect(f.c.retrySaveHistory()).toBe(true); expect(f.c.getSnapshot().saved).toBe(true); f.c.stop();
});
