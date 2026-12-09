// The load of Activity's re-checks on the RPC node (DECISIONS 276, review of PR 177): reads and RPC calls for
// swaps that never land, counted through the page's loop, recheckActivity, verifyByHash and apiBlockSource,
// with 12 s blocks, the 64 block window and the finalized head 2 blocks behind the head (countingNode).
import { expect, test, vi } from 'vitest';
import type { ActivityRecord } from '../../src/core/activity/activity.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { recheckLoop } from '../../src/features/activity/recheck.ts';
import { ALICE, hash } from '../helpers/moveSetup.ts';
import { fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';
import { countingNode } from '../helpers/countingNode.ts';

const SENT = 1_000, END = SENT + TESTNET.limits.mortalityBlocks + 1;
/** A minute is 5 blocks of 12 s. */
const MINUTE = 5;
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
/** The most calls in any 5 blocks in a row. */
const busiest = (xs: readonly number[]): number => Math.max(...xs.map((_, i) => sum(xs.slice(i, i + MINUTE))));

/** A swap saved as Sent whose transaction never lands. `i` keeps the ids and hashes apart. */
function sent(i = 0): ActivityRecord {
  const id = (0xabcd0000 + i).toString(16);
  return { v: 1, id, network: TESTNET.id, account: ALICE, kind: 'swap', state: 'broadcast', createdMs: 1, updatedMs: 1,
    legs: [{ chain: 'polkadex', kind: 'swap', state: 'broadcast', txHash: `0x${i.toString(16).padStart(64, 'c')}`, sentBlock: SENT }],
    amounts: { in: '1000', outMin: '1' }, pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' }, appCommit: 'test', supportCode: `0x${id}` };
}

/**
 * Activity open on `records` and reading from `node`, wired as the page wires the loop: the stored list is
 * passed again whenever it changes. `perBlock[0]` holds the calls of the reads when the page opens, and
 * `step()` lets one block pass and adds the calls of its reads.
 */
async function page(records: readonly ActivityRecord[], node: ReturnType<typeof countingNode>) {
  const activity = new ActivityStore(memoryStorage(), TESTNET.id), timers = manualTimers(), f = fakeSession();
  for (const r of records) activity.upsert(r);
  const reads = vi.spyOn(f.session, 'verify').mockImplementation(node.read);
  const factories = { ...timers, now: () => 1000 } as unknown as AppServicesValue['factories'];
  const svc = { activity, session: f.session, net: TESTNET, hash: hash as AppServicesValue['hash'], factories };
  const loop = recheckLoop(), perBlock: number[] = [];
  activity.subscribe(() => loop.update(svc, activity.getSnapshot()));
  const counted = async (run: () => void): Promise<void> => { const before = node.calls(); run(); await flush(); perBlock.push(node.calls() - before); };
  await counted(() => loop.update(svc, activity.getSnapshot()));
  return {
    reads, perBlock,
    step: () => counted(() => { node.next(); timers.runAll(); }),
    sentCount: () => activity.getSnapshot().filter((r) => r.state === 'broadcast').length,
  };
}

test.each([1, 10])('%i swap(s) that never land, seen from the sending block: 68 reads and 600 calls each, at most 45 each in any minute', async (count) => {
  const p = await page(Array.from({ length: count }, (_, i) => sent(i)), countingNode(SENT));
  for (let b = 0; b < 100 && p.sentCount() > 0; b++) await p.step();
  // Read when the page opens, then once a block until the first block after the window is final: 68 blocks, 13.6 minutes.
  expect(p.perBlock).toHaveLength(68); expect(p.reads).toHaveBeenCalledTimes(68 * count);
  expect(sum(p.perBlock)).toBe(600 * count); expect(busiest(p.perBlock)).toBe(45 * count);
  // Once the first reads are done, each walks the 3 blocks from the first one that was not final at the read before.
  expect(p.perBlock.slice(2, 66)).toEqual(Array<number>(64).fill(9 * count));
});

test('one walk of the whole window costs at most 135 calls, so a whole walk every block made 4,890 calls and 669 in the busiest minute', async () => {
  const node = countingNode(SENT), perBlock: number[] = [];
  for (let over = false; !over && perBlock.length < 100; node.next()) {
    const before = node.calls(), v = await node.read(sent().legs[0].txHash!, SENT);
    perBlock.push(node.calls() - before); over = !v.found && v.eraExpired;
  }
  expect(perBlock).toHaveLength(68); expect(Math.max(...perBlock)).toBe(135);
  expect(sum(perBlock)).toBe(4_890); expect(busiest(perBlock)).toBe(669);
});

test('a visit that opens later in the window: its first read walks up to 135 calls, as a press does, and its busiest minute is at most 163', async () => {
  const minutes: number[] = [];
  for (let head = SENT; head <= END + 2; head++) {
    const p = await page([sent()], countingNode(head));
    expect(p.perBlock[0]).toBeLessThanOrEqual(135);
    for (let b = 1; b < MINUTE && p.sentCount() > 0; b++) await p.step();
    minutes.push(sum(p.perBlock));
  }
  expect(Math.max(...minutes)).toBe(163);
});

test('a window that is over with a block the node does not serve: read at blocks 0, 2, 6 and 14, 134 calls each, then no more', async () => {
  const p = await page([sent()], countingNode(END + 10, [SENT]));
  for (let b = 0; b < 30; b++) await p.step();
  expect(p.perBlock.flatMap((calls, b) => (calls > 0 ? [b] : []))).toEqual([0, 2, 6, 14]);
  expect(sum(p.perBlock)).toBe(4 * 134); expect(p.sentCount()).toBe(1);
});
