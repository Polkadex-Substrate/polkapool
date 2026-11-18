// Audit UI-2: a typed sending reference is looked up and compared with the
// saved move or swap before it is kept. A missing or different transaction
// is refused with its own message and nothing is saved; a reference typed in
// can be changed while the sending network has not confirmed the move.
import { describe, expect, test, vi } from 'vitest';
import { ALICE, BOB, COMMITMENT, ETH, moveSetup, TX, hash } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';
import { journeyKey, movesKey } from '../../src/features/bridge/shared.ts';
import { encodeMoves, parseMovesKeeping } from '../../src/features/bridge/history.ts';
import { readJourney, type SwapCheckpoint } from '../../src/features/bridge/journey.ts';
import { TESTNET } from '../../src/config/networks.ts';
import type { MoveRecord } from '../../src/features/bridge/controller.ts';

const OTHER = `0x${'66'.repeat(32)}`;
function saved(patch: Partial<MoveRecord>) {
  const storage = memoryStorage(); storage.setItem(movesKey(TESTNET.id), encodeMoves([savedMove(patch)]));
  return moveSetup({ storage });
}
const stored = (f: ReturnType<typeof moveSetup>) => JSON.parse(f.storage.getItem(movesKey(TESTNET.id))!)[0];
const row = (f: ReturnType<typeof moveSetup>) => f.c.getSnapshot().history.find((r) => r.id === 'savedmove')!;
async function unknownIn() {
  const f = moveSetup(); await f.c.connect(f.provider); await f.c.review();
  vi.mocked(f.evm.send).mockRejectedValue(new Error('connection lost')); f.c.confirmRecipient(true); await f.c.confirm();
  expect(f.c.getSnapshot().record).toMatchObject({ state: 'unknown', hash: null });
  return f;
}

describe('a Polkadex sending reference is checked before it is saved', () => {
  test.each([
    ['not in the sending window', async () => false, 'move.referenceNotFound'],
    ['another transaction', async () => { throw new Error('move.changed'); }, 'move.referenceOther'],
    ['unreadable now', async () => { throw new Error('offline'); }, 'move.referenceUnchecked'],
  ])('a reference %s is not saved and the move still asks for one', async (_name, locate, key) => {
    const f = saved({ hash: null, commitment: null, state: 'unknown' }); f.chain.locate = vi.fn(locate);
    expect(await f.c.recoverHash(` ${TX} `, 'savedmove')).toBe(key);
    expect(f.chain.locate).toHaveBeenCalledWith(TX, 10, '0x4800', ALICE);
    expect(row(f)).toMatchObject({ hash: null, state: 'unknown' }); expect(row(f).entered).toBeUndefined();
    expect(stored(f)).toMatchObject({ hash: null, state: 'unknown' }); expect(f.chain.source).not.toHaveBeenCalled(); f.c.stop();
  });
  test('without a Polkadex lookup nothing is saved', async () => {
    const f = saved({ hash: null, commitment: null, state: 'unknown' });
    expect(await f.c.recoverHash(TX, 'savedmove')).toBe('move.referenceUnchecked'); expect(row(f).hash).toBeNull(); f.c.stop();
  });
  test('a reference found with the saved call and sender is saved as typed in, then read', async () => {
    const f = saved({ hash: null, commitment: null, state: 'unknown' }); f.chain.locate = vi.fn(async () => true);
    expect(await f.c.recoverHash(TX, 'savedmove')).toBeNull(); await flush();
    expect(row(f)).toMatchObject({ hash: TX, state: 'source', entered: true }); expect(stored(f)).toMatchObject({ hash: TX, state: 'source', entered: true });
    expect(f.chain.source).toHaveBeenCalledWith(TX, 10, '0x4800', ALICE, false); f.c.stop();
  });
  // Review S2 L7: a reference saved for a row that is not the active one while another check runs
  // is read by the reload pass, not left until a manual check or a reload.
  test('a reference saved while another check runs is still read', async () => {
    const storage = memoryStorage();
    storage.setItem(movesKey(TESTNET.id), encodeMoves([savedMove({ id: 'active', state: 'source', commitment: null, hash: OTHER, created: 2000 }),
      savedMove({ hash: null, commitment: null, state: 'unknown' })]));
    let release!: (v: { state: 'pending' }) => void;
    const f = moveSetup({ storage, sourceGate: (hash) => hash === OTHER ? new Promise((done) => { release = done; }) : Promise.resolve({ state: 'sent', commitment: COMMITMENT }) });
    try {
      f.chain.locate = vi.fn(async () => true);
      expect(await f.c.recoverHash(TX, 'savedmove')).toBeNull(); for (let i = 0; i < 6; i++) await flush();
      release({ state: 'pending' }); await flush();
      expect(f.chain.source).toHaveBeenCalledWith(TX, 10, '0x4800', ALICE, false);
      expect(row(f)).toMatchObject({ hash: TX, state: 'delivery', commitment: COMMITMENT });
      expect(f.c.getSnapshot().unchecked).not.toContain('savedmove');
    } finally { f.c.stop(); }
  });
  test('a malformed reference is refused before any lookup', async () => {
    const f = saved({ hash: null, commitment: null, state: 'unknown' }); f.chain.locate = vi.fn(async () => true);
    expect(await f.c.recoverHash('0x12', 'savedmove')).toBe('move.invalidReference');
    expect(f.c.getSnapshot().error).toBe('move.invalid'); expect(f.chain.locate).not.toHaveBeenCalled(); f.c.stop();
  });
});

describe('an Ethereum sending reference is checked before it is saved', () => {
  test.each([['missing', 'move.referenceNotFound'], ['other', 'move.referenceOther']] as const)('a reference that is %s is not saved', async (answer, key) => {
    const f = await unknownIn(); const match = vi.spyOn(f.evm, 'match').mockResolvedValue(answer);
    expect(await f.c.recoverHash(TX)).toBe(key); expect(match).toHaveBeenCalledWith(TX, f.q.send);
    expect(f.c.getSnapshot().record).toMatchObject({ hash: null, state: 'unknown' }); expect(f.c.pending()).toBe(true); f.c.stop();
  });
  test('the wrong Ethereum network leaves the move unchanged', async () => {
    const f = await unknownIn(); vi.spyOn(f.evm, 'match').mockRejectedValue(new Error('move.wrongNetwork'));
    expect(await f.c.recoverHash(TX)).toBe('move.referenceUnchecked'); expect(f.c.getSnapshot().record?.hash).toBeNull(); f.c.stop();
  });
  test('the saved transaction itself is saved as typed in and read', async () => {
    const f = await unknownIn(); vi.spyOn(f.evm, 'match').mockResolvedValue('found');
    expect(await f.c.recoverHash(TX)).toBeNull(); await flush();
    expect(f.c.getSnapshot().record).toMatchObject({ hash: TX, state: 'source', entered: true }); expect(f.evm.sent).toHaveBeenCalledWith(TX, f.q.send); f.c.stop();
  });
});

describe('a typed-in reference can be changed until the sending network confirms the move', () => {
  test('another verified reference replaces it; one that is not found leaves it', async () => {
    const f = saved({ hash: TX, commitment: null, state: 'source', entered: true }); await flush();
    f.chain.locate = vi.fn(async () => true);
    expect(await f.c.recoverHash(OTHER, 'savedmove')).toBeNull();
    expect(row(f)).toMatchObject({ hash: OTHER, state: 'source', entered: true, commitment: null }); expect(stored(f).hash).toBe(OTHER);
    f.chain.locate = vi.fn(async () => false);
    expect(await f.c.recoverHash(TX, 'savedmove')).toBe('move.referenceNotFound'); expect(row(f).hash).toBe(OTHER); f.c.stop();
  });
  test.each([
    ['sent by this app', { hash: TX, commitment: null, state: 'source' as const }],
    ['confirmed by the sending network', { hash: TX, commitment: COMMITMENT, state: 'delivery' as const, entered: true }],
    ['delivered', { hash: TX, commitment: COMMITMENT, state: 'delivered' as const, entered: true }],
  ])('a reference %s cannot be changed', async (_name, patch) => {
    const f = saved(patch); await flush(); f.chain.locate = vi.fn(async () => true);
    expect(await f.c.recoverHash(OTHER, 'savedmove')).toBeNull();
    expect(f.chain.locate).not.toHaveBeenCalled(); expect(row(f).hash).toBe(TX); f.c.stop();
  });
  test('a read of the old reference that ends after a change does not bring it back', async () => {
    const f = saved({ hash: TX, commitment: null, state: 'source', entered: true }); await flush();
    // Each source read waits for its own answer: the old reference's, then the new one's (review S2 L7 queues that read).
    const finish: Array<(v: { state: 'sent'; commitment: string } | { state: 'pending' }) => void> = [];
    vi.mocked(f.chain.source).mockImplementation(() => new Promise((r) => { finish.push(r); }));
    const read = f.c.poll('savedmove'); f.chain.locate = vi.fn(async () => true);
    expect(await f.c.recoverHash(OTHER, 'savedmove')).toBeNull();
    finish[0]!({ state: 'sent', commitment: COMMITMENT }); await read; await flush();
    for (const done of finish.slice(1)) done({ state: 'pending' });
    await flush();
    expect(row(f)).toMatchObject({ hash: OTHER, state: 'source', commitment: null }); expect(stored(f)).toMatchObject({ hash: OTHER, state: 'source' }); f.c.stop();
  });
  test('a move the sending network confirms while a new reference is checked keeps its reference', async () => {
    const f = saved({ hash: TX, commitment: null, state: 'source', entered: true }); await flush();
    let found!: (v: boolean) => void; f.chain.locate = vi.fn(() => new Promise<boolean>((r) => { found = r; }));
    const change = f.c.recoverHash(OTHER, 'savedmove');
    vi.mocked(f.chain.source).mockResolvedValue({ state: 'sent', commitment: COMMITMENT }); await f.c.poll('savedmove');
    found(true); expect(await change).toBeNull();
    expect(row(f)).toMatchObject({ hash: TX, state: 'delivery', commitment: COMMITMENT }); f.c.stop();
  });
  test('a lookup that ends after the controller stopped saves nothing', async () => {
    const f = saved({ hash: null, commitment: null, state: 'unknown' });
    let found!: (v: boolean) => void; f.chain.locate = vi.fn(() => new Promise<boolean>((r) => { found = r; }));
    const recovery = f.c.recoverHash(TX, 'savedmove'); f.c.stop(); found(true);
    expect(await recovery).toBeNull(); expect(stored(f).hash).toBeNull();
    expect(await f.c.recoverHash(TX, 'savedmove')).toBeNull();
  });
});

describe('a swap reference is checked before it is saved, and a typed-in one can be changed', () => {
  function staged(checkpoint: Partial<SwapCheckpoint> = {}) {
    const storage = memoryStorage();
    storage.setItem(journeyKey(TESTNET.id), JSON.stringify({ network: TESTNET.genesisHash,
      checkpoint: { id: 'local1', account: ALICE, from: 'PDEX', to: 'USDT', callHex: '0x2e00', hash: null, firstBlock: 10, ...checkpoint },
      form: { direction: 'out', asset: 'USDT', text: '10', recipient: ETH } }));
    const f = moveSetup({ storage }); f.chain.localSwap = vi.fn(async () => ({ state: 'pending' as const }));
    return f;
  }
  const journey = (f: ReturnType<typeof moveSetup>) => JSON.parse(f.storage.getItem(journeyKey(TESTNET.id))!).checkpoint;
  test.each([
    ['not in the sending window', async () => false, 'move.referenceNotFound'],
    ['another transaction', async () => { throw new Error('move.changed'); }, 'move.referenceOther'],
  ])('a reference %s is not saved and nothing is checked', async (_name, locate, key) => {
    const f = staged(); f.chain.locate = vi.fn(locate);
    expect(await f.c.recoverSwapHash(TX)).toBe(key); expect(f.chain.locate).toHaveBeenCalledWith(TX, 10, '0x2e00', ALICE);
    expect(f.c.getSnapshot().checkpoint?.hash).toBeNull(); expect(journey(f).hash).toBeNull(); expect(f.chain.localSwap).not.toHaveBeenCalled(); f.c.stop();
  });
  test('a reference found with the swap call and the account is saved as typed in and checked', async () => {
    const f = staged(); f.chain.locate = vi.fn(async () => true);
    expect(await f.c.recoverSwapHash(` ${TX}`)).toBeNull(); await flush();
    expect(f.c.getSnapshot().checkpoint).toMatchObject({ hash: TX, entered: true }); expect(journey(f)).toMatchObject({ hash: TX, entered: true });
    expect(f.chain.localSwap).toHaveBeenCalledWith(TX, 10, '0x2e00', ALICE, 'PDEX', 'USDT');
    expect(await f.c.recoverSwapHash('bad')).toBe('move.invalidReference'); f.c.stop();
  });
  test('a typed-in swap reference is changed while no result is known, and not after one', async () => {
    const f = staged({ hash: TX, entered: true }); f.chain.locate = vi.fn(async () => true);
    expect(await f.c.recoverSwapHash(OTHER)).toBeNull(); await flush(); expect(journey(f)).toMatchObject({ hash: OTHER, entered: true });
    vi.mocked(f.chain.localSwap!).mockResolvedValue({ state: 'complete', received: 5n }); await f.c.checkPreviousSwap();
    expect(f.c.getSnapshot().recovered).toBe(5n);
    vi.mocked(f.chain.locate).mockClear(); expect(await f.c.recoverSwapHash(TX)).toBeNull();
    expect(f.chain.locate).not.toHaveBeenCalled(); expect(journey(f).hash).toBe(OTHER); f.c.stop();
  });
  test('a failed swap keeps its typed-in reference', async () => {
    const f = staged({ hash: TX, entered: true }); f.chain.locate = vi.fn(async () => true);
    vi.mocked(f.chain.localSwap!).mockResolvedValue({ state: 'failed' }); await f.c.checkPreviousSwap();
    expect(await f.c.recoverSwapHash(OTHER)).toBeNull(); expect(f.chain.locate).not.toHaveBeenCalled(); f.c.stop();
  });
  test('a swap reference this app saw cannot be changed', async () => {
    const f = staged({ hash: TX }); f.chain.locate = vi.fn(async () => true);
    expect(await f.c.recoverSwapHash(OTHER)).toBeNull(); expect(f.chain.locate).not.toHaveBeenCalled(); expect(journey(f).hash).toBe(TX); f.c.stop();
  });
  test('an account change while the reference is checked saves nothing', async () => {
    const f = staged(); let found!: (v: boolean) => void; f.chain.locate = vi.fn(() => new Promise<boolean>((r) => { found = r; }));
    const recovery = f.c.recoverSwapHash(TX); f.c.setAccount({ address: BOB, signer: {} }); found(true);
    expect(await recovery).toBeNull(); expect(journey(f).hash).toBeNull(); expect(f.chain.localSwap).not.toHaveBeenCalled(); f.c.stop();
  });
});

describe('the typed-in mark is kept in storage, backups and the saved journey', () => {
  const text = (entered: unknown) => encodeMoves([{ ...savedMove({ hash: TX, commitment: null, state: 'source' }), entered } as MoveRecord]);
  test.each([true, false])('a move with entered true is read back with it (own store %s)', (own) => {
    expect(parseMovesKeeping(text(true), TESTNET, own).records[0]).toMatchObject({ hash: TX, entered: true });
  });
  test.each([false, 'yes', 1, null])('entered %s is dropped', (entered) => {
    const r = parseMovesKeeping(text(entered), TESTNET, true).records[0]!; expect(r.hash).toBe(TX); expect('entered' in r).toBe(false);
  });
  const journeyText = (entered: unknown) => JSON.stringify({ network: TESTNET.genesisHash,
    checkpoint: { id: 'local1', account: ALICE, from: 'PDEX', to: 'USDT', callHex: '0x2e00', hash: TX, firstBlock: 10, entered },
    form: { direction: 'out', asset: 'USDT', text: '10', recipient: '' } });
  test('a journey keeps entered true and drops anything else', () => {
    expect(readJourney(journeyText(true), TESTNET, hash)!.checkpoint).toMatchObject({ hash: TX, entered: true });
    expect('entered' in readJourney(journeyText('yes'), TESTNET, hash)!.checkpoint).toBe(false);
  });
});
