import { expect, test, vi } from 'vitest';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { SwapController } from '../../src/features/swap/controller.ts';
import { PoolController } from '../../src/features/pool/controller.ts';
import { fakeSession, flush, manualTimers, memoryStorage, TX_HASH } from '../helpers/fakeSession.ts';
import type { VerifyResult } from '../../src/chain/verifyTx.ts';

const hash = (b: Uint8Array) => blake2AsU8a(b, 512), ALICE = encodeSs58(new Uint8Array(32).fill(7), hash);
async function setup(kind: 'swap' | 'pool', send = true) {
  const f = fakeSession(), timers = manualTimers(), storage = memoryStorage(), activity = new ActivityStore(storage, TESTNET.id), clock = { now: 1000 };
  const deps = { session: f.session, net: TESTNET, hash, activity, storage, ...timers, statusAllows: () => true, statusAllowsAdd: () => true,
    configOk: true, approvalsAllowed: true, now: () => clock.now, randomId: () => 'abcd1234', appCommit: 'abc' };
  const ctl = kind === 'swap' ? new SwapController(deps) : new PoolController(deps);
  ctl.start(); f.emitHead(10); ctl.setAccount({ address: ALICE, signer: {} }); await flush();
  if (ctl instanceof SwapController) { ctl.setText('10'); timers.runAll(); } else ctl.setAddText('PDEX', '10');
  await flush();
  if (send) { ctl.openReview(); await ctl.confirm(); expect(f.sent).toHaveLength(1); }
  return { f, ctl, activity, h: f.sent[0]?.h!, clock };
}
const found = (p: Record<string, unknown> = {}) => ({ found: true, blockHash: TX_HASH, blockNumber: 11, finalized: true,
  outcome: { ok: true }, swap: null, liquidity: null, feePaid: null, ...p }) as VerifyResult;
test('a pool transaction with missing hashes waits; duplicate checks share the pending verification', async () => {
  const { f, ctl, h } = await setup('pool'); let resolve!: (v: VerifyResult) => void;
  const verify = vi.spyOn(f.session, 'verify').mockImplementation(() => new Promise((r) => { resolve = r; }));
  try {
    h.emit({ type: 'inBlock', blockHash: TX_HASH, outcome: { ok: null, reason: 'noEvents' } }); expect(verify).not.toHaveBeenCalled();
    h.onTxHash?.(TX_HASH); expect(verify).not.toHaveBeenCalled(); h.onSentBlock?.(10); expect(verify).toHaveBeenCalledOnce();
    h.emit({ type: 'disconnected' }); expect(verify).toHaveBeenCalledOnce(); resolve({ found: false, eraExpired: false, scannedTo: 11 }); await flush();
    expect(ctl.getSnapshot().tx?.state.name).toBe('unconfirmed');
  } finally { ctl.stop(); }
});
test.each(['error', 'no-block', 'no-pool'] as const)('a successful deposit tolerates a post-transaction position read with %s', async (mode) => {
  const { f, ctl, h } = await setup('pool');
  try {
    if (mode === 'error') vi.spyOn(f.session, 'poolState').mockRejectedValue(new Error('unavailable'));
    if (mode === 'no-pool') vi.spyOn(f.session, 'poolState').mockResolvedValue({ reserves: 'none', lpSupply: null, held: null });
    h.emit({ type: 'inBlock', blockHash: mode === 'no-block' ? '' : TX_HASH, outcome: { ok: true } }); await flush();
    expect((ctl as PoolController).getSnapshot().tx?.after).toBeNull(); expect(ctl.getSnapshot().tx?.state.name).toBe('inBlock');
  } finally { ctl.stop(); }
});
for (const kind of ['swap', 'pool'] as const) {
  test(`${kind}: a separate background cross-check cannot stall a fresh review`, async () => {
    const { f, ctl, clock } = await setup(kind, false);
    let release!: () => void;
    const original = f.session.crossCheck;
    vi.spyOn(f.session, 'crossCheck').mockImplementationOnce(async () => {
      await new Promise<void>(resolve => { release = resolve; }); return original();
    });
    try {
      clock.now = 8000; f.emitHead(12); ctl.openReview(); await flush();
      expect(ctl.getSnapshot().review).not.toBeNull();
      expect(f.sent).toHaveLength(0);
    } finally { release(); ctl.stop(); }
  });
  test(`${kind}: a cancelled review awaiting cross-check cannot send after a newer review opens`, async () => {
    const { f, ctl, clock } = await setup(kind, false);
    try {
      const original = f.session.crossCheck; let release!: () => void;
      const check = vi.spyOn(f.session, 'crossCheck').mockImplementationOnce(async () => {
        await new Promise<void>((r) => { release = r; }); return original();
      });
      clock.now = 8000; f.emitHead(11); await flush(); f.emitHead(12); await flush();
      ctl.openReview(); const first = ctl.confirm(); await flush();
      ctl.cancelReview(); ctl.openReview(); const second = ctl.confirm(); await flush();
      release(); await Promise.all([first, second]); expect(check.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(f.sent).toHaveLength(1);
    } finally { ctl.stop(); }
  });
  test(`${kind}: self-check responses after shutdown cannot republish runtime state`, async () => {
    const { f, ctl } = await setup(kind, false); let release!: (problems: string[]) => void;
    vi.spyOn(f.session, 'selfCheck').mockImplementationOnce(() => new Promise((r) => { release = r; }));
    f.upgrade(); ctl.stop(); const before = ctl.getSnapshot().selfCheckProblems; release(['stale']); await flush();
    expect(ctl.getSnapshot().selfCheckProblems).toBe(before);
  });
  test.each(['error', 'missing', 'unknown', 'failed', 'no-event', 'wrong-pair'] as const)(`${kind}: hash recovery handles %s without inventing amounts`, async (result) => {
    const { f, ctl, h, activity } = await setup(kind);
    try {
      vi.spyOn(f.session, 'verify').mockImplementation(async () => {
        if (result === 'error') throw new Error('offline');
        if (result === 'missing') return { found: false, eraExpired: false, scannedTo: 11 };
        return found(result === 'unknown' ? { outcome: { ok: null, reason: 'noEvents' } }
          : result === 'failed' ? { outcome: { ok: false, failure: { code: 'pool.Other' } } }
          : result === 'wrong-pair' ? { swap: { amountIn: 1n, amountOut: 2n, pathFirst: 'Native', pathLast: { WithId: '999' } },
            liquidity: { kind: 'added', amount1: 1n, amount2: 2n, shares: 1n, pool: ['Native', { WithId: '999' }], lpToken: '256008' } } : {});
      });
      h.onTxHash?.('bad'); expect(ctl.getSnapshot().tx?.record.legs[0].txHash).toBeUndefined();
      h.onTxHash?.(TX_HASH); h.onSentBlock?.(10);
      h.emit({ type: 'inBlock', blockHash: TX_HASH, outcome: { ok: null, reason: 'noEvents' } }); await flush();
      expect(ctl.getSnapshot().tx?.state.name).toBe(result === 'failed' ? 'failed' : ['no-event', 'wrong-pair'].includes(result) ? 'finalized' : 'unconfirmed');
      expect(activity.getSnapshot()[0]?.amounts.outActual).toBeUndefined(); expect(activity.getSnapshot()[0]?.amounts.pdexActual).toBeUndefined();
      expect(activity.writable()).toBe(true); expect(f.sent).toHaveLength(1);
    } finally { ctl.stop(); }
  });
  test.each(['reset', 'stop'] as const)(`${kind}: late verification after %s cannot revive a transaction`, async (action) => {
    const { f, ctl, h } = await setup(kind); let resolve!: (v: VerifyResult) => void;
    try {
      vi.spyOn(f.session, 'verify').mockImplementation(() => new Promise((r) => { resolve = r; }));
      h.onSentBlock?.(10); h.onTxHash?.(TX_HASH); h.emit({ type: 'inBlock', blockHash: TX_HASH, outcome: { ok: null, reason: 'noEvents' } });
      if (action === 'reset') ctl.resetTx(); else ctl.stop();
      resolve(found()); await flush();
      if (action === 'reset') { expect(ctl.getSnapshot().tx).toBeNull(); h.onTxHash?.(TX_HASH); expect(ctl.getSnapshot().tx).toBeNull(); }
      else expect(ctl.getSnapshot().tx?.state.name).toBe('unconfirmed');
    } finally { ctl.stop(); }
  });
}
