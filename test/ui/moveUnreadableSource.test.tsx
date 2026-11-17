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
import { hash, moveSetup, TX } from '../helpers/moveSetup.ts';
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
  return { chain, setFinal: (n: number) => { final = n; } };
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

describe('the Move screen', () => {
  test('an unreadable source ends the move with its position; nothing is read again and the screen is free', async () => {
    const f = moveSetup(); f.c.setForm({ direction: 'out' }); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    try {
      f.handlers().onTxHash!(TX);
      vi.mocked(f.chain.source).mockResolvedValue({ state: 'unreadable', block: 12 });
      expect(await f.c.poll()).toBe('complete');
      const r = f.c.getSnapshot().record!;
      expect(r).toMatchObject({ state: 'unreadable', sourceBlock: 12, hash: TX, commitment: null });
      expect(finalMove(r)).toBe(true);
      expect(f.c.pending()).toBe(false);
      vi.mocked(f.chain.source).mockClear();
      expect(await f.c.poll(r.id)).toBe('complete');
      expect(f.chain.source).not.toHaveBeenCalled();
      const own = parseMovesKeeping(f.c.exportHistory(), f.net, true);
      expect(own.records[0]).toMatchObject({ state: 'unreadable', sourceBlock: 12 });
      // An imported file is tracking input: it is read again from the sending network.
      expect(parseMovesKeeping(f.c.exportHistory(), f.net).records[0]).toMatchObject({ state: 'source' });
      expect(parseMovesKeeping(JSON.stringify([{ ...JSON.parse(f.c.exportHistory())[0], sourceBlock: -1 }]), f.net, true).rejected).toBe(1);
      expect(parseMovesKeeping(JSON.stringify([{ ...JSON.parse(f.c.exportHistory())[0], state: 'delivery' }]), f.net, true).rejected).toBe(1);
    } finally { f.c.stop(); }
  });
  test('the row says what is known and where to look', () => {
    const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
    render(<MemoryRouter><MoveHistory svc={svc} c={null} records={[savedMove({ id: 'u', state: 'unreadable', sourceBlock: 12, commitment: null })]} /></MemoryRouter>);
    expect(screen.getByText(t('move.state.unreadable'))).toBeTruthy();
    expect(screen.getByText(t('move.sourcePositionValue', { number: '12' }))).toBeTruthy();
    expect(screen.queryByRole('button', { name: t('move.recheck') })).toBeNull();
  });
});

test('Activity lists an unreadable move with the stopped ones, not as pending', () => {
  const rows = [savedMove({ id: 'u', state: 'unreadable', sourceBlock: 12, commitment: null })];
  expect(filterMoves(rows, TESTNET, 'all', '', 'stopped')).toHaveLength(1);
  expect(filterMoves(rows, TESTNET, 'all', '', 'pending')).toHaveLength(0);
});
