// Audit UI-1: a staged swap that was cancelled in the wallet or never reached
// the network holds nothing to check. Its saved checkpoint must not hide the
// swap form or ask for a reference that does not exist; a restored one with
// no reference can be set aside explicitly ("never sent, start again").
import { describe, expect, test, vi } from 'vitest';
import type { SwapSnapshot } from '../../src/features/swap/controller.ts';
import { journeyKey } from '../../src/features/bridge/shared.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { memoryStorage } from '../helpers/fakeSession.ts';
import { ALICE, BOB, moveSetup, TX } from '../helpers/moveSetup.ts';
import { savedJourney } from '../helpers/swapRecovery.ts';

const KEY = journeyKey(TESTNET.id);
const swapTx = (state: string, hash: string | null, id = 'local1') => ({ head: { number: 10 }, tx: { staged: true, from: 'PDEX', to: 'USDT', plan: {}, state: { name: state },
  record: { id, account: ALICE, legs: [{ ...(hash ? { txHash: hash } : {}), sentBlock: 10 }] } } } as unknown as SwapSnapshot);
function staged() {
  const f = moveSetup(); f.c.setForm({ direction: 'out' }); f.c.setWorkspace({ stage: 'localOut', outAsset: 'USDT' });
  vi.spyOn(f.deps.session, 'describe').mockReturnValue({ callHex: '0x2e00', section: 'assetConversion', method: 'swap', args: {} } as never);
  return f;
}

describe('the checkpoint of a swap that never left the wallet', () => {
  test.each([['rejected', null], ['invalid', null], ['dropped', null]] as const)('is cleared and saved as absent when its own swap ends %s with no reference', (state, hash) => {
    const f = staged();
    f.c.observeSwap(swapTx('signing', null)); expect(f.c.getSnapshot().checkpoint).toMatchObject({ id: 'local1', hash: null });
    f.c.observeSwap(swapTx(state, hash));
    expect(f.c.getSnapshot().checkpoint).toBeNull(); expect(f.storage.getItem(KEY)).toBe('');
    expect(f.c.getSnapshot().workspace.stage).toBe('localOut');
    // The same finished swap seen again does not make a new checkpoint.
    f.c.observeSwap(swapTx(state, hash)); expect(f.c.getSnapshot().checkpoint).toBeNull(); f.c.stop();
  });
  test('a swap with a reference, or another swap, keeps the checkpoint', () => {
    const f = staged();
    f.c.observeSwap(swapTx('broadcast', TX)); f.c.observeSwap(swapTx('invalid', TX));
    expect(f.c.getSnapshot().checkpoint).toMatchObject({ id: 'local1', hash: TX });
    f.c.observeSwap(swapTx('rejected', null, 'local2'));
    expect(f.c.getSnapshot().checkpoint).toMatchObject({ id: 'local1', hash: TX }); f.c.stop();
  });
});

describe('a restored checkpoint with no reference', () => {
  function restored(hash: string | null = null, account = ALICE) {
    const storage = memoryStorage(); storage.setItem(KEY, JSON.stringify(savedJourney(hash)));
    return moveSetup({ storage, account });
  }
  test('can be set aside: the swap form comes back and nothing is sent', () => {
    const f = restored();
    expect(f.c.getSnapshot().checkpoint).toMatchObject({ hash: null });
    f.c.discardUnsentSwap();
    expect(f.c.getSnapshot()).toMatchObject({ checkpoint: null, recovered: null, checkpointFailed: false });
    expect(f.c.getSnapshot().workspace).toMatchObject({ stage: 'localOut', outAsset: 'USDT' });
    expect(f.storage.getItem(KEY)).toBe(''); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
  test.each(['with a reference', 'of another account', 'while busy'] as const)('is not set aside %s', async (mode) => {
    const f = restored(mode === 'with a reference' ? TX : null, mode === 'of another account' ? BOB : ALICE);
    const before = f.c.getSnapshot().checkpoint;
    if (mode === 'while busy') (f.c as unknown as { update(p: object): void }).update({ busy: true });
    f.c.discardUnsentSwap();
    expect(f.c.getSnapshot().checkpoint).toBe(before); expect(before).not.toBeNull(); f.c.stop();
  });
});
