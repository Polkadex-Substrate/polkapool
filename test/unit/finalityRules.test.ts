// Audit MON-5 and MON-6: a pool "Dropped" (or "Usurped") status and a failure
// seen in a block that is not final prove nothing. Neither is terminal: the
// state says the outcome is not known yet, and only finality, the era rule or
// a by-hash find settles it.
import { describe, expect, test } from 'vitest';
import { isTerminal, replay, txStep, type TxEvent, type TxState } from '../../src/core/lifecycle/txMachine.ts';
import { txLine, txSucceeded } from '../../src/core/swap/txView.ts';
import { submit, type ResultLike } from '../../src/chain/submit.ts';
import { validRecord } from '../../src/core/activity/activity.ts';
import { t } from '../../src/copy/en.ts';

const OK = { ok: true } as const;
const FAIL = { ok: false, failure: { code: 'assetConversion.ProvidedMinimumNotSufficientForSwap' } } as const;
const sent: TxEvent[] = [{ type: 'openWallet' }, { type: 'pool', status: 'Ready' }, { type: 'pool', status: 'Broadcast' }];

describe('MON-5: a pool Dropped or Usurped status is not "nothing happened"', () => {
  test.each(['Dropped', 'Usurped'] as const)('%s after sending is unknown, not terminal, with the spent-unknown wording', (st) => {
    const s = replay([...sent, { type: 'pool', status: st }]);
    expect(s).toEqual({ name: 'unconfirmed', note: 'sendUnknown' });
    expect(isTerminal(s)).toBe(false);
    const line = txLine(s, false);
    expect(line.copyKey).toBe('tx.sendUnknown');
    expect(line.copyKey).not.toBe('err.dropped.main');
    expect(line.terminal).toBe(false);
  });
  test('a by-hash find settles it: finalized with success, or failed with its code', () => {
    const s = replay([...sent, { type: 'pool', status: 'Dropped' }]);
    expect(txStep(s, { type: 'recheck', result: { found: true, finalized: true, blockHash: '0x5', outcome: OK } })).toEqual({ name: 'finalized', blockHash: '0x5' });
    expect(txStep(s, { type: 'recheck', result: { found: true, finalized: true, blockHash: '0x5', outcome: FAIL } }).name).toBe('failed');
  });
  test('only a conclusive not-found after the era says it never landed', () => {
    const s = replay([...sent, { type: 'pool', status: 'Dropped' }]);
    expect(txStep(s, { type: 'recheck', result: { found: false, eraExpired: false } }).ignored).toBe(true);
    expect(txStep(s, { type: 'recheck', result: { found: false, eraExpired: true } })).toEqual({ name: 'dropped', failure: { code: 'era.Expired' } });
    // The live head rule alone is not enough once this node has let it go: another node may hold it.
    expect(txStep(s, { type: 'eraExpired' }).ignored).toBe(true);
  });
  test('it can still be seen included afterwards', () => {
    const s = replay([...sent, { type: 'pool', status: 'Dropped' }, { type: 'inBlock', blockHash: '0x6', outcome: OK }, { type: 'finalized', blockHash: '0x6', outcome: OK }]);
    expect(s).toEqual({ name: 'finalized', blockHash: '0x6' });
  });
});

describe('MON-6: a failure seen in a block that is not final is not terminal', () => {
  test('InBlock with a failure waits for finality, with its own wording', () => {
    const s = replay([...sent, { type: 'inBlock', blockHash: '0xa', outcome: FAIL }]);
    expect(s).toEqual({ name: 'unconfirmed', blockHash: '0xa', note: 'failedInBlock' });
    expect(isTerminal(s)).toBe(false);
    expect(txSucceeded(s)).toBe(false);
    const line = txLine(s, false);
    expect(line).toEqual({ copyKey: 'tx.failedInBlock', secondKey: 'tx.failedInBlockSecond', tone: 'neutral', terminal: false, error: null });
    expect(t('tx.failedInBlock')).not.toBe('tx.failedInBlock');
    expect(t('tx.failedInBlockSecond')).not.toBe('tx.failedInBlockSecond');
  });
  test('retracted, then included again with success on the winning fork: finalized', () => {
    const s = replay([...sent,
      { type: 'inBlock', blockHash: '0xa', outcome: FAIL }, { type: 'pool', status: 'Retracted' },
      { type: 'inBlock', blockHash: '0xb', outcome: OK }, { type: 'finalized', blockHash: '0xb', outcome: OK }]);
    expect(s).toEqual({ name: 'finalized', blockHash: '0xb' });
  });
  test('only a failure in a final block is terminal', () => {
    const s = replay([...sent, { type: 'inBlock', blockHash: '0xa', outcome: FAIL }, { type: 'finalized', blockHash: '0xa', outcome: FAIL }]);
    expect(s).toEqual({ name: 'failed', blockHash: '0xa', failure: FAIL.failure });
  });
  test('a failure reported with no block hash keeps no block hash', () => {
    expect(replay([...sent, { type: 'inBlock', blockHash: '', outcome: FAIL }])).toEqual({ name: 'unconfirmed', note: 'failedInBlock' });
  });
  test('a by-hash find in a block that is not final is not terminal either', () => {
    const s: TxState = { name: 'broadcast' };
    expect(txStep(s, { type: 'recheck', result: { found: true, finalized: false, blockHash: '0x7', outcome: FAIL } })).toEqual({ name: 'unconfirmed', blockHash: '0x7', note: 'failedInBlock' });
  });
  test('a saved record with the new note is readable', () => {
    const r = { v: 1, id: 'abcd1234', network: 'polkadex-testnet', account: '5'.repeat(48), kind: 'swap', createdMs: 1, updatedMs: 1, state: 'unconfirmed',
      legs: [{ chain: 'polkadex', kind: 'swap', state: 'unconfirmed', note: 'failedInBlock' }], amounts: {}, pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' },
      appCommit: 'abc', supportCode: '0xabcd1234' };
    expect(validRecord(r)?.legs[0].note).toBe('failedInBlock');
  });
});

// The fake extrinsic: statuses are delivered one by one by the test.
const registry = {
  metadata: { extrinsic: { transactionExtensions: [] } },
  findMetaError: () => ({ section: 'assetConversion', name: 'ProvidedMinimumNotSufficientForSwap' }),
};
const ev = (section: string, method: string, data: unknown[] = []) => ({ event: { section, method, data } });
const status = (type: string, hash = '0xbl') => ({ type, isInBlock: type === 'InBlock', isFinalized: type === 'Finalized', asInBlock: { toHex: () => hash }, asFinalized: { toHex: () => hash } });
const c = (v: bigint) => ({ toString: () => String(v) });
const failed = [ev('system', 'ExtrinsicFailed', [{ isModule: true, asModule: { index: 46, error: 17 } }])];
const ok = [ev('assetConversion', 'SwapExecuted', ['who', 'to', c(10n), c(20n), []]), ev('system', 'ExtrinsicSuccess')];

function live() {
  let cb: ((r: ResultLike) => void) | null = null, unsubscribed = false, headCb: ((n: number) => void) | null = null;
  const events: TxEvent[] = [], included: Array<{ blockHash: string; finalized: boolean; n: number }> = [];
  const tx = { async signAndSend(_a: string, _o: Record<string, unknown>, f: (r: ResultLike) => void) { cb = f; return () => { unsubscribed = true; }; } };
  const h = submit(tx, { address: 'es1', signer: {} }, registry, { feeAsset: null, mortalityBlocks: 64 }, (e) => events.push(e), {
    currentHead: async () => 100,
    subscribeHeads: async (f) => { headCb = f; return () => { headCb = null; }; },
    onIncluded: (i) => included.push({ blockHash: i.blockHash, finalized: i.finalized, n: i.events.length }),
  });
  return { h, events, included, push: (r: ResultLike) => cb!(r), head: (n: number) => headCb?.(n), unsubscribed: () => unsubscribed, watching: () => headCb !== null };
}

describe('submit keeps watching until a final answer', () => {
  test('InBlock(fail), Retracted, InBlock(success), Finalized(success): finalized with the executed amounts', async () => {
    const w = live(); await w.h.done;
    w.push({ status: status('Ready'), events: [] });
    w.push({ status: status('InBlock', '0xa'), events: failed });
    expect(w.unsubscribed()).toBe(false);
    w.push({ status: status('Retracted', '0xa'), events: [] });
    w.push({ status: status('InBlock', '0xb'), events: ok });
    w.push({ status: status('Finalized', '0xb'), events: ok });
    expect(replay(w.events)).toEqual({ name: 'finalized', blockHash: '0xb' });
    expect(w.included.at(-1)).toEqual({ blockHash: '0xb', finalized: true, n: 2 });
    expect(w.unsubscribed()).toBe(true);
  });
  test.each(['Dropped', 'Usurped'])('%s keeps the head watch; the era passing alone does not call it dropped', async (st) => {
    const w = live(); await w.h.done; await new Promise((r) => setTimeout(r, 0));
    w.push({ status: status('Ready'), events: [] });
    w.push({ status: status(st), events: [] });
    expect(replay(w.events)).toEqual({ name: 'unconfirmed', note: 'sendUnknown' });
    expect(w.watching()).toBe(true);
    w.head(165);
    expect(w.events.at(-1)).toEqual({ type: 'eraExpired' });
    expect(replay(w.events)).toMatchObject({ name: 'unconfirmed', note: 'sendUnknown' });
  });
});
