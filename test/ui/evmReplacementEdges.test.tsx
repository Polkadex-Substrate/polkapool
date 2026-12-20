// @vitest-environment happy-dom
// Audit MON-10, the edges: what the nonce reads do when they fail or find
// nothing, an approval sped up, a reference entered for a replaced transfer
// (it must be the transaction that used the nonce), and the saved shapes.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { EvmBridge, type EvmTransaction } from '../../src/bridge/evm.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { MoveHistory } from '../../src/features/bridge/MoveRecords.tsx';
import { encodeMoves, parseMovesKeeping } from '../../src/features/bridge/history.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { t } from '../../src/copy/en.ts';
import { flush } from '../helpers/fakeSession.ts';
import { CONTRACT, COMMITMENT, ETH, hash, moveSetup, TX } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';

afterEach(cleanup);
const NEW = `0x${'66'.repeat(32)}`, OLD = `0x${'88'.repeat(32)}`;
const call: EvmTransaction = { from: ETH, to: CONTRACT, data: '0xaabb', value: '0x0' };
const q = (n: number | bigint) => `0x${n.toString(16)}`;

function rpc(handle: (method: string, params: unknown[]) => unknown) {
  return new EvmBridge(SEPOLIA, vi.fn(async (method: string, params: unknown[]): Promise<any> =>
    method === 'eth_chainId' ? q(SEPOLIA.chainId) : handle(method, params)));
}

describe('EvmBridge.replacement edges', () => {
  test('a count read before the nonce is known to be used throws: nothing is concluded', async () => {
    const evm = rpc(() => { throw new Error('move.rpc'); });
    await expect(evm.replacement(TX, call, { nonce: 7, since: 150 })).rejects.toThrow('move.rpc');
  });
  test('a start after the final head, a bad reference or an unreadable value is unknown', async () => {
    const at = (tx: Record<string, unknown>, final = 200) => rpc((method, params) => {
      if (method === 'eth_getTransactionCount') return q(8);
      if (params[0] === 'finalized') return { number: q(final) };
      return { transactions: [tx] };
    });
    expect(await at({ hash: NEW, from: ETH, nonce: q(7) }, 100).replacement(TX, call, { nonce: 7, since: 150 })).toEqual({ kind: 'unknown' });
    expect(await at({ hash: 'x', from: ETH, nonce: q(7) }).replacement(TX, call, { nonce: 7, since: 0 })).toEqual({ kind: 'unknown' });
    expect(await at({ hash: NEW, from: ETH, nonce: q(7), to: CONTRACT, input: '0xaabb' }).replacement(TX, call, { nonce: 7, since: 0 })).toEqual({ kind: 'unknown' });
  });
  test('from block 0 the search starts at the first block', async () => {
    const evm = rpc((method, params) => {
      if (method === 'eth_getTransactionCount') return q(1);
      if (params[0] === 'finalized') return { number: q(3) };
      return { transactions: [{ hash: NEW, from: ETH, nonce: q(0), to: CONTRACT, input: '0xAABB', value: '0x0' }] };
    });
    expect(await evm.replacement(TX, call, { nonce: 0, since: 0 })).toEqual({ kind: 'replaced', hash: NEW });
  });
});

async function sentIn(approval = false) {
  const f = moveSetup();
  if (approval) f.q.approval = { from: ETH, to: `0x${'55'.repeat(20)}`, data: '0xaabb', value: '0x0' };
  await f.c.connect(f.provider); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
  expect(f.c.getSnapshot().record).toMatchObject({ state: 'source', hash: TX, approval });
  return f;
}

describe('the Move screen', () => {
  test('a nonce the node cannot give yet, or a read that fails, changes nothing and is asked again', async () => {
    const f = await sentIn();
    try {
      const nonce = vi.spyOn(f.evm, 'nonce').mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('move.rpc'));
      await f.c.poll(); await f.c.poll();
      expect(f.c.getSnapshot().record!.evmNonce).toBeUndefined(); expect(f.c.getSnapshot().error).toBeNull();
      nonce.mockResolvedValue({ nonce: 7, since: 150 }); await f.c.poll();
      expect(f.c.getSnapshot().record!.evmNonce).toEqual({ nonce: 7, since: 150 });
      vi.spyOn(f.evm, 'replacement').mockResolvedValue({ kind: 'pending' }); await f.c.poll();
      expect(f.c.getSnapshot().record).toMatchObject({ state: 'source', hash: TX }); expect(f.c.getSnapshot().record!.replacement).toBeUndefined();
    } finally { f.c.stop(); }
  });
  test('a sped-up approval is followed; the replacing reference is read by its receipt, not asked about again', async () => {
    const f = await sentIn(true);
    try {
      vi.spyOn(f.evm, 'nonce').mockResolvedValue({ nonce: 7, since: 150 });
      const replacement = vi.spyOn(f.evm, 'replacement').mockResolvedValue({ kind: 'replaced', hash: NEW });
      await f.c.poll(); await f.c.poll(); await f.c.poll();
      expect(f.c.getSnapshot().record).toMatchObject({ state: 'source', hash: NEW, replacement: { original: TX, by: NEW } });
      expect(replacement).toHaveBeenCalledOnce();
      vi.mocked(f.evm.receipt).mockImplementation(async (h) => h === NEW ? {} : null); await f.c.poll();
      expect(f.c.getSnapshot().record).toMatchObject({ state: 'approved', hash: NEW });
    } finally { f.c.stop(); }
  });
  test('the reference entered for a replaced transfer must be the one that used its nonce', async () => {
    const f = await sentIn();
    try {
      const nonce = vi.spyOn(f.evm, 'nonce').mockResolvedValue({ nonce: 7, since: 150 });
      vi.spyOn(f.evm, 'replacement').mockResolvedValue({ kind: 'unknown' });
      await f.c.poll(); await f.c.poll();
      const match = vi.spyOn(f.evm, 'match').mockResolvedValue('found');
      nonce.mockResolvedValueOnce({ nonce: 6, since: 120 });
      expect(await f.c.recoverHash(OLD)).toBe('move.referenceOther');
      nonce.mockResolvedValueOnce(null);
      expect(await f.c.recoverHash(OLD)).toBe('move.referenceOther');
      match.mockResolvedValueOnce('missing');
      expect(await f.c.recoverHash(OLD)).toBe('move.referenceNotFound');
      expect(f.c.getSnapshot().record).toMatchObject({ hash: TX, replacement: { original: TX, by: null } });
      nonce.mockResolvedValueOnce({ nonce: 7, since: 160 });
      expect(await f.c.recoverHash(NEW)).toBeNull(); await flush();
      expect(f.c.getSnapshot().record).toMatchObject({ state: 'source', hash: NEW, entered: true, replacement: { original: TX, by: NEW } });
      vi.mocked(f.evm.sent).mockResolvedValue(COMMITMENT); await f.c.poll();
      expect(f.c.getSnapshot().record).toMatchObject({ state: 'delivery', hash: NEW });
    } finally { f.c.stop(); }
  });
  test('the original reference entered again is asked about again', async () => {
    const f = await sentIn();
    try {
      vi.spyOn(f.evm, 'nonce').mockResolvedValue({ nonce: 7, since: 150 });
      const replacement = vi.spyOn(f.evm, 'replacement').mockResolvedValue({ kind: 'unknown' });
      await f.c.poll(); await f.c.poll();
      vi.spyOn(f.evm, 'match').mockResolvedValue('found');
      expect(await f.c.recoverHash(TX)).toBeNull(); await flush(); await f.c.poll();
      expect(replacement.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(f.c.getSnapshot().record).toMatchObject({ hash: TX, replacement: { original: TX, by: null } });
    } finally { f.c.stop(); }
  });
  test.each([false, true])('a restored cancellation keeps the original reference until checked (approval %s)', async approval => {
    const row = savedMove({ form: { direction: 'in', asset: 'USDT', text: '1', recipient: '' }, sender: ETH, recipient: savedMove().sender,
      evmTx: call, callHex: call.data, commitment: null, approval, state: 'failed', ended: 'cancelled', evmNonce: { nonce: 7, since: 150 }, replacement: { original: TX, by: NEW } });
    const back = parseMovesKeeping(encodeMoves([row]), TESTNET).records[0]!;
    expect(back).toMatchObject({ state: 'source', hash: TX, replacement: { original: TX, by: NEW } }); expect(back.ended).toBeUndefined();
    const f = moveSetup();
    try {
      expect(f.c.importHistory(encodeMoves([row]))).toMatchObject({ added: 1, rejected: 0 });
      const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
      const history = () => <MemoryRouter><MoveHistory svc={svc} c={f.c} records={f.c.getSnapshot().history} /></MemoryRouter>;
      const view = render(history());
      await flush();
      expect(screen.getByText(t('move.state.unchecked'))).toBeTruthy();
      expect(screen.queryByText(t('move.replacedFollowing'))).toBeNull();
      expect(screen.queryByText(t('move.state.cancelled'))).toBeNull();
      vi.spyOn(f.evm, 'replacement').mockResolvedValue({ kind: 'cancelled', hash: NEW });
      expect(await f.c.poll('savedmove')).toBe('complete');
      expect(f.c.getSnapshot().history.find((r) => r.id === 'savedmove')).toMatchObject({ state: 'failed', ended: 'cancelled', hash: TX });
      view.rerender(history());
      expect(screen.getByText(t('move.state.cancelled'))).toBeTruthy();
      expect(screen.queryByText(t('move.replacedFollowing'))).toBeNull();
    } finally { f.c.stop(); }
  });
  test.each([
    { original: TX, by: TX },
    { original: TX, by: null },
    { original: `0x${'aa'.repeat(32)}`, by: `0x${'AA'.repeat(32)}` },
  ])('a finished row needs a distinct replacement to show a new reference: %o', replacement => {
    const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
    const row = savedMove({ form: { direction: 'in', asset: 'USDT', text: '1', recipient: '' }, sender: ETH, recipient: savedMove().sender,
      evmTx: call, callHex: call.data, commitment: null, state: 'approved', approval: true, hash: replacement.by ?? TX, replacement });
    render(<MemoryRouter><MoveHistory svc={svc} c={null} records={[row]} /></MemoryRouter>);
    expect(screen.getByText(t('move.state.approved'))).toBeTruthy();
    expect(screen.queryByText(t('move.replacedFollowing'))).toBeNull();
  });
  test.each([true, false])('a saved permission describes the last check and only points to a usable field (nonce %s)', async known => {
    const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
    const row = savedMove({ form: { direction: 'in', asset: 'USDT', text: '1', recipient: '' }, sender: ETH, recipient: savedMove().sender,
      evmTx: call, callHex: call.data, commitment: null, approval: true, state: 'source', replacement: { original: TX, by: null },
      ...(known ? { evmNonce: { nonce: 7, since: 150 } } : {}) });
    const snapshot = { record: null, unchecked: [row.id] };
    const c = { getSnapshot: () => snapshot, subscribe: () => () => {}, recoverHash: vi.fn(), poll: vi.fn() };
    const history = (active: boolean, record = row) =>
      <MemoryRouter><MoveHistory svc={svc} c={active ? c as never : null} records={[record]} /></MemoryRouter>;
    const view = render(history(true));
    await flush();
    const warning = () => screen.getByText(t(known ? 'move.replacedUnknown' : 'move.referenceUnseen'));
    expect(screen.getByText(t('move.state.unchecked'))).toBeTruthy();
    expect(screen.getByLabelText(t('move.recoverHash'))).toBeTruthy();
    expect(warning().textContent).not.toMatch(/transfer/i);
    expect(warning().textContent).toContain(known ? 'last check showed a transaction from your Ethereum wallet' : 'last check could not find this reference');
    expect(warning().textContent).toContain(known ? 'We could not tell if it was this step or another one' : 'may have sped up, replaced or dropped');
    expect(warning().textContent).toContain('Check the activity in your wallet.');
    expect(warning().textContent).toContain('Do not send again until you have checked.');
    expect(warning().textContent).toContain(known ? 'If you sped up this step, enter its new reference below.'
      : 'Does your wallet show a new reference for this step? If so, enter it below.');
    for (const readOnly of [history(false), history(true, { ...row, route: { ...row.route, contract: ETH } })]) {
      view.rerender(readOnly);
      expect(screen.queryByLabelText(t('move.recoverHash'))).toBeNull();
      expect(warning().textContent).not.toMatch(/enter|below/i);
      expect(warning().textContent).toContain('Do not send again until you have checked.');
    }
  });
  test('an entered reference waiting for a replaced transfer shows the field, not "Use a new reference"', async () => {
    const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
    const r = savedMove({ form: { direction: 'in', asset: 'USDT', text: '1', recipient: '' }, sender: ETH, recipient: savedMove().sender,
      evmTx: call, callHex: call.data, commitment: null, state: 'source', entered: true, evmNonce: { nonce: 7, since: 150 }, replacement: { original: TX, by: null } });
    const snapshot = { record: null, unchecked: [] };
    const c = { getSnapshot: () => snapshot, subscribe: () => () => {}, recoverHash: vi.fn(), poll: vi.fn() };
    render(<MemoryRouter><MoveHistory svc={svc} c={c as never} records={[r]} /></MemoryRouter>);
    await flush();
    expect(screen.getByText(t('move.replacedUnknown')).className).toContain('issue');
    expect(screen.getByLabelText(t('move.recoverHash'))).toBeTruthy();
    expect(screen.queryByRole('button', { name: t('move.changeReference') })).toBeNull();
  });
});

describe('saved shapes', () => {
  const row = savedMove({ form: { direction: 'in', asset: 'USDT', text: '1', recipient: '' }, sender: ETH, recipient: savedMove().sender,
    evmTx: call, callHex: call.data, commitment: null, state: 'source' });
  const parse = (r: unknown) => parseMovesKeeping(encodeMoves([r as never]), TESTNET, true);
  test.each([
    ['a replacement that names neither the saved reference', { replacement: { original: OLD, by: NEW } }],
    ['a replacement on a move out', { ...savedMove(), replacement: { original: TX, by: null } }],
    ['a replacement that is not an object', { replacement: TX }],
    ['a replacement with no original', { replacement: { by: null } }],
    ['a cancelled move whose taker is not known', { state: 'failed', ended: 'cancelled', replacement: { original: TX, by: null } }],
    ['a cancelled move that follows the replacing reference', { state: 'failed', ended: 'cancelled', hash: NEW, replacement: { original: TX, by: NEW } }],
    ['another ending', { state: 'failed', ended: 'lost' }],
  ])('%s is not readable', (_n, patch) => {
    expect(parse({ ...row, ...patch }).rejected).toBe(1);
  });
  test('a sped-up move keeps both references; a move never sent may still end as never sent', () => {
    expect(parse({ ...row, hash: NEW, replacement: { original: TX, by: NEW } }).records[0]).toMatchObject({ hash: NEW, replacement: { original: TX, by: NEW } });
    expect(parse({ ...row, state: 'failed', ended: 'notSent' }).records[0]).toMatchObject({ ended: 'notSent' });
  });
});
