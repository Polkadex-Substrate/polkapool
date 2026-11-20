// Audit MON-13: a swap or pool change seen in a block that the network then
// conclusively does not hold (every block of its window readable and final,
// and it is in none) was removed: nothing happened. Pruned or unknown blocks
// prove nothing, so those keep the saved state.
import { describe, expect, test, vi } from 'vitest';
import type { ActivityRecord } from '../../src/core/activity/activity.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { recheckActivity } from '../../src/features/activity/recheck.ts';
import { ALICE } from '../helpers/moveSetup.ts';
import { fakeSession, memoryStorage, TX_HASH } from '../helpers/fakeSession.ts';
import { txStep, type TxState } from '../../src/core/lifecycle/txMachine.ts';
import { txLine } from '../../src/core/swap/txView.ts';
import { allErrorCopyKeys, mapFailureCode } from '../../src/core/errors/polkadexErrors.ts';
import { t } from '../../src/copy/en.ts';

const gone = { type: 'recheck' as const, result: { found: false as const, eraExpired: true } };
const unsure = { type: 'recheck' as const, result: { found: false as const, eraExpired: false } };

describe('a conclusive not-found after inclusion', () => {
  test.each<[string, TxState]>([
    ['inBlock', { name: 'inBlock', blockHash: '0x01' }],
    ['unconfirmed', { name: 'unconfirmed', blockHash: '0x01' }],
    ['unconfirmed, events unread', { name: 'unconfirmed', note: 'outcomeUnknown' }],
  ])('%s becomes dropped: removed, nothing happened', (_, s) => {
    const next = txStep(s, gone);
    expect(next).toMatchObject({ name: 'dropped', failure: { code: 'era.Removed' } });
    expect(next.ignored).toBeFalsy();
    const line = txLine(next, false);
    expect(line.copyKey).toBe('err.removed.main'); expect(line.tone).toBe('error');
    expect(t('err.removed.main')).toMatch(/nothing happened/i);
  });
  test.each<[string, TxState]>([
    ['inBlock', { name: 'inBlock', blockHash: '0x01' }],
    ['unconfirmed', { name: 'unconfirmed' }],
    ['unconfirmed, events unread', { name: 'unconfirmed', note: 'outcomeUnknown' }],
  ])('%s keeps its state when blocks were pruned or not yet final', (_, s) => {
    expect(txStep(s, unsure)).toMatchObject({ name: s.name, ignored: true });
  });
  test('a record with no hash and a sent-but-unknown one keep their rules', () => {
    expect(txStep({ name: 'unconfirmed', note: 'noHash' }, gone)).toMatchObject({ name: 'unconfirmed', ignored: true });
    expect(txStep({ name: 'unconfirmed', note: 'sendUnknown' }, gone)).toMatchObject({ name: 'dropped', failure: { code: 'era.Expired' } });
    expect(txStep({ name: 'broadcast' }, gone)).toMatchObject({ name: 'dropped', failure: { code: 'era.Expired' } });
  });
  test('the removed code has its own copy, listed for the copy check', () => {
    expect(mapFailureCode('era.Removed')).toMatchObject({ main: 'err.removed.main', spent: 'nothing' });
    expect(allErrorCopyKeys()).toContain('err.removed.main');
  });
});

describe('Activity recheck of a swap seen in a block, then not held by the network', () => {
  test('the row stops saying the swap went through: dropped, with the removed copy, reported as can no longer be included', async () => {
    const f = fakeSession(), activity = new ActivityStore(memoryStorage(), TESTNET.id);
    const record: ActivityRecord = { v: 1, id: 'abcd1234', network: TESTNET.id, account: ALICE, kind: 'swap', state: 'inBlock', createdMs: 1, updatedMs: 1,
      legs: [{ chain: 'polkadex', kind: 'swap', state: 'inBlock', txHash: TX_HASH, sentBlock: 10, blockHash: `0x${'01'.repeat(32)}`, blockNumber: 11 }],
      amounts: { in: '1000', outMin: '1', inActual: '1000', outActual: '5' }, pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' }, appCommit: 'test', supportCode: '0xabcd1234' };
    activity.upsert(record);
    vi.spyOn(f.session, 'verify').mockResolvedValue({ found: false, eraExpired: true, scannedTo: 75 });
    const svc = { activity, session: f.session, net: TESTNET, hash: null, factories: { now: () => 1000 } as AppServicesValue['factories'] };
    expect(await recheckActivity(svc, record)).toBe('expired');
    const saved = activity.getSnapshot()[0]!;
    expect(saved.state).toBe('dropped');
    expect(saved.legs[0]).toMatchObject({ state: 'dropped', error: { code: 'era.Removed', copyKey: 'err.removed.main' } });
  });
});
