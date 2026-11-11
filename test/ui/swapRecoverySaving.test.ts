import { afterEach, expect, test, vi } from 'vitest';
import { MoveController } from '../../src/features/bridge/controller.ts';
import { journeyKey, movesKey, unreadableJourney } from '../../src/features/bridge/shared.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { memoryStorage } from '../helpers/fakeSession.ts';
import { ALICE, BOB, TX, moveSetup } from '../helpers/moveSetup.ts';
import { savedJourney, observeCheckpoint } from '../helpers/swapRecovery.ts';

afterEach(() => vi.restoreAllMocks());
const KEY = journeyKey(TESTNET.id);
function setup() {
  const storage = memoryStorage(); storage.setItem(KEY, JSON.stringify(savedJourney()));
  return moveSetup({ storage });
}

test('retry saves the latest swap recovery details independently of failed move history and performs no chain action', () => {
  const f = setup(), original = f.storage.setItem.bind(f.storage);
  const write = vi.spyOn(f.storage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  f.c.setForm({ text: '2' }); f.c.importHistory('[]');
  expect(f.c.getSnapshot().journeySaved).toBe(false);
  expect(f.c.retrySaveJourney()).toBe(false);
  observeCheckpoint(f.c, `0x${'55'.repeat(32)}`);
  const before = f.c.getSnapshot();
  write.mockImplementation((key, value) => { if (key === movesKey(TESTNET.id)) throw new Error('quota'); original(key, value); });
  expect(f.c.retrySaveJourney()).toBe(true);
  expect(f.c.getSnapshot()).toEqual({ ...before, journeySaved: true });
  expect(JSON.parse(f.storage.getItem(KEY)!)).toEqual({ network: TESTNET.genesisHash, checkpoint: before.checkpoint, form: { ...before.form, recipient: '' } });
  expect(f.chain.source).not.toHaveBeenCalled(); expect(f.chain.send).not.toHaveBeenCalled(); expect(f.evm.send).not.toHaveBeenCalled(); f.c.stop();
});

test('a failed initial recovery read protects the original data from new checkpoints and retries after storage becomes accessible', () => {
  const storage = memoryStorage(), original = JSON.stringify(savedJourney()); storage.setItem(KEY, original);
  const get = storage.getItem.bind(storage), read = vi.spyOn(storage, 'getItem').mockImplementation((key) => { if (key === KEY) throw new Error('denied'); return get(key); });
  const f = moveSetup({ storage }); read.mockRestore();
  vi.spyOn(f.deps.session, 'describe').mockReturnValue({ callHex: '0x2e00', section: 'assetConversion', method: 'swap', args: {} });
  observeCheckpoint(f.c, `0x${'55'.repeat(32)}`);
  expect(storage.getItem(KEY)).toBe(original);
  expect(f.c.journeyReadable).toBe(false); expect(f.c.retrySaveJourney()).toBe(false);
  expect(storage.getItem(KEY)).toBe(original); f.c.stop();
});

test('saving a cleared checkpoint retries the removal and reloads without a false unreadable-data warning', async () => {
  const f = setup(); f.chain.localSwap = vi.fn(async () => ({ state: 'failed' as const }));
  await f.c.checkPreviousSwap();
  const write = vi.spyOn(f.storage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  f.c.retryFailedSwap(); expect(f.c.getSnapshot().checkpoint).toBeNull();
  expect(f.c.retrySaveJourney()).toBe(false); write.mockRestore();
  expect(f.c.retrySaveJourney()).toBe(true); expect(f.storage.getItem(KEY)).toBe('');
  expect(unreadableJourney(f.storage, f.net, f.deps.hash)).toBeNull();
  const next = new MoveController(f.deps);
  expect(next.getSnapshot()).toMatchObject({ checkpoint: null, saved: true, journeySaved: true, unreadableKept: true });
  expect(f.chain.localSwap).toHaveBeenCalledTimes(1); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
});

test.each([null, BOB])('saving under account %s preserves the original swap owner and still requires fresh verification on reload', (account) => {
  const f = setup(), write = vi.spyOn(f.storage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  f.c.setForm({ text: '2' }); f.c.setAccount(account ? { address: account, signer: {} } : null);
  write.mockRestore(); expect(f.c.retrySaveJourney()).toBe(true);
  const next = new MoveController(f.deps);
  expect(next.getSnapshot().checkpoint).toMatchObject({ account: ALICE, hash: TX });
  expect(next.getSnapshot().recovered).toBeNull(); expect(next.getSnapshot().checkpointFailed).toBe(false);
  expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
});

test('rows that could not be set aside block retry even after writes recover', () => {
  const storage = memoryStorage(), original = '{"future":"journey"}'; storage.setItem(KEY, original);
  const write = vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  const f = moveSetup({ storage }); write.mockRestore();
  expect(f.c.retrySaveJourney()).toBe(false); expect(storage.getItem(KEY)).toBe(original); f.c.stop();
});

test.each(['none', 'account', 'stop'] as const)('saving during a pending verification preserves its result guards: %s', async (change) => {
  const f = setup(); let finish!: () => void;
  f.chain.localSwap = vi.fn(() => new Promise<{ state: 'complete'; received: bigint }>((resolve) => { finish = () => resolve({ state: 'complete', received: 42n }); }));
  const checking = f.c.checkPreviousSwap();
  const before = f.c.getSnapshot(); expect(f.c.retrySaveJourney()).toBe(true);
  expect(f.c.getSnapshot()).toEqual(before); expect(f.c.getSnapshot().recovered).toBeNull();
  if (change === 'account') f.c.setAccount({ address: BOB, signer: {} });
  if (change === 'stop') f.c.stop();
  finish(); await checking;
  expect(f.c.getSnapshot().recovered).toBe(change === 'none' ? 42n : null);
  expect(f.chain.localSwap).toHaveBeenCalledTimes(1); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
});

test('storage absence keeps recovery retries unsuccessful', () => {
  const f = moveSetup(), c = new MoveController({ ...f.deps, storage: null });
  expect(c.retrySaveJourney()).toBe(false); expect(c.getSnapshot().saved).toBe(false); f.c.stop();
});

test('an inbound swap retry preserves its source move association and needs fresh verification after reload', () => {
  const storage = memoryStorage(), prior = savedJourney();
  storage.setItem(KEY, JSON.stringify({ ...prior, checkpoint: { ...prior.checkpoint, from: 'USDT', to: 'PDEX', sourceMoveId: 'arrived1' },
    form: { ...prior.form, direction: 'in' } }));
  const f = moveSetup({ storage }), write = vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  f.c.setForm({ text: '2' }); expect(f.c.retrySaveJourney()).toBe(false); write.mockRestore();
  expect(f.c.retrySaveJourney()).toBe(true);
  const next = new MoveController(f.deps);
  expect(next.getSnapshot()).toMatchObject({ checkpoint: { sourceMoveId: 'arrived1', from: 'USDT', to: 'PDEX' }, workspace: { stage: 'localIn' }, recovered: null });
  expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
});
