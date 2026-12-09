// @vitest-environment happy-dom
// Issue #155: a record still in progress after a reload is read again every block until it is settled,
// with no press of "Check on the network". The app's timers are the fake manual timers of mountApp,
// so a block passes when the test runs them.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { activityKey, type ActivityLeg, type ActivityRecord } from '../../src/core/activity/activity.ts';
import type { VerifyResult } from '../../src/chain/verifyTx.ts';
import type { ChainSession } from '../../src/chain/swapSession.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { flush, memoryStorage, TX_HASH } from '../helpers/fakeSession.ts';
import { ALICE } from '../helpers/moveSetup.ts';
import { countingNode } from '../helpers/countingNode.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/** The block the swap was signed at, and the first block after its sending window. */
const SENT = 10, END = SENT + TESTNET.limits.mortalityBlocks + 1;

/** A swap saved by a page that was reloaded before the transaction was in a block. */
function saved(state: ActivityRecord['state'] = 'broadcast', leg: Partial<ActivityLeg> = {}): ActivityRecord {
  return { v: 1, id: 'abcd1234', network: TESTNET.id, account: ALICE, kind: 'swap', state, createdMs: 5, updatedMs: 5,
    legs: [{ chain: 'polkadex', kind: 'swap', state, txHash: TX_HASH, sentBlock: SENT, ...leg }],
    amounts: { in: '1000000000000', outMin: '1000000' }, pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' }, appCommit: 'test', supportCode: '0xabcd1234' };
}

/** The same record as a deposit into the pool. */
function pool(): ActivityRecord {
  const { pair: _pair, ...swap } = saved();
  return { ...swap, kind: 'poolAdd', legs: [{ ...swap.legs[0], kind: 'poolAdd' }], amounts: { pdex: '1000000000000', usdt: '1000000', shares: '10' } };
}

/**
 * The network the reads see. Each block moves the head on by one, and a block is final once the next
 * one is made. The transaction lands in block `lands` (never when null). A read finds it once it has
 * landed, and says the window is over (eraExpired) once the first block after the window is final.
 */
function network(lands: number | null) {
  let head = SENT;
  const read = async (): Promise<VerifyResult> => {
    const finalized = head - 1;
    if (lands !== null && head >= lands) {
      return { found: true, blockHash: TX_HASH, blockNumber: lands, finalized: lands <= finalized, outcome: { ok: true }, swap: null, liquidity: null, feePaid: 123n };
    }
    return { found: false, eraExpired: finalized >= END, scannedTo: Math.min(head, END) };
  };
  return { read, next: () => { head++; } };
}

/** Opens Activity on a reloaded page that holds `records`; `blocks(n)` lets n blocks pass. */
async function open(records: ActivityRecord | ActivityRecord[], net: { read: ChainSession['verify']; next(): void }, blockMs?: number) {
  const storage = memoryStorage(); storage.setItem(activityKey(TESTNET.id), JSON.stringify([records].flat()));
  const m = mountApp({ storage }); await settle(m);
  const session = m.services().session!;
  const verify = vi.spyOn(session, 'verify').mockImplementation(net.read);
  if (blockMs !== undefined) vi.spyOn(session, 'blockTimeMs').mockReturnValue(blockMs);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await m.router.navigate('/activity'); await flush(); });
  await screen.findByRole('region', { name: t('activity.localTitle') });
  const blocks = async (n = 1): Promise<void> => {
    for (let i = 0; i < n; i++) { net.next(); await act(async () => { m.timers.runAll(); await flush(); }); }
  };
  return { ...m, verify, blocks, state: () => m.services().activity.getSnapshot()[0]!.state };
}
const row = () => within(screen.getByRole('region', { name: t('activity.localTitle') })).getByRole('listitem');
const feedback = () => screen.getByRole('status', { name: t('activity.checkStatus') });
const check = () => within(row()).getByRole('button', { name: t('activity.verify') });
/** Lets `n` blocks pass and says after which of them (1 to n) a read started. */
async function readBlocks(m: Awaited<ReturnType<typeof open>>, n: number): Promise<number[]> {
  const at: number[] = [];
  for (let b = 1; b <= n; b++) {
    const before = m.verify.mock.calls.length;
    await m.blocks();
    if (m.verify.mock.calls.length > before) at.push(b);
  }
  return at;
}

test('a swap still Sent after a reload turns Done a few blocks after it is included, with no press (issue #155)', async () => {
  const m = await open(saved(), network(SENT + 3));
  expect(within(row()).getByText(t('tx.sent'))).toBeTruthy(); expect(m.verify).toHaveBeenCalledTimes(1);
  await m.blocks(2);
  expect(m.state()).toBe('broadcast'); expect(m.verify).toHaveBeenCalledTimes(3);
  await m.blocks();
  expect(m.state()).toBe('inBlock'); expect(within(row()).getByText(t('tx.confirmed'))).toBeTruthy();
  await m.blocks();
  expect(m.state()).toBe('finalized'); expect(within(row()).getByText(t('tx.done'))).toBeTruthy();
  expect(m.verify).toHaveBeenCalledTimes(5); expect(feedback().textContent).toBe('');
  expect(m.f.sent).toHaveLength(0);
});

test('the re-checks stop once the record is final', async () => {
  const m = await open(saved(), network(SENT + 1));
  await m.blocks(2);
  expect(m.state()).toBe('finalized'); expect(m.verify).toHaveBeenCalledTimes(3);
  await m.blocks(10);
  expect(m.verify).toHaveBeenCalledTimes(3);
});

test('a record that is already settled is not read again while another one is still in progress', async () => {
  const done = { ...saved('finalized', { txHash: `0x${'cd'.repeat(32)}` }), id: 'ef567890', supportCode: '0xef567890' };
  const m = await open([saved(), done], network(null));
  await m.blocks(2);
  expect(m.verify.mock.calls.map(([hash]) => hash)).toEqual([TX_HASH, TX_HASH, TX_HASH]);
});

test.each([
  ['a Sent swap that never landed is dropped', saved(), 'dropped'],
  ['a record the lifecycle rules leave as it is keeps its state', saved('unconfirmed', { note: 'noHash' }), 'unconfirmed'],
] as const)('the re-checks stop once the transaction can no longer be included: %s', async (_case, record, state) => {
  const m = await open(record, network(null));
  await m.blocks(END - SENT);
  expect(m.state()).toBe(record.state); expect(m.verify).toHaveBeenCalledTimes(END - SENT + 1);
  await m.blocks();
  expect(m.state()).toBe(state); expect(m.verify).toHaveBeenCalledTimes(END - SENT + 2);
  await m.blocks(10);
  expect(m.verify).toHaveBeenCalledTimes(END - SENT + 2);
});

test('leaving the page stops the re-checks, and the next visit reads the record again at once', async () => {
  const m = await open(saved(), network(null));
  await m.blocks();
  expect(m.verify).toHaveBeenCalledTimes(2);
  await act(async () => { await m.router.navigate('/help'); await flush(); });
  await m.blocks(5);
  expect(m.verify).toHaveBeenCalledTimes(2);
  await act(async () => { await m.router.navigate('/activity'); await flush(); });
  await screen.findByRole('region', { name: t('activity.localTitle') });
  expect(m.verify).toHaveBeenCalledTimes(3);
  await m.blocks();
  expect(m.verify).toHaveBeenCalledTimes(4);
});

test('a record is never read twice at once: while a read is out, blocks and a press start no other', async () => {
  const net = network(null), m = await open(saved(), net);
  let finish!: (v: VerifyResult) => void;
  m.verify.mockImplementationOnce(() => new Promise<VerifyResult>((resolve) => { finish = resolve; }));
  await m.blocks();
  expect(m.verify).toHaveBeenCalledTimes(2);
  await m.blocks(3);
  fireEvent.click(within(row()).getByRole('button', { name: t('activity.verify') })); await act(flush);
  expect(m.verify).toHaveBeenCalledTimes(2); expect(feedback().textContent).toBe(t('activity.checking'));
  await act(async () => { finish(await net.read()); await flush(); });
  expect(feedback().textContent).toBe(t('activity.notFound'));
  await m.blocks();
  expect(m.verify).toHaveBeenCalledTimes(3);
});

test('a record replaced while a read of it is out is not read again until that read is back', async () => {
  const net = network(null), m = await open(saved(), net);
  let finish!: (v: VerifyResult) => void;
  m.verify.mockImplementationOnce(() => new Promise<VerifyResult>((resolve) => { finish = resolve; }));
  await m.blocks();
  expect(m.verify).toHaveBeenCalledTimes(2);
  // Another tab, or the Swap screen, saves a newer copy of the record while the read is out.
  const activity = m.services().activity;
  await act(async () => { activity.upsert({ ...activity.getSnapshot()[0]!, updatedMs: 2_000 }); await flush(); });
  await m.blocks(3);
  expect(m.verify).toHaveBeenCalledTimes(2);
  // The read of the older copy comes back and is not used. The next block reads the newer copy.
  await act(async () => { finish(await net.read()); await flush(); });
  expect(m.state()).toBe('broadcast');
  await m.blocks();
  expect(m.verify).toHaveBeenCalledTimes(3);
});

test('the page waits one block between reads, as long as the network says a block takes', async () => {
  const m = await open(saved(), network(null), 6_000);
  expect(m.timers.delays).toContain(6_000);
});

test.each(['swap', 'poolAdd'] as const)('each later read of a %s starts at the first block that was not final at the read before, and a press still reads the whole window', async (kind) => {
  const m = await open(kind === 'swap' ? saved() : pool(), countingNode(SENT));
  await m.blocks(3);
  // The finalized head is 2 blocks behind the head, so the third read is the first to find block SENT final.
  expect(m.verify.mock.calls.map((call) => call[3])).toEqual([undefined, SENT, SENT, SENT + 1]);
  fireEvent.click(check()); await act(flush);
  expect(m.verify.mock.calls.at(-1)).toHaveLength(kind === 'swap' ? 3 : 2);
});

const unreachable = (): Promise<VerifyResult> => Promise.reject(new Error('node unreachable'));
const unserved = async () => ({ found: false as const, eraExpired: false, scannedTo: SENT + 5, resumeFrom: SENT, missing: 1 });

test.each([['fails', unreachable], ['meets a block the node does not serve', unserved]] as const)('a read that %s makes the next one wait 2, 4 and then 8 blocks, and after 4 in a row the page stops reading the record, which a press still reads', async (_case, bad) => {
  const m = await open(saved(), network(null));
  m.verify.mockImplementation(bad);
  expect(await readBlocks(m, 20)).toEqual([1, 3, 7, 15]);
  fireEvent.click(check()); await act(flush);
  expect(m.verify).toHaveBeenCalledTimes(6); expect(m.verify.mock.calls.at(-1)).toHaveLength(3);
  expect(await readBlocks(m, 5)).toEqual([]);
});

test('a good read clears the failures, so the next failure waits 2 blocks again', async () => {
  const m = await open(saved(), network(null));
  m.verify.mockImplementationOnce(unreachable).mockImplementationOnce(unreachable);
  expect(await readBlocks(m, 10)).toEqual([1, 3, 7, 8, 9, 10]);
  m.verify.mockImplementationOnce(unreachable);
  expect(await readBlocks(m, 3)).toEqual([1, 3]);
});

test('reads that change nothing write nothing to browser storage', async () => {
  const m = await open(saved(), network(null)), save = vi.spyOn(m.storage, 'setItem');
  await m.blocks(5);
  expect(m.verify).toHaveBeenCalledTimes(6);
  expect(save.mock.calls.filter(([key]) => key === activityKey(TESTNET.id))).toEqual([]);
});
