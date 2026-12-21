// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { activityKey, type ActivityRecord } from '../../src/core/activity/activity.ts';
import type { VerifyResult } from '../../src/chain/verifyTx.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { flush, memoryStorage, TX_HASH } from '../helpers/fakeSession.ts';
import { ALICE, BOB } from '../helpers/moveSetup.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const absent: VerifyResult = { found: false, eraExpired: false, scannedTo: 10 };
const found: VerifyResult = { found: true, finalized: true, blockHash: TX_HASH, blockNumber: 11, outcome: { ok: true },
  swap: { amountIn: 1000000000000n, amountOut: 1000000n, pathFirst: 'Native', pathLast: { WithId: '777001' } }, liquidity: null, feePaid: 123n };
function record(kind: ActivityRecord['kind'] = 'swap', patch: Partial<ActivityRecord> = {}): ActivityRecord {
  return { v: 1, id: 'abcd1234', network: TESTNET.id, account: ALICE, kind, state: 'finalized', createdMs: 5, updatedMs: 5,
    legs: [{ chain: 'polkadex', kind, state: 'finalized', txHash: TX_HASH, sentBlock: 10 }],
    amounts: { in: '1000000000000', outMin: '1000000', pdex: '1000000000000', usdt: '1000000', shares: '10' },
    ...(kind === 'swap' ? { pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' } as const } : {}), appCommit: 'test', supportCode: '0xabcd1234', ...patch };
}
async function open(records = [record()], response: () => Promise<VerifyResult> = async () => absent) {
  const storage = memoryStorage(); storage.setItem(activityKey(TESTNET.id), JSON.stringify(records));
  const m = mountApp({ storage }); await settle(m);
  const verify = vi.spyOn(m.services().session!, 'verify').mockImplementation(response);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await m.router.navigate('/activity'); await flush(); });
  if (records.length) await screen.findByRole('region', { name: t('activity.localTitle') });
  else await screen.findByLabelText(t('activity.import'));
  return { ...m, verify, store: m.services().activity };
}
const button = () => screen.getByRole('button', { name: t('activity.verify') }) as HTMLButtonElement;
const feedback = () => screen.getByRole('status', { name: 'Activity check status' });
function held() {
  let finish!: (v: VerifyResult) => void, fail!: (e: Error) => void;
  const promise = new Promise<VerifyResult>((resolve, reject) => { finish = resolve; fail = reject; });
  return { promise, finish, fail };
}

test.each(['swap', 'poolAdd', 'poolRemove'] as const)('%s has named checking feedback and disables duplicate manual checks', async (kind) => {
  const m = await open([record(kind)]), read = held(); m.verify.mockReturnValueOnce(read.promise);
  expect(feedback().textContent).toBe(''); fireEvent.click(button());
  expect(button().disabled).toBe(true); expect(feedback().textContent).toBe(t('activity.checking'));
  fireEvent.click(button()); expect(m.verify).toHaveBeenCalledExactlyOnceWith(...(kind === 'swap' ? [TX_HASH, 10, { kind: 'exactIn', amount: 10n ** 12n, account: new Uint8Array(32).fill(7), path: expect.any(Array) }] as const : [TX_HASH, 10] as const));
  await act(async () => { read.finish(absent); await flush(); });
  expect(button().disabled).toBe(false); expect(feedback().textContent).toBe(t('activity.notFound'));
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

test('a manual check joins the automatic reload read instead of starting a competing verification', async () => {
  const read = held(), m = await open([record('swap', { state: 'broadcast', legs: [{ chain: 'polkadex', kind: 'swap', state: 'broadcast', txHash: TX_HASH, sentBlock: 10 }] })], () => read.promise);
  expect(m.verify).toHaveBeenCalledTimes(1); fireEvent.click(button()); await act(flush);
  expect(m.verify).toHaveBeenCalledTimes(1); expect(button().disabled).toBe(true);
  await act(async () => { read.finish(found); await flush(); });
  expect(feedback().textContent).toBe(t('activity.found')); expect(m.store.getSnapshot()[0]!.state).toBe('finalized');
});

test.each(['remove', 'update'] as const)('a pending check cannot overwrite a later %s', async (change) => {
  const m = await open(), read = held(); m.verify.mockReturnValueOnce(read.promise); fireEvent.click(button());
  const replacement = record('swap', { state: 'failed', updatedMs: 2000, amounts: { inActual: '9' },
    legs: [{ chain: 'polkadex', kind: 'swap', state: 'failed', txHash: TX_HASH, sentBlock: 10, error: { code: 'system.Error', copyKey: 'err.unknown.main' } }] });
  act(() => {
    if (change === 'remove') m.store.remove('abcd1234');
    else m.store.upsert(replacement);
  });
  const before = m.store.exportText(); await act(async () => { read.finish(found); await flush(); });
  expect(m.store.exportText()).toBe(before);
  if (change !== 'remove') expect(feedback().textContent).toBe('This activity changed during the check. Check again for the latest status.');
});

test('an empty expired-window read cannot claim nothing happened to a finalized transaction', async () => {
  const m = await open([record('swap', { state: 'finalized', legs: [{ chain: 'polkadex', kind: 'swap', state: 'finalized', txHash: TX_HASH, sentBlock: 10 }] })]);
  m.verify.mockResolvedValue({ found: false, eraExpired: true, scannedTo: 200 });
  await act(async () => { fireEvent.click(button()); await flush(); });
  expect(screen.queryByText(t('activity.notFoundExpired'))).toBeNull();
  expect(feedback().textContent).toBe('Not found in this check. The saved status is unchanged.');
  expect(m.store.getSnapshot()[0]!.state).toBe('finalized');
});

test.each(['inBlock', 'unconfirmed'] as const)('a conclusive read that a %s transaction is in no final block of its window says it was removed (audit MON-13)', async (state) => {
  const m = await open([record('swap', { state, legs: [{ chain: 'polkadex', kind: 'swap', state, txHash: TX_HASH, sentBlock: 10, ...(state === 'unconfirmed' ? { note: 'outcomeUnknown' as const } : {}) }] })]);
  m.verify.mockResolvedValue({ found: false, eraExpired: true, scannedTo: 200 });
  await act(async () => { fireEvent.click(button()); await flush(); });
  expect(feedback().textContent).toBe(t('activity.notFoundExpired'));
  expect(m.store.getSnapshot()[0]!.state).toBe('dropped');
  expect(screen.getByText(t('err.removed.main'))).toBeTruthy();
});

test('an RPC failure preserves the saved status and permits a new check', async () => {
  const m = await open(), before = m.store.exportText(); m.verify.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { fireEvent.click(button()); await flush(); });
  expect(feedback().textContent).toBe(t('activity.checkFailed')); expect(button().disabled).toBe(false); expect(m.store.exportText()).toBe(before);
  m.verify.mockResolvedValueOnce(found); await act(async () => { fireEvent.click(button()); await flush(); });
  expect(feedback().textContent).toBe(t('activity.found')); expect(m.verify).toHaveBeenCalledTimes(2);
});

test('each saved record owns its feedback while independent records can be checked concurrently', async () => {
  const second = record('poolAdd', { id: 'eeee1111' }), m = await open([record(), second]), read = held();
  m.verify.mockReturnValueOnce(read.promise);
  const rows = screen.getAllByRole('listitem');
  fireEvent.click(within(rows[0]!).getByRole('button', { name: t('activity.verify') }));
  await act(async () => { fireEvent.click(within(rows[1]!).getByRole('button', { name: t('activity.verify') })); await flush(); });
  expect(within(rows[0]!).getByRole('status', { name: 'Activity check status' }).textContent).toBe(t('activity.checking'));
  expect(within(rows[1]!).getByRole('status', { name: 'Activity check status' }).textContent).toBe(t('activity.notFound'));
  await act(async () => { read.finish(found); await flush(); }); expect(m.verify).toHaveBeenCalledTimes(2);
});

test.each(['filter', 'disconnect', 'navigate'] as const)('%s discards temporary feedback while the saved result remains recoverable', async (change) => {
  const m = await open(), read = held(); m.verify.mockReturnValueOnce(read.promise); fireEvent.click(button());
  await act(async () => {
    if (change === 'filter') fireEvent.change(screen.getByRole('searchbox', { name: 'Search activity' }), { target: { value: 'no-match' } });
    else if (change === 'disconnect') m.services().wallet!.disconnect();
    else await m.router.navigate('/help');
  });
  expect(screen.queryByRole('status', { name: 'Activity check status' })).toBeNull();
  await act(async () => { read.finish(found); await flush(); });
  await act(async () => {
    if (change === 'filter') fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    else if (change === 'disconnect') { await m.services().wallet!.connect('polkadot-js'); m.services().wallet!.select(ALICE, 'polkadot-js'); }
    else await m.router.navigate('/activity');
    await flush();
  });
  expect(feedback().textContent).toBe(''); expect(m.store.getSnapshot()[0]!.amounts.feePaid).toBe('123');
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

test.each(['hash', 'block'] as const)('changing the sending %s clears feedback and ignores a late rejection for the old reference', async (change) => {
  const m = await open(), read = held(); m.verify.mockReturnValueOnce(read.promise); fireEvent.click(button());
  const r = m.store.getSnapshot()[0]!;
  act(() => { m.store.upsert({ ...r, legs: [{ ...r.legs[0], ...(change === 'hash' ? { txHash: `0x${'99'.repeat(32)}` } : { sentBlock: 11 }) }] }); });
  expect(feedback().textContent).toBe(''); expect(button().disabled).toBe(false);
  await act(async () => { read.fail(new Error('offline')); await flush(); }); expect(feedback().textContent).toBe('');
  await act(async () => { fireEvent.click(button()); await flush(); }); expect(feedback().textContent).toBe(t('activity.notFound'));
});

test('a later-dated import cannot invalidate an in-flight local check (#209)', async () => {
  const m = await open(), read = held();
  m.verify.mockReturnValueOnce(read.promise); fireEvent.click(button());
  const original = m.store.getSnapshot()[0]!;
  act(() => { m.store.importText(JSON.stringify([record('swap', { state: 'failed', updatedMs: 80000 })])); });
  expect(m.store.getSnapshot()[0]).toBe(original);
  await act(async () => { read.finish(found); await flush(); });
  expect(m.store.getSnapshot()[0]).toMatchObject({ state: 'finalized', amounts: { feePaid: '123' } });
  expect(feedback().textContent).toBe(t('activity.found'));
});

const signedSwap = { signer: ALICE, section: 'assetConversion', method: 'swapExactTokensForTokens' };
const verifiedSwap = { ...found, call: signedSwap };
const poolEvent = { kind: 'added' as const, pool: ['Native', { WithId: '777001' }] as ['Native', { WithId: string }],
  lpToken: '256008', amount1: 30n, amount2: 20n, shares: 10n };
const verifiedPool = { ...found, call: { ...signedSwap, method: 'addLiquidity' }, swap: null, liquidity: poolEvent };
const unverifiedText = 'Unverified backup';

async function imported(r: ActivityRecord, answer: VerifyResult) {
  const m = await open([], async () => answer);
  await act(async () => { m.store.importText(JSON.stringify([r])); await flush(); });
  await act(flush);
  return m;
}

test.each([
  ['no read', { ...absent, eraExpired: true }],
  ['still pending', absent],
  ['not final', { ...verifiedSwap, finalized: false }],
  ['no events', { ...verifiedSwap, outcome: { ok: null, reason: 'noEvents' } }],
  ['missing call', found],
  ['wrong signer', { ...verifiedSwap, call: { ...signedSwap, signer: BOB } }],
  ['another pallet', { ...verifiedSwap, call: { ...signedSwap, section: 'other' } }],
  ['wrong call', { ...verifiedSwap, call: { ...signedSwap, method: 'swapTokensForExactTokens' } }],
  ['missing swap', { ...verifiedSwap, swap: null }],
  ['wrong pool', { ...verifiedPool, liquidity: { ...poolEvent, lpToken: '123' } }],
  ['no liquidity event', { ...verifiedPool, liquidity: null }],
] as const)('the imported outcome is unverified for %s (#209)', async (reason, answer) => {
  const m = await imported(record(reason === 'wrong pool' || reason === 'no liquidity event' ? 'poolAdd' : 'swap'), answer);
  expect(m.verify).toHaveBeenCalledTimes(1);
  expect(screen.getByText(unverifiedText).classList.contains('tone-progress')).toBe(true);
  expect(m.store.getSnapshot()[0]).toMatchObject({ state: 'unconfirmed', unverified: true });
  expect(m.store.getSnapshot()[0]?.amounts.feePaid).toBeUndefined();
  expect(m.f.sent).toHaveLength(0);
});

test('a backup with no transaction has a visible warning and no lookup (#209)', async () => {
  const m = await imported(record('swap', { legs: [{ chain: 'polkadex', kind: 'swap', state: 'failed' }] }), verifiedSwap);
  expect(screen.getByText(unverifiedText)).toBeTruthy();
  expect(m.verify).not.toHaveBeenCalled();
});

test('a finalized exact-out swap needs its own matching call, pair and receipt (#209)', async () => {
  const r = record('swap', { pair: { kind: 'exactOut', from: 'PDEX', to: 'USDT' }, amounts: { out: '1000000' } });
  const answer = { ...verifiedSwap, call: { ...signedSwap, method: 'swapTokensForExactTokens' } };
  const m = await imported(r, { ...answer, swap: { ...found.swap!, pathLast: 'Native' } });
  expect(screen.getByText(unverifiedText)).toBeTruthy();
  m.verify.mockResolvedValue(answer);
  await act(async () => { fireEvent.click(button()); await flush(); });
  expect(m.store.getSnapshot()[0]).toMatchObject({ state: 'finalized', amounts: { outActual: '1000000' } });
  expect(screen.queryByText(unverifiedText)).toBeNull();
});

test.each([
  ['swap', verifiedSwap, 'finalized'],
  ['poolAdd', verifiedPool, 'finalized'],
  ['poolRemove', { ...verifiedPool, call: { ...signedSwap, method: 'removeLiquidity' }, liquidity: { ...poolEvent, kind: 'removed' } }, 'finalized'],
  ['swap', { ...verifiedSwap, outcome: { ok: false, failure: { code: 'system.Error' } }, swap: null }, 'failed'],
] as const)('the chain can settle an imported %s (case %#, #209)', async (kind, answer, state) => {
  const r = record(kind, { updatedMs: 9999999999999 });
  const m = await imported(r, answer);
  expect(m.verify).toHaveBeenCalledTimes(1);
  const settled = m.store.getSnapshot()[0]!;
  expect(settled).toMatchObject({ state, amounts: { feePaid: '123' } });
  expect(settled).not.toHaveProperty('unverified');
  expect(screen.queryByText(unverifiedText)).toBeNull();
  act(() => { expect(m.store.importText(JSON.stringify([r]))).toMatchObject({ added: 0, held: 1 }); });
  expect(m.store.getSnapshot()[0]).toEqual(settled);
});

test.each([
  ['swap', { fee: '15400000001' }, 'You need PDEX for the network fee. The quote was 0.015401\u00a0PDEX.'],
  ['poolAdd', { fee: '15400000000' }, 'You need PDEX for the network fee. The quote was 0.0154\u00a0PDEX.'],
  ['poolRemove', { fee: '1' }, 'You need PDEX for the network fee. The quote was 0.000001\u00a0PDEX.'],
  ['swap', {}, 'You need PDEX for the network fee.'],
  ['swap', { fee: '15400000000', feePaid: '1000000000' }, 'You need 0.001\u00a0PDEX for the network fee.'],
] as const)('Activity shows a refused fee for %s with %j without changing saved amounts', async (kind, fees, expected) => {
  const original = record(kind);
  const amounts = { ...original.amounts, ...fees };
  const m = await open([record(kind, { state: 'failed', amounts,
    legs: [{ chain: 'polkadex', kind, state: 'failed', error: { code: 'pool.Payment', copyKey: 'err.needFee.main' } }] })]);
  expect(screen.getByRole('region', { name: t('activity.localTitle') }).querySelector('.tone-error')?.textContent).toBe(expected);
  expect(m.store.getSnapshot()[0]!.amounts).toEqual(amounts);
  expect(m.verify).not.toHaveBeenCalled();
  expect(m.f.sent).toHaveLength(0);
});
