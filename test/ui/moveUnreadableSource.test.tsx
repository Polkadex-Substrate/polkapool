// @vitest-environment happy-dom
// Audit MON-12 (review S1 M1): source() must not answer "pending" for ever when
// the sending transaction is in a final block but its TokenSent event (the
// delivery reference) cannot be read. After a bounded wait it answers
// 'unreadable' with the position it was found at; the move then ends with that
// evidence and no longer locks the Move screen.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createBridgeChain } from '../../src/bridge/polkadex.ts';
import type { PolkadexClient } from '../../src/chain/client.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { MoveHistory } from '../../src/features/bridge/MoveRecords.tsx';
import { finalMove, parseMovesKeeping } from '../../src/features/bridge/history.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { t } from '../../src/copy/en.ts';
import { filterMoves } from '../../src/features/activity/filter.ts';
import { COMMITMENT, hash, moveSetup, TX } from '../helpers/moveSetup.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { movesKey, readStoredMoves } from '../../src/features/bridge/shared.ts';
import { memoryStorage } from '../helpers/fakeSession.ts';
import { savedMove } from '../helpers/savedMove.ts';

afterEach(cleanup);
const codec = (v: unknown) => ({ toString: () => String(v), toHex: () => String(v) });
const W = TESTNET.limits.mortalityBlocks;

function chainWith(events: unknown[]) {
  let final = 10;
  const api: any = { registry: {}, rpc: { chain: {
    getFinalizedHead: async () => '0xf', getHeader: async () => ({ number: codec(final) }),
    getBlockHash: async () => codec('0xblock'),
    getBlock: async () => ({ block: { extrinsics: [{ hash: codec(TX), signer: 'sender', method: { toHex: () => '0x4800' } }] } }) } },
    query: { system: { events: async () => events } } };
  api.at = async () => api;
  const chain = createBridgeChain({ api: () => api, network: TESTNET, state: () => 'connected' } as unknown as PolkadexClient);
  return { chain, api, setFinal: (n: number) => { final = n; } };
}
function chainWithThrowingEvents() {
  let final = 10;
  const api: any = { registry: {}, rpc: { chain: {
    getFinalizedHead: async () => '0xf', getHeader: async () => ({ number: codec(final) }),
    getBlockHash: async () => codec('0xblock'),
    getBlock: async () => ({ block: { extrinsics: [{ hash: codec(TX), signer: 'sender', method: { toHex: () => '0x4800' } }] } }) } } };
  api.at = async () => { throw new Error('State already discarded for 0xblock'); };
  const chain = createBridgeChain({ api: () => api, network: TESTNET, state: () => 'connected' } as unknown as PolkadexClient);
  return { chain, api, setFinal: (n: number) => { final = n; } };
}
const ev = (section: string, method: string, data: unknown[] = []) => ({ phase: { isApplyExtrinsic: true, asApplyExtrinsic: codec(0) }, event: { section, method, data } });

describe('source(): success in a final block with no readable reference', () => {
  test.each([
    ['ExtrinsicSuccess and no TokenSent', [ev('system', 'ExtrinsicSuccess')]],
    ['ExtrinsicSuccess and an unreadable TokenSent', [ev('system', 'ExtrinsicSuccess'), ev('hyperFungibleToken', 'TokenSent', ['a', 'b', 1n, {}, 'not a reference'])]],
    ['no events at all', []],
  ])('%s: pending for a bounded wait, then unreadable at its position', async (_name, events) => {
    const f = chainWith(events);
    expect(await f.chain.source(TX, 10, '0x4800', 'sender')).toEqual({ state: 'pending' });
    f.setFinal(10 + W);
    expect(await f.chain.source(TX, 10, '0x4800', 'sender')).toEqual({ state: 'pending' });
    f.setFinal(11 + W);
    expect(await f.chain.source(TX, 10, '0x4800', 'sender')).toEqual({ state: 'unreadable', block: 10 });
  });
});

// Review S2 M3: a node that discarded the block's state throws on the events read. That
// read gets the same bounded wait: an error to retry within it, unreadable after it.
describe('source(): an events read that throws', () => {
  test('rethrows within one sending window of final blocks, then answers unreadable at its position', async () => {
    const failing = chainWithThrowingEvents();
    await expect(failing.chain.source(TX, 10, '0x4800', 'sender')).rejects.toThrow('State already discarded');
    failing.setFinal(10 + W);
    await expect(failing.chain.source(TX, 10, '0x4800', 'sender')).rejects.toThrow('State already discarded');
    failing.setFinal(11 + W);
    expect(await failing.chain.source(TX, 10, '0x4800', 'sender')).toEqual({ state: 'unreadable', block: 10 });
  });
});

// Review S3 L4: unreadable is final, so one transient error must not make it. After the
// window the events are read a second time; only two failed reads in a row are unreadable.
describe('source(): one transient events error after the window', () => {
  test('a second read that answers settles it (here: failed on proof), and reads twice at most', async () => {
    const f = chainWith([ev('system', 'ExtrinsicFailed', ['failed'])]);
    f.setFinal(11 + W);
    const api = f.api;
    let reads = 0;
    const at = api.at;
    api.at = async () => { reads += 1; if (reads === 1) throw new Error('socket hiccup'); return at(); };
    expect(await f.chain.source(TX, 10, '0x4800', 'sender')).toEqual({ state: 'failed', block: 10 });
    expect(reads).toBe(2);
  });
  test('two failed reads in a row: unreadable at its position', async () => {
    const failing = chainWithThrowingEvents();
    failing.setFinal(11 + W);
    const api = failing.api;
    let reads = 0;
    const at = api.at;
    api.at = async () => { reads += 1; return at(); };
    expect(await failing.chain.source(TX, 10, '0x4800', 'sender')).toEqual({ state: 'unreadable', block: 10 });
    expect(reads).toBe(2);
  });
});

describe('the Move screen', () => {
  test('an unreadable source ends the move with its position; it is not read again by itself and the screen is free', async () => {
    const f = moveSetup(); f.c.setForm({ direction: 'out' }); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    try {
      f.handlers().onTxHash!(TX);
      vi.mocked(f.chain.source).mockResolvedValue({ state: 'unreadable', block: 12 });
      expect(await f.c.poll()).toBe('complete');
      const r = f.c.getSnapshot().record!;
      expect(r).toMatchObject({ state: 'unreadable', sourceBlock: 12, hash: TX, commitment: null });
      expect(finalMove(r)).toBe(true);
      expect(f.c.pending()).toBe(false);
      // Never read again by itself (audit UI-13); Check again reads it once and keeps it without a proven result (review S2 M3).
      vi.mocked(f.chain.source).mockClear();
      expect(await f.c.poll()).toBe('unavailable');
      expect(f.chain.source).not.toHaveBeenCalled();
      for (const answer of [{ state: 'unreadable' as const, block: 12 }, { state: 'pending' as const }, { state: 'expired' as const }]) {
        vi.mocked(f.chain.source).mockResolvedValueOnce(answer);
        expect(await f.c.poll(r.id)).toBe('complete');
        expect(f.c.getSnapshot().record).toMatchObject({ state: 'unreadable', sourceBlock: 12, commitment: null });
      }
      expect(f.chain.source).toHaveBeenCalledTimes(3);
      const own = parseMovesKeeping(f.c.exportHistory(), f.net, true);
      expect(own.records[0]).toMatchObject({ state: 'unreadable', sourceBlock: 12 });
      // An imported file is tracking input: it is read again from the sending network.
      expect(parseMovesKeeping(f.c.exportHistory(), f.net).records[0]).toMatchObject({ state: 'source' });
      expect(parseMovesKeeping(JSON.stringify([{ ...JSON.parse(f.c.exportHistory())[0], sourceBlock: -1 }]), f.net, true).rejected).toBe(1);
      expect(parseMovesKeeping(JSON.stringify([{ ...JSON.parse(f.c.exportHistory())[0], state: 'delivery' }]), f.net, true).rejected).toBe(1);
    } finally { f.c.stop(); }
  });
  test.each([
    ['sent', { state: 'sent' as const, commitment: COMMITMENT }, 'delivery', 'pending'],
    ['failed', { state: 'failed' as const }, 'failed', 'complete'],
  ])('Check again on an unreadable move takes a proven %s result, without its position', async (_name, answer, state, result) => {
    const storage = memoryStorage();
    storage.setItem(movesKey(TESTNET.id), encodeMoves([savedMove({ id: 'u', state: 'unreadable', sourceBlock: 12, commitment: null })]));
    const f = moveSetup({ storage });
    try {
      vi.mocked(f.chain.source).mockResolvedValue(answer);
      expect(await f.c.poll('u')).toBe(result);
      const r = f.c.getSnapshot().history.find((v) => v.id === 'u')!;
      expect(r.state).toBe(state); expect(r.sourceBlock).toBeUndefined();
      expect(readStoredMoves(storage, TESTNET).records.find((v) => v.id === 'u')).toMatchObject({ state });
    } finally { f.c.stop(); }
  });
  test('an unreadable row offers Check again', () => {
    const f = moveSetup();
    try {
      const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
      render(<MemoryRouter><MoveHistory svc={svc} c={f.c} records={[savedMove({ id: 'u', state: 'unreadable', sourceBlock: 12, commitment: null })]} /></MemoryRouter>);
      expect(screen.getByRole('button', { name: t('move.recheck') })).toBeTruthy();
    } finally { f.c.stop(); }
  });
  test('a saved row for another token contract does not promise a manual check', () => {
    const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
    const route = { ...savedMove().route, contract: `0x${'ab'.repeat(20)}` };
    const row = savedMove({ route, state: 'unreadable', sourceBlock: 12, commitment: null });
    render(<MemoryRouter><MoveHistory svc={svc} c={null} records={[row]} /></MemoryRouter>);
    expect(screen.getByText(t('move.pinMismatch'))).toBeTruthy();
    expect(screen.queryByRole('button', { name: t('move.recheck') })).toBeNull();
    expect(screen.getByText(/If you can, use Check again to read the record once more\./)).toBeTruthy();
  });
  test('the row says what is known and where to look', () => {
    const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
    render(<MemoryRouter><MoveHistory svc={svc} c={null} records={[savedMove({ id: 'u', state: 'unreadable', sourceBlock: 12, commitment: null })]} /></MemoryRouter>);
    expect(screen.getByText('Polkadex has a record of this transfer. The app could not read the result or the delivery reference. It stopped tracking this transfer. Do not send again until you check both the receiving wallet and this record in the explorer. If you can, use Check again to read the record once more.')).toBeTruthy();
    const position = screen.getByText('Position of this move on Polkadex', { selector: 'dt' });
    expect(position.nextElementSibling?.textContent).toBe('#12');
    // Without the Move controller, Check again is shown disabled, as for a move in progress.
    expect((screen.getByRole('button', { name: t('move.recheck') }) as HTMLButtonElement).disabled).toBe(true);
  });
});

test('Activity lists an unreadable move with the stopped ones, not as pending', () => {
  const rows = [savedMove({ id: 'u', state: 'unreadable', sourceBlock: 12, commitment: null })];
  expect(filterMoves(rows, TESTNET, 'all', '', 'stopped')).toHaveLength(1);
  expect(filterMoves(rows, TESTNET, 'all', '', 'pending')).toHaveLength(0);
});
