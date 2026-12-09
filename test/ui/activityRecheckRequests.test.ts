import { expect, test, vi } from 'vitest';
import type { ActivityRecord } from '../../src/core/activity/activity.ts';
import type { VerifyResult } from '../../src/chain/verifyTx.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { recheckActivity } from '../../src/features/activity/recheck.ts';
import { ALICE, hash } from '../helpers/moveSetup.ts';
import { fakeSession, memoryStorage, TX_HASH } from '../helpers/fakeSession.ts';

const absent: VerifyResult = { found: false, eraExpired: false, scannedTo: 10 };
function setup() {
  const f = fakeSession(), activity = new ActivityStore(memoryStorage(), TESTNET.id);
  const record: ActivityRecord = { v: 1, id: 'abcd1234', network: TESTNET.id, account: ALICE, kind: 'swap', state: 'broadcast', createdMs: 1, updatedMs: 1,
    legs: [{ chain: 'polkadex', kind: 'swap', state: 'broadcast', txHash: TX_HASH, sentBlock: 10 }], amounts: { in: '1000', outMin: '1' },
    pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' }, appCommit: 'test', supportCode: '0xabcd1234' };
  activity.upsert(record);
  const svc = { activity, session: f.session, net: TESTNET, hash: hash as AppServicesValue['hash'], factories: { now: () => 1000 } as AppServicesValue['factories'] };
  const verify = vi.spyOn(f.session, 'verify').mockResolvedValue(absent);
  return { svc, record, verify };
}
function held() {
  let finish!: (v: VerifyResult) => void;
  const promise = new Promise<VerifyResult>((resolve) => { finish = resolve; });
  return { promise, finish };
}

test('two callers share a request for the exact record, while stores with matching IDs remain independent', async () => {
  const a = setup(), b = setup(), read = held(); a.verify.mockReturnValueOnce(read.promise);
  const first = recheckActivity(a.svc, a.record); expect(recheckActivity(a.svc, a.record)).toBe(first);
  expect(await recheckActivity(b.svc, b.record)).toBe('notFound');
  expect(a.verify).toHaveBeenCalledTimes(1); expect(b.verify).toHaveBeenCalledTimes(1);
  read.finish(absent); expect(await first).toBe('notFound');
});

test.each(['session', 'hash', 'block'] as const)('missing %s cannot start a check', async (missing) => {
  const f = setup(), r = f.record;
  if (missing === 'hash') delete r.legs[0].txHash;
  if (missing === 'block') delete r.legs[0].sentBlock;
  expect(await recheckActivity({ ...f.svc, session: missing === 'session' ? null : f.svc.session }, r)).toBe('error');
  expect(f.verify).not.toHaveBeenCalled();
});

test('a record superseded before the request starts is not read or written', async () => {
  const f = setup(); f.svc.activity.upsert({ ...f.record, updatedMs: 9 });
  const before = f.svc.activity.exportText(); expect(await recheckActivity(f.svc, f.record)).toBe('stale');
  expect(f.verify).not.toHaveBeenCalled(); expect(f.svc.activity.exportText()).toBe(before);
});

test.each(['session', 'record'] as const)('a newer %s request survives an older completion and remains shared', async (change) => {
  const f = setup(), old = held(), fresh = held(); f.verify.mockReturnValueOnce(old.promise);
  const first = recheckActivity(f.svc, f.record);
  const record = change === 'record' ? { ...f.record, updatedMs: 2 } : f.record;
  f.svc.activity.upsert(record);
  const svc = change === 'session' ? { ...f.svc, session: { ...f.svc.session, verify: vi.fn(() => fresh.promise) } } : f.svc;
  if (change === 'record') f.verify.mockReturnValueOnce(fresh.promise);
  const next = recheckActivity(svc, record); old.finish(absent); expect(await first).toBe('stale');
  expect(recheckActivity(svc, record)).toBe(next); fresh.finish(absent); expect(await next).toBe('notFound');
});

test('an older request finishing after its replacement is removed from the request map cannot write over it', async () => {
  const f = setup(), old = held(); f.verify.mockReturnValueOnce(old.promise);
  const first = recheckActivity(f.svc, f.record), record = { ...f.record, updatedMs: 2 }; f.svc.activity.upsert(record);
  expect(await recheckActivity(f.svc, record)).toBe('notFound'); const before = f.svc.activity.exportText();
  old.finish({ found: false, eraExpired: true, scannedTo: 100 }); expect(await first).toBe('stale'); expect(f.svc.activity.exportText()).toBe(before);
});

test('a conclusive expired-window read can settle a previously broadcast transaction', async () => {
  const f = setup(); f.verify.mockResolvedValue({ found: false, eraExpired: true, scannedTo: 100 });
  expect(await recheckActivity(f.svc, f.record)).toBe('expired'); expect(f.svc.activity.getSnapshot()[0]).toMatchObject({ state: 'dropped', legs: [{ error: { code: 'era.Expired' } }] });
});

test('a synchronous RPC throw releases the request so the saved record can be checked again', async () => {
  const f = setup(); f.verify.mockImplementationOnce(() => { throw new Error('offline'); });
  expect(await recheckActivity(f.svc, f.record)).toBe('error'); expect(await recheckActivity(f.svc, f.record)).toBe('notFound');
});

test('a read that changes nothing saves nothing, since each save writes the whole history to browser storage', async () => {
  const f = setup(), save = vi.spyOn(f.svc.activity, 'upsert');
  expect(await recheckActivity(f.svc, f.record)).toBe('notFound');
  expect(save).not.toHaveBeenCalled(); expect(f.svc.activity.getSnapshot()[0]).toBe(f.record);
});

test('keys in another order are no change either, and a read that changes the record saves it once', async () => {
  const f = setup();
  // The note first: a read puts it after the state, so only the order of the keys differs.
  const record: ActivityRecord = { ...f.record, state: 'unconfirmed', legs: [{ note: 'sendUnknown', chain: 'polkadex', kind: 'swap', state: 'unconfirmed', txHash: TX_HASH, sentBlock: 10 }] };
  f.svc.activity.upsert(record);
  const save = vi.spyOn(f.svc.activity, 'upsert');
  expect(await recheckActivity(f.svc, record)).toBe('notFound'); expect(save).not.toHaveBeenCalled();
  f.verify.mockResolvedValue({ found: false, eraExpired: true, scannedTo: 100 });
  expect(await recheckActivity(f.svc, record)).toBe('expired'); expect(save).toHaveBeenCalledOnce();
  expect(f.svc.activity.getSnapshot()[0]).toMatchObject({ state: 'dropped', updatedMs: 1000 });
});
