// MON-14 (design 12.2): the sending window has passed on the latest head, the settled check has not answered.
import { describe, expect, test } from 'vitest';
import { replay, txStep, isTerminal, type TxEvent } from '../../src/core/lifecycle/txMachine.ts';
import { txLine } from '../../src/core/swap/txView.ts';

const sent: TxEvent[] = [{ type: 'openWallet' }, { type: 'pool', status: 'Ready' }, { type: 'pool', status: 'Broadcast' }];
const OK = { ok: true } as const;
describe('expiry check', () => {
  const s = replay([...sent, { type: 'eraExpired' }]);
  test('the best head past the window is "checking once more", never "expired, nothing happened"', () => {
    expect(s).toEqual({ name: 'unconfirmed', note: 'expiryCheck' });
    expect(isTerminal(s)).toBe(false);
    const line = txLine(s, false);
    expect(line).toMatchObject({ copyKey: 'tx.expiryCheck', secondKey: 'tx.expiryCheckSecond', tone: 'progress', terminal: false, error: null });
  });
  test('only the settled check decides: a conclusive not-found drops it, a find settles it', () => {
    expect(txStep(s, { type: 'recheck', result: { found: false, eraExpired: false } }).ignored).toBe(true);
    expect(txStep(s, { type: 'recheck', result: { found: false, eraExpired: true } })).toEqual({ name: 'dropped', failure: { code: 'era.Expired' } });
    expect(txStep(s, { type: 'recheck', result: { found: true, finalized: true, blockHash: '0x5', outcome: OK } })).toEqual({ name: 'finalized', blockHash: '0x5' });
  });
  test('a transport failure keeps its own wording (the window has not passed)', () => {
    const t = replay([...sent, { type: 'sendUnknown' }]);
    expect(txLine(t, false).copyKey).toBe('tx.sendUnknown');
  });
});
