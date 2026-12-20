// Audit MON-9: a Polkadex move the node refuses after the wallet approved it
// must not stay "unknown" for ever. A refused, approved transaction keeps its
// reference, so the sending window decides it; once the whole window is final
// without it, it ends as "never sent, nothing spent". A wallet error before
// anything was approved ends at once the same way.
import { describe, expect, test, vi } from 'vitest';
import { submit } from '../../src/chain/submit.ts';
import { createBridgeChain } from '../../src/bridge/polkadex.ts';
import type { PolkadexClient } from '../../src/chain/client.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { moveSetup, TX } from '../helpers/moveSetup.ts';
import type { TxEvent } from '../../src/core/lifecycle/txMachine.ts';
import { parseMovesKeeping } from '../../src/features/bridge/history.ts';

const registry = { metadata: { extrinsic: { transactionExtensions: [] } } };

describe('submit: a refusal after the approval keeps the reference', () => {
  test.each([
    ['1010: Invalid Transaction: Inability to pay some fees , e.g. account balance too low', 'pool.Payment'],
    ['1010: Invalid Transaction: Transaction is outdated', 'pool.Stale'],
    ['1012: Transaction is temporarily banned', 'pool.Stale'],
  ])('%s', async (message, code) => {
    const hashes: string[] = [], events: TxEvent[] = [];
    const tx = { isSigned: true, hash: { toHex: () => TX }, async signAndSend(): Promise<() => void> { throw new Error(message); } };
    await submit(tx, { address: 'a', signer: {} }, registry, { feeAsset: null, mortalityBlocks: 64 }, (e) => events.push(e), { onTxHash: (h) => hashes.push(h) }).done;
    expect(hashes).toEqual([TX]);
    expect(events.at(-1)).toEqual({ type: 'thrown', failure: { code } });
  });
  test('a wallet error before anything was approved reports no reference', async () => {
    const hashes: string[] = [];
    const tx = { isSigned: false, hash: { toHex: () => TX }, async signAndSend(): Promise<() => void> { throw new Error('Unable to find the key'); } };
    await submit(tx, { address: 'a', signer: {} }, registry, { feeAsset: null, mortalityBlocks: 64 }, () => {}, { onTxHash: (h) => hashes.push(h) }).done;
    expect(hashes).toEqual([]);
  });
});

async function sentOut() {
  const f = moveSetup(); f.c.setForm({ direction: 'out' }); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
  const h = f.handlers(); h.onSentBlock!(12); h.onWalletRequest!();
  return f;
}

describe('the Move screen after a refusal', () => {
  test('refused after the approval: tracked by its reference with a clear notice, then "never sent" once the window is final', async () => {
    const f = await sentOut();
    try {
      f.handlers().onTxHash!(TX);
      f.handlers().emit({ type: 'thrown', failure: { code: 'pool.Payment' } });
      expect(f.c.getSnapshot().record).toMatchObject({ state: 'source', hash: TX });
      expect(f.c.getSnapshot().error).toBe('move.nodeRefused');
      expect(f.c.pending()).toBe(true);
      expect(t('move.nodeRefused')).toBe(
        'The network refused this transfer after your wallet approved it. It should not go through; we confirm that once its sending window has passed, in a few minutes. Do not send again until then.',
      );
      vi.mocked(f.chain.source).mockResolvedValue({ state: 'expired' });
      expect(await f.c.poll()).toBe('complete');
      expect(f.c.getSnapshot().record).toMatchObject({ state: 'failed', ended: 'notSent' });
      expect(f.c.pending()).toBe(false);
    } finally { f.c.stop(); }
  });
  test('a wallet error after the request with nothing approved: never sent, at once', async () => {
    const f = await sentOut();
    try {
      f.handlers().emit({ type: 'thrown', failure: { code: 'pool.Other' } });
      expect(f.c.getSnapshot().record).toMatchObject({ state: 'failed', ended: 'notSent', hash: null });
      expect(f.c.getSnapshot().error).toBe('move.notSent');
      expect(f.c.pending()).toBe(false);
    } finally { f.c.stop(); }
  });
  test('a transaction found failed in the window is a plain failure, not "never sent"', async () => {
    const f = await sentOut();
    try {
      f.handlers().onTxHash!(TX);
      vi.mocked(f.chain.source).mockResolvedValue({ state: 'failed' });
      await f.c.poll();
      expect(f.c.getSnapshot().record?.state).toBe('failed');
      expect(f.c.getSnapshot().record?.ended).toBeUndefined();
    } finally { f.c.stop(); }
  });
  test('"never sent" is kept by this app\'s own store and its copy says nothing was spent', async () => {
    const f = await sentOut();
    f.handlers().emit({ type: 'thrown', failure: { code: 'pool.Other' } });
    f.c.stop();
    const saved = parseMovesKeeping(f.c.exportHistory(), f.net, true).records[0];
    expect(saved).toMatchObject({ state: 'failed', ended: 'notSent' });
    expect(parseMovesKeeping(JSON.stringify([{ ...JSON.parse(f.c.exportHistory())[0], ended: 'other' }]), f.net, true).rejected).toBe(1);
    expect(t('move.state.notSent')).toMatch(/no fee/);
  });
});

describe('source(): a window with no trace of the transaction is "expired", not "failed"', () => {
  test('complete and final without the transaction', async () => {
    const codec = (v: unknown) => ({ toString: () => String(v), toHex: () => String(v) });
    const api: any = { registry: {}, rpc: { chain: {
      getFinalizedHead: async () => '0xf', getHeader: async () => ({ number: codec(10000) }),
      getBlockHash: async () => codec('0xblock'), getBlock: async () => ({ block: { extrinsics: [] } }) } },
      query: { system: { events: async () => [] } } };
    api.at = async () => api;
    const chain = createBridgeChain({ api: () => api, network: TESTNET, state: () => 'connected' } as unknown as PolkadexClient);
    expect(await chain.source(TX, 10, '0x4800', 'sender')).toEqual({ state: 'expired' });
  });
});
