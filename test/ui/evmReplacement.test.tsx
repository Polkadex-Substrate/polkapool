// @vitest-environment happy-dom
// Audit MON-10: an Ethereum transaction that was sped up, cancelled or dropped
// must not leave the move at "source" for ever. The sender's nonce is read once;
// when a final transaction has used it and the saved reference has no receipt,
// the transaction with that nonce is found: the same call (sped up) is tracked
// under its new reference, a different one (cancelled) ends the move, and one
// that cannot be found is said plainly with a way to enter the new reference.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { EvmBridge, type EvmTransaction } from '../../src/bridge/evm.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { MoveHistory } from '../../src/features/bridge/MoveRecords.tsx';
import { MoveController, REFERENCE_UNSEEN_MS } from '../../src/features/bridge/controller.ts';
import { movesKey } from '../../src/features/bridge/shared.ts';
import { encodeMoves, parseMovesKeeping } from '../../src/features/bridge/history.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { t } from '../../src/copy/en.ts';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';
import { CONTRACT, COMMITMENT, ETH, hash, moveSetup, TX } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';

afterEach(cleanup);
const NEW = `0x${'66'.repeat(32)}`, CANCEL = `0x${'77'.repeat(32)}`;
const call: EvmTransaction = { from: ETH, to: CONTRACT, data: '0xaabb', value: '0x0' };
const q = (n: bigint) => `0x${n.toString(16)}`;

/** A Sepolia RPC where the sender's nonce 7 is used at block `usedAt` by `tx` (or never). */
function rpcWith(o: { usedAt?: number; final?: number; tx?: Record<string, unknown> | null; pending?: Record<string, unknown> | null; fail?: string } = {}) {
  const final = o.final ?? 200, calls: string[] = [];
  const rpc = vi.fn(async (method: string, params: unknown[]): Promise<any> => {
    calls.push(method);
    if (method === o.fail) throw new Error('move.rpc');
    if (method === 'eth_chainId') return q(BigInt(SEPOLIA.chainId));
    if (method === 'eth_blockNumber') return q(150n);
    if (method === 'eth_getTransactionReceipt') return null;
    if (method === 'eth_getTransactionByHash') return o.pending === undefined ? { hash: TX, from: ETH, nonce: q(7n), blockNumber: null } : o.pending;
    if (method === 'eth_getBlockByNumber') {
      if (params[0] === 'finalized') return { number: q(BigInt(final)) };
      return { number: params[0], transactions: o.tx === null ? [] : [{ hash: `0x${'99'.repeat(32)}`, from: `0x${'22'.repeat(20)}`, nonce: q(7n) }, o.tx ?? { hash: NEW, nonce: q(7n), ...call, input: call.data }] };
    }
    if (method === 'eth_getTransactionCount') {
      const tag = params[1] as string, at = tag === 'finalized' ? final : Number(BigInt(tag));
      return q(o.usedAt !== undefined && at >= o.usedAt ? 8n : 7n);
    }
    throw new Error(`unexpected ${method}`);
  });
  return { evm: new EvmBridge(SEPOLIA, rpc), calls };
}

describe('EvmBridge: the nonce and what used it', () => {
  test('the nonce and where to start looking are read once from the sent transaction', async () => {
    expect(await rpcWith().evm.nonce(TX, call)).toEqual({ nonce: 7, since: 150 });
    expect(await rpcWith({ pending: { hash: TX, from: ETH, nonce: q(7n), blockNumber: q(140n) } }).evm.nonce(TX, call)).toEqual({ nonce: 7, since: 140 });
    expect(await rpcWith({ pending: null }).evm.nonce(TX, call)).toBeNull();
    await expect(rpcWith({ pending: { hash: TX, from: `0x${'22'.repeat(20)}`, nonce: q(7n), blockNumber: null } }).evm.nonce(TX, call)).rejects.toThrow('move.changed');
  });
  test('nonce not used by a final transaction yet: still pending', async () => {
    expect(await rpcWith().evm.replacement(TX, call, { nonce: 7, since: 150 })).toEqual({ kind: 'pending' });
  });
  test('sped up: the same call under another reference', async () => {
    const r = rpcWith({ usedAt: 163 });
    expect(await r.evm.replacement(TX, call, { nonce: 7, since: 150 })).toEqual({ kind: 'replaced', hash: NEW });
    expect(r.calls.filter((m) => m === 'eth_getTransactionCount').length).toBeLessThan(12);
  });
  test('cancelled: another call took the nonce', async () => {
    const r = rpcWith({ usedAt: 151, tx: { hash: CANCEL, from: ETH, nonce: q(7n), to: ETH, input: '0x', value: '0x0' } });
    expect(await r.evm.replacement(TX, call, { nonce: 7, since: 150 })).toEqual({ kind: 'cancelled', hash: CANCEL });
  });
  test('our own transaction used it: its receipt decides, nothing is replaced', async () => {
    const r = rpcWith({ usedAt: 170, tx: { hash: TX, nonce: q(7n), ...call, input: call.data } });
    expect(await r.evm.replacement(TX, call, { nonce: 7, since: 150 })).toEqual({ kind: 'pending' });
  });
  test.each([
    ['used before the place we start looking', { usedAt: 100 }],
    ['the block holds no transaction with that nonce', { usedAt: 170, tx: null }],
    ['the history read fails', { usedAt: 170, fail: 'eth_getBlockByNumber' }],
  ])('not found (%s): unknown, never a guess', async (_n, o) => {
    expect(await rpcWith(o).evm.replacement(TX, call, { nonce: 7, since: 150 })).toEqual({ kind: 'unknown' });
  });
});

async function sentIn() {
  const f = moveSetup(); await f.c.connect(f.provider); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
  expect(f.c.getSnapshot().record).toMatchObject({ state: 'source', hash: TX });
  return f;
}

describe('the Move screen', () => {
  test('sped up: the nonce is kept, the new reference is followed to delivery, the old one kept as evidence', async () => {
    const f = await sentIn();
    try {
      const nonce = vi.spyOn(f.evm, 'nonce').mockResolvedValue({ nonce: 7, since: 150 });
      const replacement = vi.spyOn(f.evm, 'replacement').mockResolvedValue({ kind: 'pending' });
      await f.c.poll();
      expect(f.c.getSnapshot().record).toMatchObject({ state: 'source', hash: TX, evmNonce: { nonce: 7, since: 150 } });
      expect(replacement).not.toHaveBeenCalled();
      replacement.mockResolvedValue({ kind: 'replaced', hash: NEW });
      await f.c.poll();
      expect(f.c.getSnapshot().record).toMatchObject({ state: 'source', hash: NEW, replacement: { original: TX, by: NEW } });
      vi.mocked(f.evm.sent).mockImplementation(async (h) => h === NEW ? COMMITMENT : null);
      await f.c.poll();
      expect(f.c.getSnapshot().record).toMatchObject({ state: 'delivery', hash: NEW, commitment: COMMITMENT });
      expect(nonce).toHaveBeenCalledOnce();
      const own = parseMovesKeeping(f.c.exportHistory(), f.net, true).records[0];
      expect(own).toMatchObject({ evmNonce: { nonce: 7, since: 150 }, replacement: { original: TX, by: NEW } });
    } finally { f.c.stop(); }
  });
  test('cancelled: the move ends, nothing moved, and the Move screen is free', async () => {
    const f = await sentIn();
    try {
      vi.spyOn(f.evm, 'nonce').mockResolvedValue({ nonce: 7, since: 150 });
      vi.spyOn(f.evm, 'replacement').mockResolvedValue({ kind: 'cancelled', hash: CANCEL });
      await f.c.poll(); await f.c.poll();
      expect(f.c.getSnapshot().record).toMatchObject({ state: 'failed', ended: 'cancelled', hash: TX, replacement: { original: TX, by: CANCEL } });
      expect(f.c.pending()).toBe(false);
    } finally { f.c.stop(); }
  });
  test('a used nonce alone cannot tell which transaction was recorded, and the new reference can be entered', async () => {
    const f = await sentIn();
    try {
      vi.spyOn(f.evm, 'nonce').mockResolvedValue({ nonce: 7, since: 150 });
      vi.spyOn(f.evm, 'replacement').mockResolvedValue({ kind: 'unknown' });
      await f.c.poll(); await f.c.poll();
      const r = f.c.getSnapshot().record!;
      expect(r).toMatchObject({ state: 'source', hash: TX, replacement: { original: TX, by: null } });
      const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
      render(<MemoryRouter><MoveHistory svc={svc} c={f.c} records={[r]} /></MemoryRouter>);
      await flush();
      const warning = screen.getByText(t('move.replacedUnknown'));
      expect(warning.textContent).toContain('The last check showed a transaction from your Ethereum wallet.');
      expect(warning.textContent).toContain('We could not tell if it was this step or another one.');
      expect(warning.textContent).not.toMatch(/took the place|went through/i);
      expect(warning.textContent).toContain('Do not send again until you have checked.');
      expect(screen.getByLabelText(t('move.recoverHash'))).toBeTruthy();
    } finally { f.c.stop(); }
  });
  // Review S2 M4: MON-10 needs the nonce, and the node may forget the original reference
  // (sped up, cancelled or dropped while the tab was closed) before the first poll reads it.
  test('the nonce is read straight after the wallet returns the reference, before any poll', async () => {
    const f = moveSetup(); await f.c.connect(f.provider); await f.c.review(); f.c.confirmRecipient(true);
    const nonce = vi.spyOn(f.evm, 'nonce').mockResolvedValue({ nonce: 7, since: 150 });
    try {
      await f.c.confirm(); await flush();
      expect(nonce).toHaveBeenCalledWith(TX, call);
      expect(f.c.getSnapshot().record).toMatchObject({ state: 'source', hash: TX, evmNonce: { nonce: 7, since: 150 } });
      expect(parseMovesKeeping(f.c.exportHistory(), f.net, true).records[0]).toMatchObject({ evmNonce: { nonce: 7, since: 150 } });
    } finally { f.c.stop(); }
  });
  test.each(['fails', 'finds nothing'] as const)('a nonce read after sending that %s changes nothing; the regular check asks again', async (how) => {
    const f = moveSetup(); await f.c.connect(f.provider); await f.c.review(); f.c.confirmRecipient(true);
    const nonce = vi.spyOn(f.evm, 'nonce');
    if (how === 'fails') nonce.mockRejectedValueOnce(new Error('offline')); else nonce.mockResolvedValueOnce(null);
    nonce.mockResolvedValue({ nonce: 7, since: 150 });
    try {
      await f.c.confirm(); await flush();
      expect(f.c.getSnapshot()).toMatchObject({ error: null, record: { state: 'source', hash: TX } });
      expect(f.c.getSnapshot().record!.evmNonce).toBeUndefined();
      await f.c.poll();
      expect(f.c.getSnapshot().record!.evmNonce).toEqual({ nonce: 7, since: 150 });
    } finally { f.c.stop(); }
  });
  test('a nonce read after sending that ends during a check is kept when that check ends without one', async () => {
    const f = moveSetup(); await f.c.connect(f.provider); await f.c.review(); f.c.confirmRecipient(true);
    const answers: Array<(v: { nonce: number; since: number } | null) => void> = [];
    vi.spyOn(f.evm, 'nonce').mockImplementation(() => new Promise((done) => { answers.push(done); }));
    try {
      await f.c.confirm(); await flush();
      const check = f.c.poll(); await flush();
      expect(answers).toHaveLength(2);
      answers[0]!({ nonce: 7, since: 150 }); await flush();
      answers[1]!(null); await check;
      expect(f.c.getSnapshot().record).toMatchObject({ state: 'source', hash: TX, evmNonce: { nonce: 7, since: 150 } });
    } finally { f.c.stop(); }
  });
  test('a reference the Ethereum node never knows opens the reference form after a bounded time, and closes it once known', async () => {
    const f = await sentIn();
    try {
      const nonce = vi.spyOn(f.evm, 'nonce').mockResolvedValue(null);
      await f.c.poll();
      expect(f.c.getSnapshot().record!.replacement).toBeUndefined();
      f.deps.now = () => 1000 + REFERENCE_UNSEEN_MS;
      await f.c.poll(); await f.c.poll();
      const r = f.c.getSnapshot().record!;
      expect(r).toMatchObject({ state: 'source', hash: TX, replacement: { original: TX, by: null } });
      expect(r.evmNonce).toBeUndefined();
      expect(parseMovesKeeping(f.c.exportHistory(), f.net, true).records[0]).toMatchObject({ replacement: { original: TX, by: null } });
      const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
      render(<MemoryRouter><MoveHistory svc={svc} c={f.c} records={[r]} /></MemoryRouter>);
      await flush();
      const warning = screen.getByText(t('move.referenceUnseen'));
      expect(warning.textContent).toContain('could not find this reference on Ethereum');
      expect(warning.textContent).toContain('Do not send again until you have checked.');
      expect(screen.getByLabelText(t('move.recoverHash'))).toBeTruthy();
      // The node knows it after all: following goes on as before, with nothing replaced.
      nonce.mockResolvedValue({ nonce: 7, since: 150 });
      await f.c.poll();
      expect(f.c.getSnapshot().record!.replacement).toBeUndefined();
      expect(f.c.getSnapshot().record).toMatchObject({ state: 'source', hash: TX, evmNonce: { nonce: 7, since: 150 } });
    } finally { f.c.stop(); }
  });
  // Review S2 L8: the controller and the real EvmBridge.replacement joined over a fake RPC.
  test.each([
    ['sped up', { usedAt: 163 }, { state: 'source', hash: NEW, replacement: { original: TX, by: NEW } }],
    ['cancelled', { usedAt: 151, tx: { hash: CANCEL, from: ETH, nonce: q(7n), to: ETH, input: '0x', value: '0x0' } }, { state: 'failed', ended: 'cancelled', hash: TX, replacement: { original: TX, by: CANCEL } }],
    ['not found', { usedAt: 170, tx: null }, { state: 'source', hash: TX, replacement: { original: TX, by: null } }],
    ['still waiting', {}, { state: 'source', hash: TX }],
  ] as const)('a saved move in, %s, read through the real Ethereum bridge', async (_name, o, expected) => {
    const storage = memoryStorage();
    storage.setItem(movesKey(TESTNET.id), encodeMoves([savedMove({ form: { direction: 'in', asset: 'USDT', text: '1', recipient: '' }, sender: ETH, recipient: savedMove().sender,
      evmTx: call, callHex: call.data, commitment: null, state: 'source', hash: TX })]));
    const s = moveSetup({ storage }); s.c.stop();
    const { evm } = rpcWith(o as Parameters<typeof rpcWith>[0]);
    const c = new MoveController({ ...s.deps, evm });
    try {
      c.start(); await flush();
      expect(await c.poll()).toBe(expected.state === 'failed' ? 'complete' : 'pending');
      expect(c.getSnapshot().record).toMatchObject({ evmNonce: { nonce: 7, since: 150 }, ...expected });
      if (!('replacement' in expected)) expect(c.getSnapshot().record!.replacement).toBeUndefined();
    } finally { c.stop(); }
  });
  test.each([false, true])('a speed-up follows the new reference and cancellation moves no funds (approval %s)', approval => {
    const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
    const base = { form: { direction: 'in' as const, asset: 'USDT' as const, text: '1', recipient: '' }, sender: ETH, recipient: savedMove().sender,
      evmTx: call, callHex: call.data, commitment: null, evmNonce: { nonce: 7, since: 150 } };
    render(<MemoryRouter><MoveHistory svc={svc} c={null} records={[
      savedMove({ ...base, id: 'a', state: 'source', hash: NEW, replacement: { original: TX, by: NEW } }),
      savedMove({ ...base, id: 'b', approval, state: 'failed', ended: 'cancelled', hash: TX, replacement: { original: TX, by: CANCEL } }),
    ]} /></MemoryRouter>);
    expect(screen.getByText(t('move.replacedFollowing'))).toBeTruthy();
    expect(screen.getByText('This transaction did not go through. It moved no funds. Another transaction from your Ethereum wallet took its place. You may have cancelled the first one or sent a new one after it was dropped. You may have paid a network fee for the other transaction.')).toBeTruthy();
  });
  test('saved shapes: only moves in carry a nonce or a replacement, and only well-formed ones', () => {
    const row = savedMove({ form: { direction: 'in', asset: 'USDT', text: '1', recipient: '' }, sender: ETH, recipient: savedMove().sender,
      evmTx: call, callHex: call.data, commitment: null, state: 'source', evmNonce: { nonce: 7, since: 150 }, replacement: { original: TX, by: null } });
    const parse = (r: unknown) => parseMovesKeeping(encodeMoves([r as never]), TESTNET, true);
    expect(parse(row).records[0]).toMatchObject({ evmNonce: { nonce: 7, since: 150 }, replacement: { original: TX, by: null } });
    expect(parse({ ...row, evmNonce: { nonce: -1, since: 1 } }).rejected).toBe(1);
    expect(parse({ ...row, evmNonce: 7 }).rejected).toBe(1);
    expect(parse({ ...row, replacement: { original: 'x', by: null } }).rejected).toBe(1);
    expect(parse({ ...row, replacement: { original: TX, by: 'x' } }).rejected).toBe(1);
    expect(parse(savedMove({ evmNonce: { nonce: 7, since: 150 } })).rejected).toBe(1);
    expect(parse({ ...row, state: 'failed', ended: 'cancelled', replacement: { original: TX, by: CANCEL } }).records[0]).toMatchObject({ ended: 'cancelled' });
    expect(parse({ ...row, state: 'failed', ended: 'cancelled', replacement: undefined }).rejected).toBe(1);
  });
});
