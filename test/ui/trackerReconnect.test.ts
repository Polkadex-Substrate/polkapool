// Audit MON-7: a dropped socket must not orphan the live tracker. When the
// connection goes, the transaction in flight is told ('disconnected'); when it
// comes back, and every few blocks after that while the outcome is unknown,
// the transaction is settled by hash, including a conclusive not-found.
import { expect, test, vi } from 'vitest';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { SwapController } from '../../src/features/swap/controller.ts';
import { PoolController } from '../../src/features/pool/controller.ts';
import { SETTLE_EVERY_BLOCKS, txStep } from '../../src/core/lifecycle/txMachine.ts';
import { fakeSession, flush, manualTimers, memoryStorage, TX_HASH } from '../helpers/fakeSession.ts';
import type { VerifyResult } from '../../src/chain/verifyTx.ts';

const hash = (b: Uint8Array) => blake2AsU8a(b, 512), ALICE = encodeSs58(new Uint8Array(32).fill(7), hash);
async function setup(kind: 'swap' | 'pool') {
  const f = fakeSession(), timers = manualTimers(), storage = memoryStorage(), activity = new ActivityStore(storage, TESTNET.id);
  const deps = { session: f.session, net: TESTNET, hash, activity, storage, ...timers, statusAllows: () => true, statusAllowsAdd: () => true,
    configOk: true, approvalsAllowed: true, now: () => 1000, randomId: () => 'abcd1234', appCommit: 'abc' };
  const ctl = kind === 'swap' ? new SwapController(deps) : new PoolController(deps);
  ctl.start(); f.emitHead(10); ctl.setAccount({ address: ALICE, signer: {} }); await flush();
  if (ctl instanceof SwapController) { ctl.setText('10'); timers.runAll(); } else ctl.setAddText('PDEX', '10');
  await flush();
  ctl.openReview(); await ctl.confirm(); expect(f.sent).toHaveLength(1);
  const h = f.sent[0]!.h;
  h.onSentBlock?.(10); h.onTxHash?.(TX_HASH);
  return { f, ctl, activity, h };
}
const found = (p: Partial<VerifyResult> = {}) => ({ found: true, blockHash: TX_HASH, blockNumber: 11, finalized: true,
  outcome: { ok: true }, swap: null, liquidity: null, feePaid: null, ...p }) as VerifyResult;

test('the reducer: a link loss after sending is "may still go through", never failed', () => {
  expect(txStep({ name: 'broadcast' }, { type: 'disconnected' })).toEqual({ name: 'unconfirmed', note: 'sendUnknown' });
  expect(txStep({ name: 'unconfirmed', blockHash: '0x1', note: 'failedInBlock' }, { type: 'disconnected' }).ignored).toBe(true);
});

for (const kind of ['swap', 'pool'] as const) {
  test(`${kind}: sent, then the socket drops: the tracker says so; on reconnect it is settled by hash with no further status`, async () => {
    const { f, ctl, activity, h } = await setup(kind);
    try {
      const verify = vi.spyOn(f.session, 'verify').mockRejectedValue(new Error('offline'));
      h.emit({ type: 'pool', status: 'Broadcast' });
      f.setState('reconnecting'); await flush();
      expect(ctl.getSnapshot().tx?.state).toMatchObject({ name: 'unconfirmed', note: 'sendUnknown' });
      expect(activity.getSnapshot()[0]!.state).toBe('unconfirmed');
      verify.mockResolvedValue(found());
      f.setState('connected'); await flush();
      expect(verify.mock.lastCall!.slice(0, 2)).toEqual([TX_HASH, 10]);
      // A swap asks for its own SwapExecuted by the plan's exact side (audit MON-17).
      if (kind === 'swap') expect(verify.mock.lastCall![2]).toMatchObject({ kind: 'exactIn' });
      expect(ctl.getSnapshot().tx?.state.name).toBe('finalized');
      expect(activity.getSnapshot()[0]!.state).toBe('finalized');
    } finally { ctl.stop(); }
  });
  test(`${kind}: included, then the socket drops: unconfirmed, then finalized by hash on reconnect`, async () => {
    const { f, ctl, h } = await setup(kind);
    try {
      const verify = vi.spyOn(f.session, 'verify').mockResolvedValue(found());
      h.emit({ type: 'inBlock', blockHash: TX_HASH, outcome: { ok: true } }); await flush();
      f.setState('offline'); await flush();
      expect(ctl.getSnapshot().tx?.state.name).toBe('unconfirmed');
      f.setState('connected'); await flush();
      expect(verify).toHaveBeenCalled();
      expect(ctl.getSnapshot().tx?.state.name).toBe('finalized');
    } finally { ctl.stop(); }
  });
  test(`${kind}: a conclusive not-found after the era ends it as dropped; an open window is checked again every few blocks`, async () => {
    const { f, ctl, h } = await setup(kind);
    try {
      const verify = vi.spyOn(f.session, 'verify').mockResolvedValue({ found: false, eraExpired: false, scannedTo: 12 });
      h.emit({ type: 'pool', status: 'Broadcast' });
      f.setState('reconnecting'); f.setState('connected'); await flush();
      const calls = verify.mock.calls.length;
      expect(calls).toBeGreaterThan(0);
      expect(ctl.getSnapshot().tx?.state.name).toBe('unconfirmed');
      f.emitHead(11); await flush();
      expect(verify.mock.calls.length).toBe(calls);
      verify.mockResolvedValue({ found: false, eraExpired: true, scannedTo: 75 });
      f.emitHead(11 + SETTLE_EVERY_BLOCKS); await flush();
      expect(verify.mock.calls.length).toBe(calls + 1);
      expect(ctl.getSnapshot().tx?.state).toMatchObject({ name: 'dropped', failure: { code: 'era.Expired' } });
      // Nothing is read again once it is final.
      f.emitHead(11 + 3 * SETTLE_EVERY_BLOCKS); await flush();
      expect(verify.mock.calls.length).toBe(calls + 1);
    } finally { ctl.stop(); }
  });
  test(`${kind}: a pool Dropped is checked on later heads until a by-hash find settles it`, async () => {
    const { f, ctl, h } = await setup(kind);
    try {
      const verify = vi.spyOn(f.session, 'verify').mockResolvedValue({ found: false, eraExpired: false, scannedTo: 12 });
      h.emit({ type: 'pool', status: 'Broadcast' }); h.emit({ type: 'pool', status: 'Dropped' }); await flush();
      expect(ctl.getSnapshot().tx?.state).toMatchObject({ name: 'unconfirmed', note: 'sendUnknown' });
      verify.mockResolvedValue(found());
      f.emitHead(10 + SETTLE_EVERY_BLOCKS + 1); await flush();
      expect(ctl.getSnapshot().tx?.state.name).toBe('finalized');
    } finally { ctl.stop(); }
  });
  test(`${kind}: nothing in flight, or a finished transaction: a link loss changes nothing and reads nothing`, async () => {
    const { f, ctl, h } = await setup(kind);
    try {
      const verify = vi.spyOn(f.session, 'verify');
      h.emit({ type: 'finalized', blockHash: TX_HASH, outcome: { ok: true } }); await flush();
      f.setState('reconnecting'); f.setState('connected'); f.emitHead(100); await flush();
      expect(verify).not.toHaveBeenCalled();
      expect(ctl.getSnapshot().tx?.state.name).toBe('finalized');
    } finally { ctl.stop(); }
  });
}

for (const kind of ['swap', 'pool'] as const) {
  test(`${kind}: a move between two states that are not connected neither tells nor reads`, async () => {
    const { f, ctl, h } = await setup(kind);
    try {
      h.emit({ type: 'pool', status: 'Broadcast' });
      const verify = vi.spyOn(f.session, 'verify');
      f.setState('connecting'); await flush();
      const calls = verify.mock.calls.length;
      f.setState('offline'); await flush();
      expect(verify.mock.calls.length).toBe(calls);
      expect(ctl.getSnapshot().tx?.state).toMatchObject({ name: 'unconfirmed', note: 'sendUnknown' });
    } finally { ctl.stop(); }
  });
  test(`${kind}: a late conclusive not-found never changes a transaction that finished meanwhile`, async () => {
    const { f, ctl, h } = await setup(kind);
    try {
      let resolve!: (v: VerifyResult) => void;
      vi.spyOn(f.session, 'verify').mockImplementation(() => new Promise((r) => { resolve = r; }));
      h.emit({ type: 'pool', status: 'Broadcast' });
      f.setState('reconnecting'); f.setState('connected'); await flush();
      h.emit({ type: 'finalized', blockHash: TX_HASH, outcome: { ok: true } });
      resolve({ found: false, eraExpired: true, scannedTo: 75 }); await flush();
      expect(ctl.getSnapshot().tx?.state.name).toBe('finalized');
      expect(ctl.getSnapshot().tx?.record.legs[0].error).toBeUndefined();
    } finally { ctl.stop(); }
  });
}
