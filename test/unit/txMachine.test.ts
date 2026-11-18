import { describe, expect, test } from 'vitest';
import { initialTx, isTerminal, replay, txStep, TERMINAL_STATES, type TxEvent, type TxState } from '../../src/core/lifecycle/txMachine.ts';

const OK = { ok: true } as const;
const FAIL = { ok: false, failure: { code: 'assetConversion.ProvidedMinimumNotSufficientForSwap' } } as const;
const at = (name: TxState['name'], extra: Partial<TxState> = {}): TxState => ({ name, ...extra });

describe('txMachine happy path (LLD 3.9)', () => {
  test('built -> signing -> broadcast -> inBlock -> finalized', () => {
    const s = replay([
      { type: 'openWallet' },
      { type: 'pool', status: 'Ready' },
      { type: 'pool', status: 'Broadcast' },
      { type: 'inBlock', blockHash: '0xaa', outcome: OK },
      { type: 'finalized', blockHash: '0xaa', outcome: OK },
    ]);
    expect(s).toEqual({ name: 'finalized', blockHash: '0xaa' });
    expect(isTerminal(s)).toBe(true);
  });
  test('Future counts as broadcast; Finalized can arrive without a seen InBlock', () => {
    expect(replay([{ type: 'openWallet' }, { type: 'pool', status: 'Future' }]).name).toBe('broadcast');
    expect(replay([{ type: 'openWallet' }, { type: 'pool', status: 'Ready' }, { type: 'finalized', blockHash: '0xbb', outcome: OK }]).name).toBe('finalized');
  });
});

describe('failures are decided from events, not inclusion', () => {
  test('ExtrinsicFailed at InBlock waits for finality; at Finalized it is failed with the code (audit MON-6)', () => {
    const s = replay([{ type: 'openWallet' }, { type: 'pool', status: 'Ready' }, { type: 'inBlock', blockHash: '0xcc', outcome: FAIL }]);
    expect(s).toEqual({ name: 'unconfirmed', blockHash: '0xcc', note: 'failedInBlock' });
    expect(txStep(s, { type: 'finalized', blockHash: '0xcc', outcome: FAIL })).toEqual({ name: 'failed', blockHash: '0xcc', failure: FAIL.failure });
  });
  test('a failure seen only at Finalized is still failed', () => {
    expect(replay([{ type: 'openWallet' }, { type: 'pool', status: 'Ready' }, { type: 'inBlock', blockHash: '0x1', outcome: OK }, { type: 'finalized', blockHash: '0x1', outcome: FAIL }]).name).toBe('failed');
  });
  test('wallet rejection, build throw, pool Invalid', () => {
    expect(replay([{ type: 'openWallet' }, { type: 'walletRejected' }]).name).toBe('rejected');
    expect(replay([{ type: 'thrown', failure: { code: 'pool.Other' } }])).toEqual({ name: 'failed', failure: { code: 'pool.Other' } });
    expect(replay([{ type: 'openWallet' }, { type: 'thrown', failure: { code: 'pool.Payment' } }]).failure?.code).toBe('pool.Payment');
    expect(replay([{ type: 'openWallet' }, { type: 'pool', status: 'Invalid', detail: 'Payment' }])).toEqual({ name: 'invalid', failure: { code: 'pool.Invalid', detail: 'Payment' } });
    expect(replay([{ type: 'openWallet' }, { type: 'pool', status: 'Invalid' }])).toEqual({ name: 'invalid', failure: { code: 'pool.Invalid' } });
  });
});

describe('reorgs, drops, link loss', () => {
  test('Retracted after InBlock goes back to broadcast, then lands again', () => {
    const s1 = replay([{ type: 'openWallet' }, { type: 'pool', status: 'Ready' }, { type: 'inBlock', blockHash: '0x1', outcome: OK }, { type: 'pool', status: 'Retracted' }]);
    expect(s1.name).toBe('broadcast');
    expect(txStep(s1, { type: 'inBlock', blockHash: '0x2', outcome: OK })).toEqual({ name: 'inBlock', blockHash: '0x2' });
  });
  test('Dropped or Usurped before inclusion is unknown (audit MON-5)', () => {
    expect(replay([{ type: 'openWallet' }, { type: 'pool', status: 'Ready' }, { type: 'pool', status: 'Dropped' }])).toEqual({ name: 'unconfirmed', note: 'sendUnknown' });
    expect(replay([{ type: 'openWallet' }, { type: 'pool', status: 'Usurped' }])).toEqual({ name: 'unconfirmed', note: 'sendUnknown' });
  });
  test('the best head past the window settles nothing: unknown, then the finalized by-hash rule decides (audit MON-14)', () => {
    const expired = replay([{ type: 'openWallet' }, { type: 'pool', status: 'Ready' }, { type: 'eraExpired' }]);
    expect(expired).toEqual({ name: 'unconfirmed', note: 'expiryCheck' });
    // A reorganisation at the end of the window to a fork that holds it: found, final.
    expect(txStep(expired, { type: 'recheck', result: { found: true, finalized: true, blockHash: '0x7', outcome: OK } })).toEqual({ name: 'finalized', blockHash: '0x7' });
    // In no final block of its window: only then nothing happened.
    expect(txStep(expired, { type: 'recheck', result: { found: false, eraExpired: true } })).toEqual({ name: 'dropped', failure: { code: 'era.Expired' } });
    expect(txStep(expired, { type: 'recheck', result: { found: false, eraExpired: false } }).name).toBe('unconfirmed');
  });
  test('after a clean InBlock: link loss, FinalityTimeout or Dropped mean unconfirmed, never failed', () => {
    const inBlock = at('inBlock', { blockHash: '0x9' });
    expect(txStep(inBlock, { type: 'disconnected' })).toEqual({ name: 'unconfirmed', blockHash: '0x9' });
    expect(txStep(inBlock, { type: 'pool', status: 'FinalityTimeout' })).toEqual({ name: 'unconfirmed', blockHash: '0x9' });
    expect(txStep(inBlock, { type: 'pool', status: 'Dropped' })).toEqual({ name: 'unconfirmed', blockHash: '0x9' });
    expect(txStep(at('inBlock'), { type: 'disconnected' })).toEqual({ name: 'unconfirmed' });
    expect(txStep(at('inBlock'), { type: 'pool', status: 'FinalityTimeout' })).toEqual({ name: 'unconfirmed' });
    expect(txStep(at('inBlock'), { type: 'pool', status: 'Usurped' })).toEqual({ name: 'unconfirmed' });
  });
  test('unconfirmed resolves on Finalized or on re-check', () => {
    expect(txStep(at('unconfirmed', { blockHash: '0x9' }), { type: 'finalized', blockHash: '0x9', outcome: OK }).name).toBe('finalized');
    expect(txStep(at('unconfirmed'), { type: 'recheck', result: { found: true, finalized: true, blockHash: '0x9', outcome: OK } }).name).toBe('finalized');
    expect(txStep(at('unconfirmed'), { type: 'inBlock', blockHash: '0x9', outcome: OK }).name).toBe('inBlock');
  });
  test('an included transaction whose events could not be read is unconfirmed (outcome unknown), settled by re-check', () => {
    const UNKNOWN = { ok: null, reason: 'noEvents' } as const;
    const s1 = replay([{ type: 'openWallet' }, { type: 'pool', status: 'Ready' }, { type: 'inBlock', blockHash: '0x5', outcome: UNKNOWN }]);
    expect(s1).toEqual({ name: 'unconfirmed', blockHash: '0x5', note: 'outcomeUnknown' });
    expect(isTerminal(s1)).toBe(false);
    expect(txStep(at('broadcast'), { type: 'inBlock', blockHash: '', outcome: { ok: null, reason: 'noEvents' } })).toEqual({ name: 'unconfirmed', note: 'outcomeUnknown' });
    const s2 = txStep(s1, { type: 'finalized', blockHash: '0x5', outcome: { ok: null, reason: 'internalError' } });
    expect(s2).toEqual({ name: 'unconfirmed', blockHash: '0x5', note: 'outcomeUnknown' });
    expect(txStep(s2, { type: 'recheck', result: { found: true, finalized: true, blockHash: '0x5', outcome: OK } })).toEqual({ name: 'finalized', blockHash: '0x5' });
    expect(txStep(s2, { type: 'recheck', result: { found: true, finalized: true, blockHash: '0x5', outcome: FAIL } }).name).toBe('failed');
    // In none of the readable, final blocks of its window: its block was reorganised away (audit MON-13).
    expect(txStep(s2, { type: 'recheck', result: { found: false, eraExpired: true } })).toEqual({ name: 'dropped', failure: { code: 'era.Removed' } });
    expect(txStep(s2, { type: 'recheck', result: { found: false, eraExpired: false } })).toMatchObject({ name: 'unconfirmed', note: 'outcomeUnknown', ignored: true });
  });
  test('reload resume: re-check finds it failed, finds it in a block, or finds nothing past the era', () => {
    expect(txStep(at('broadcast'), { type: 'recheck', result: { found: true, finalized: false, blockHash: '0x7', outcome: FAIL } })).toEqual({ name: 'unconfirmed', blockHash: '0x7', note: 'failedInBlock' });
    expect(txStep(at('broadcast'), { type: 'recheck', result: { found: true, finalized: true, blockHash: '0x7', outcome: FAIL } }).name).toBe('failed');
    expect(txStep(at('broadcast'), { type: 'recheck', result: { found: true, finalized: false, blockHash: '0x7', outcome: OK } }).name).toBe('inBlock');
    expect(txStep(at('broadcast'), { type: 'recheck', result: { found: false, eraExpired: true } }).name).toBe('dropped');
    expect(txStep(at('broadcast'), { type: 'recheck', result: { found: false, eraExpired: false } })).toEqual({ name: 'broadcast', ignored: true });
    expect(txStep(at('inBlock'), { type: 'recheck', result: { found: false, eraExpired: true } })).toEqual({ name: 'dropped', failure: { code: 'era.Removed' } });
    expect(txStep(at('inBlock'), { type: 'recheck', result: { found: false, eraExpired: false } })).toEqual({ name: 'inBlock', ignored: true });
  });
});

describe('events that do not apply are ignored, terminal states never move', () => {
  const all: TxEvent[] = [
    { type: 'openWallet' }, { type: 'walletRejected' }, { type: 'thrown', failure: { code: 'x' } },
    { type: 'pool', status: 'Ready' }, { type: 'pool', status: 'Retracted' }, { type: 'pool', status: 'Invalid' },
    { type: 'pool', status: 'Dropped' }, { type: 'pool', status: 'FinalityTimeout' },
    { type: 'inBlock', blockHash: '0x1', outcome: OK }, { type: 'finalized', blockHash: '0x1', outcome: OK },
    { type: 'eraExpired' }, { type: 'disconnected' }, { type: 'recheck', result: { found: false, eraExpired: true } },
  ];
  test('terminal states ignore every event', () => {
    for (const name of TERMINAL_STATES) for (const e of all) {
      const s = txStep(at(name), e);
      expect(s.name).toBe(name);
      expect(s.ignored).toBe(true);
    }
  });
  test.each([
    ['built', { type: 'walletRejected' }], ['built', { type: 'pool', status: 'Ready' }], ['built', { type: 'eraExpired' }],
    ['signing', { type: 'openWallet' }], ['broadcast', { type: 'thrown', failure: { code: 'x' } }],
    ['broadcast', { type: 'pool', status: 'Retracted' }], ['broadcast', { type: 'pool', status: 'FinalityTimeout' }],
    ['inBlock', { type: 'pool', status: 'Ready' }], ['inBlock', { type: 'eraExpired' }], ['inBlock', { type: 'pool', status: 'Invalid' }],
    ['built', { type: 'inBlock', blockHash: '0x', outcome: OK }], ['built', { type: 'finalized', blockHash: '0x', outcome: OK }],
    ['unconfirmed', { type: 'pool', status: 'Retracted' }], ['unconfirmed', { type: 'pool', status: 'Dropped' }],
  ] as Array<[TxState['name'], TxEvent]>)('%s ignores %j', (name, e) => {
    expect(txStep(at(name), e)).toEqual({ name, ignored: true });
  });
  test('initial state', () => {
    expect(initialTx()).toEqual({ name: 'built' });
  });
});

describe('recheck outside the re-checkable states', () => {
  test('built and signing ignore a recheck', () => {
    expect(txStep({ name: 'built' }, { type: 'recheck', result: { found: false, eraExpired: true } })).toEqual({ name: 'built', ignored: true });
    expect(txStep({ name: 'signing' }, { type: 'recheck', result: { found: true, finalized: true, blockHash: '0x', outcome: { ok: true } } })).toEqual({ name: 'signing', ignored: true });
  });
});

describe('signed but the node never answered (sendUnknown)', () => {
  test('from signing or sent it is unconfirmed with its note, never failed', () => {
    expect(replay([{ type: 'openWallet' }, { type: 'sendUnknown' }])).toEqual({ name: 'unconfirmed', note: 'sendUnknown' });
    expect(replay([{ type: 'openWallet' }, { type: 'pool', status: 'Ready' }, { type: 'sendUnknown' }])).toEqual({ name: 'unconfirmed', note: 'sendUnknown' });
    expect(txStep(at('inBlock', { blockHash: '0xb' }), { type: 'sendUnknown' }).ignored).toBe(true);
    expect(txStep(at('built'), { type: 'sendUnknown' }).ignored).toBe(true);
  });
  test('settled by hash: found decides, not found after the era is dropped, not found inside the era keeps checking', () => {
    const s = at('unconfirmed', { note: 'sendUnknown' });
    expect(txStep(s, { type: 'recheck', result: { found: true, finalized: true, blockHash: '0xb', outcome: OK } })).toEqual({ name: 'finalized', blockHash: '0xb' });
    expect(txStep(s, { type: 'recheck', result: { found: false, eraExpired: true } })).toEqual({ name: 'dropped', failure: { code: 'era.Expired' } });
    expect(txStep(s, { type: 'recheck', result: { found: false, eraExpired: false } }).ignored).toBe(true);
    // An included transaction absent from every readable, final block of its window was removed (audit MON-13).
    expect(txStep(at('unconfirmed', { blockHash: '0xb' }), { type: 'recheck', result: { found: false, eraExpired: true } })).toEqual({ name: 'dropped', failure: { code: 'era.Removed' } });
    expect(txStep(at('unconfirmed', { blockHash: '0xb' }), { type: 'recheck', result: { found: false, eraExpired: false } }).ignored).toBe(true);
  });
});
