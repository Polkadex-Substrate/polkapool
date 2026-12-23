// The relayer check of the scripted bridge round trip (issue #168), offline:
// scripts/spikes/lib/relayer.ts against in-memory histories of both networks.
// Out: Ismp.Nonce is searched over final Polkadex blocks, the Request events
// name the destination, the Sepolia host's receipt and logs give the
// delivery. In: Sepolia Sent logs give the commitment, the Polkadex ISMP
// receipt is searched over final blocks. Nothing here touches a network.

import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import * as r from '../../scripts/spikes/lib/relayer.ts';
import type { PolkadexHistory, Request, SentLog, SepoliaHistory } from '../../scripts/spikes/lib/relayer.ts';

const CHAIN = 5; // any Ethereum chain id; the script passes the configured one
const T0 = Date.UTC(2026, 11, 1, 0, 0, 0);
const PX_MS = 12_000;
const c = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;

/** Polkadex: block n at T0 + n x 12 s; each request raises the nonce in its block; a receipt exists from its block on. */
function polkadex(o: { head: number; sends?: Record<number, Request[]>; receipts?: Record<string, number>; relayers?: Record<string, string>; fail?: string; empty?: number[] }) {
  const nonceAt: number[] = [];
  let count = 0;
  for (let n = 0; n <= o.head; n++) { count += (o.sends?.[n] ?? []).length; nonceAt.push(count); }
  const reads = { nonce: 0, block: 0 };
  const px: PolkadexHistory = {
    finalized: vi.fn(async () => { if (o.fail) throw new Error(o.fail); return { number: o.head, hash: `h${o.head}` }; }),
    block: vi.fn(async (n: number) => { reads.block++; return { number: n, hash: `h${n}` }; }),
    nonce: vi.fn(async (b) => { reads.nonce++; return BigInt(nonceAt[b.number]!); }),
    time: vi.fn(async (b) => T0 + b.number * PX_MS),
    requests: vi.fn(async (b) => (o.empty?.includes(b.number) ? [] : o.sends?.[b.number] ?? [])),
    received: vi.fn(async (b, x) => (o.receipts?.[x] ?? Infinity) <= b.number),
    relayerOf: vi.fn(async (_b, x) => o.relayers?.[x] ?? null),
  };
  return { px, reads };
}
/** Sepolia: block n at T0 + n x 12 s. */
function sepolia(o: { head: number; sent?: SentLog[]; delivered?: string[]; handled?: Record<string, { block: number; tx: string }[]>; senders?: Record<string, string>; fail?: string }) {
  const sep: SepoliaHistory = {
    head: vi.fn(async () => { if (o.fail) throw new Error(o.fail); return { number: o.head, time: T0 + o.head * 12_000 }; }),
    time: vi.fn(async (n: number) => T0 + n * 12_000),
    sent: vi.fn(async (from: number, to: number) => (o.sent ?? []).filter((l) => l.block >= from && l.block <= to)),
    delivered: vi.fn(async (x: string) => (o.delivered ?? []).includes(x)),
    handled: vi.fn(async (x: string, from: number, to: number) => (o.handled?.[x] ?? []).filter((l) => l.block >= from && l.block <= to)),
    sender: vi.fn(async (tx: string) => o.senders?.[tx] ?? null),
  };
  return sep;
}
const W = { hours: 72, polkadexBlockMs: PX_MS, chainId: CHAIN };
const req = (nonce: number, commitment: string, destEvm: number | null = CHAIN): Request => ({ destEvm, nonce: BigInt(nonce), commitment });

test('the module is import-free', () => {
  const src = readFileSync(new URL('../../scripts/spikes/lib/relayer.ts', import.meta.url), 'utf8');
  expect(src).not.toMatch(/^\s*import\s/m);
  expect(src).not.toMatch(/\b(process|fetch|WebSocket|require|Date\.now|Math\.random|console)\b/);
});

describe('decoding', () => {
  test('leUint reads SCALE little-endian; absent storage is 0', () => {
    expect(r.leUint(null)).toBe(0n);
    expect(r.leUint(undefined)).toBe(0n);
    expect(r.leUint('0x')).toBe(0n);
    expect(r.leUint('0x0100000000000000')).toBe(1n);
    expect(r.leUint('0x0001')).toBe(256n);
    expect(r.leUint('0xffffffffffffffff')).toBe(2n ** 64n - 1n);
    expect(() => r.leUint('0x123')).toThrow('storage value is not hex');
  });
  const w = (v: bigint | number) => BigInt(v).toString(16).padStart(64, '0');
  const str = (t: string) => { const h = Buffer.from(t, 'ascii').toString('hex'); return w(t.length) + h.padEnd(Math.ceil(h.length / 64) * 64 || 64, '0'); };
  const sentLogData = (dest: string, commitment: string) => {
    const to = w(32) + w(0x11);
    return `0x${w(0xab)}${w(5 * 32)}${w(5 * 32 + to.length / 2)}${w(2_000_000)}${commitment.slice(2)}${to}${str(dest)}`;
  };
  test('sentData: the commitment the app reads and the destination state machine', () => {
    expect(r.sentData(sentLogData('SUBSTRATE-PDEX', c(7)))).toEqual({ commitment: c(7), dest: 'SUBSTRATE-PDEX' });
    expect(r.sentData(sentLogData('', c(8)))).toEqual({ commitment: c(8), dest: '' });
    // An empty string is a length word with nothing after it.
    expect(r.sentData(`0x${w(0xab)}${w(5 * 32)}${w(7 * 32)}${w(2)}${c(9).slice(2)}${w(32)}${w(0x11)}${w(0)}`)).toEqual({ commitment: c(9), dest: '' });
  });
  test('sentData: anything without that shape is null', () => {
    expect(r.sentData('0xzz')).toBeNull();
    expect(r.sentData(`0x${w(1).repeat(4)}`)).toBeNull();
    expect(r.sentData(`0x${w(0)}${w(0)}${w(33)}${w(0)}${w(0)}${w(0)}`)).toBeNull();
    expect(r.sentData(`0x${w(0)}${w(0)}${w(6 * 32)}${w(0)}${w(0)}${w(0)}`)).toBeNull();
    expect(r.sentData(`0x${w(0)}${w(0)}${w(5 * 32)}${w(0)}${w(0)}${w(33)}${w(0)}`)).toBeNull();
    expect(r.sentData(`0x${w(0)}${w(0)}${w(5 * 32)}${w(0)}${w(0)}${w(32)}${w(0)}`)).toEqual({ commitment: c(0), dest: '\0'.repeat(32) });
  });
  test('firstHolding finds the first block where a monotone fact holds', async () => {
    expect(await r.firstHolding(1, 100, async (n) => n >= 37)).toBe(37);
    expect(await r.firstHolding(5, 5, async () => true)).toBe(5);
    expect(await r.firstHolding(1, 100, async () => true)).toBe(1);
  });
});

describe('out: Polkadex to Sepolia', () => {
  test('the newest request to Sepolia and the newest delivered one, its arrival block, time and relayer', async () => {
    const { px, reads } = polkadex({ head: 20_000, sends: { 19_000: [req(0, c(1))], 19_500: [req(1, c(2)), req(2, c(3), null)], 19_990: [req(3, c(4))] } });
    const sendTime = T0 + 19_500 * PX_MS;
    const arrivalBlock = Math.ceil((sendTime - T0) / 12_000) + 150;
    const sep = sepolia({ head: 20_100, delivered: [c(1), c(2)], handled: { [c(2)]: [{ block: arrivalBlock + 3, tx: '0xlate' }, { block: arrivalBlock, tx: '0xt' }, { block: arrivalBlock + 9, tx: '0xlater' }] }, senders: { '0xt': '0xrelayer' } });
    const rep = await r.outboundReport(px, sep, W);
    expect(rep.problem).toBeNull();
    expect(rep.newest).toEqual({ commitment: c(4), sent: { block: 19_990, time: T0 + 19_990 * PX_MS, ref: 'nonce 3' }, delivered: false, arrival: null });
    expect(rep.lastDelivered).toEqual({ commitment: c(2), sent: { block: 19_500, time: sendTime, ref: 'nonce 1' }, delivered: true,
      arrival: { block: arrivalBlock, time: T0 + arrivalBlock * 12_000, relayer: '0xrelayer', ref: '0xt' } });
    expect(sep.delivered).toHaveBeenCalledTimes(3); // every request in the window, not only down to the newest delivery (#157)
    expect(rep.oldestPending).toEqual(rep.newest);
    expect(reads.nonce).toBeLessThan(80);
  });
  test('a request this chain sent elsewhere is passed over; one with no matching event makes the direction unreadable (#157)', async () => {
    const { px } = polkadex({ head: 1000, sends: { 100: [req(0, c(1))], 900: [req(1, c(2), 99)] }, empty: [] });
    const sep = sepolia({ head: 5000, delivered: [c(1)] });
    const rep = await r.outboundReport(px, sep, W);
    expect(rep.newest!.commitment).toBe(c(1));
    expect(rep.lastDelivered!.arrival).toBeNull();
    const blind = polkadex({ head: 1000, sends: { 100: [req(0, c(1))], 900: [req(1, c(2))] }, empty: [900] });
    expect((await r.outboundReport(blind.px, sepolia({ head: 5000, delivered: [c(1)] }), W)).problem).toBe('Polkadex block 900: request 1 has no matching event');
    // One of two requests in a block is missing: the higher one, then the lower one.
    const two = [req(1, c(2)), req(2, c(3))];
    for (const [kept, missing] of [[two[0]!, 2], [two[1]!, 1]] as const) {
      const part = polkadex({ head: 1000, sends: { 100: [req(0, c(1))], 900: two } });
      vi.mocked(part.px.requests).mockImplementation(async (b) => (b.number === 900 ? [kept] : [req(0, c(1))]));
      const got = await r.outboundReport(part.px, sepolia({ head: 5000, delivered: [c(1), c(2), c(3)] }), W);
      expect(got.problem).toBe(`Polkadex block 900: request ${missing} has no matching event`);
    }
  });
  test('nothing sent in the window; more requests than the check can follow make the direction unreadable, never a pass', async () => {
    const quiet = polkadex({ head: 100_000, sends: { 10: [req(0, c(1))] } });
    expect(await r.outboundReport(quiet.px, sepolia({ head: 1 }), W)).toEqual({ direction: 'out', windowHours: 72, newest: null, lastDelivered: null, oldestPending: null, problem: null });
    const busy = polkadex({ head: 1000, sends: { 900: [req(1, c(2)), req(0, c(1)), req(2, c(3))] } });
    const sep = sepolia({ head: 10 });
    expect((await r.outboundReport(busy.px, sep, { ...W, messages: 2 })).problem).toBe('more than 2 messages in the window; use a smaller --relayer-hours');
    const all = await r.outboundReport(busy.px, sep, { ...W, messages: 3 });
    expect(all.problem).toBeNull();
    expect(all.newest!.commitment).toBe(c(3));
    expect(all.oldestPending?.commitment).toBe(c(1));
    expect(all.lastDelivered).toBeNull();
    const steps = polkadex({ head: 1000, sends: { 100: [req(0, c(1))], 900: [req(1, c(2), 99)] } });
    expect((await r.outboundReport(steps.px, sepolia({ head: 10, delivered: [c(1)] }), { ...W, steps: 1 })).problem).toBe('more than 1 blocks with requests in the window; use a smaller --relayer-hours');
    expect((await r.outboundReport(steps.px, sepolia({ head: 10, delivered: [c(1)] }), { ...W, steps: 2 })).problem).toBeNull();
  });
  test('a read that fails is the reason the direction cannot be observed', async () => {
    const { px } = polkadex({ head: 10, fail: 'State already discarded for 0x1' });
    expect((await r.outboundReport(px, sepolia({ head: 1 }), W)).problem).toBe('State already discarded for 0x1');
    const bad = polkadex({ head: 10 });
    (bad.px.finalized as any).mockRejectedValueOnce('plain');
    expect((await r.outboundReport(bad.px, sepolia({ head: 1 }), W)).problem).toBe('plain');
  });
  test('an arrival is searched from shortly before the send, in chunks, up to the head', async () => {
    const { px } = polkadex({ head: 100, sends: { 50: [req(0, c(1))] } });
    const sep = sepolia({ head: 30, delivered: [c(1)], handled: { [c(1)]: [{ block: 25, tx: '0xt' }] } });
    const rep = await r.outboundReport(px, sep, { ...W, chunk: 10 });
    expect(rep.lastDelivered!.arrival).toEqual({ block: 25, time: T0 + 25 * 12_000, relayer: null, ref: '0xt' });
    expect((sep.handled as any).mock.calls.map((x: unknown[]) => x.slice(1))).toEqual([[0, 9], [10, 19], [20, 29]]);
  });
});

describe('in: Sepolia to Polkadex', () => {
  test('the newest Sent log and the newest delivered one, the Polkadex block its receipt appeared in and the relayer', async () => {
    const sent: SentLog[] = [{ block: 9_000, tx: '0xold', commitment: c(1) }, { block: 19_000, tx: '0xmid', commitment: c(2) }, { block: 19_990, tx: '0xnew', commitment: c(3) }];
    const sep = sepolia({ head: 20_000, sent });
    const { px } = polkadex({ head: 30_000, receipts: { [c(2)]: 29_123, [c(1)]: 10 }, relayers: { [c(2)]: '0xrr' } });
    const rep = await r.inboundReport(px, sep, W);
    expect(rep.problem).toBeNull();
    expect(rep.newest).toEqual({ commitment: c(3), sent: { block: 19_990, time: T0 + 19_990 * 12_000, ref: '0xnew' }, delivered: false, arrival: null });
    expect(rep.lastDelivered).toEqual({ commitment: c(2), sent: { block: 19_000, time: T0 + 19_000 * 12_000, ref: '0xmid' }, delivered: true,
      arrival: { block: 29_123, time: T0 + 29_123 * PX_MS, relayer: '0xrr', ref: 'h29123' } });
    expect((sep.sent as any).mock.calls[0]).toEqual([20_001 - r.RELAYER.chunk, 20_000]); // the newest chunk of blocks first
  });
  test('every chunk of the window is read; a receipt older than the window has no arrival block', async () => {
    const sent: SentLog[] = [{ block: 3, tx: '0xa', commitment: c(1) }, { block: 4, tx: '0xb', commitment: c(2) }];
    const sep = sepolia({ head: 25, sent });
    const { px } = polkadex({ head: 30_000, receipts: { [c(2)]: 0 } });
    const rep = await r.inboundReport(px, sep, { ...W, chunk: 10 });
    expect((sep.sent as any).mock.calls).toEqual([[16, 25], [6, 15], [0, 5]]);
    expect(rep.newest!.commitment).toBe(c(2));
    expect(rep.lastDelivered!.arrival).toBeNull();
    expect(rep.oldestPending?.commitment).toBe(c(1));
    expect((await r.inboundReport(px, sep, { ...W, chunk: 10, messages: 1 })).problem).toBe('more than 1 messages in the window; use a smaller --relayer-hours');
  });
  test('nothing sent; a failed read', async () => {
    const { px } = polkadex({ head: 10 });
    expect(await r.inboundReport(px, sepolia({ head: 10 }), W)).toEqual({ direction: 'in', windowHours: 72, newest: null, lastDelivered: null, oldestPending: null, problem: null });
    expect((await r.inboundReport(px, sepolia({ head: 10, fail: 'move.rpc' }), W)).problem).toBe('move.rpc');
  });
});

describe('verdict, lines and refusals', () => {
  const NOW = T0 + 10 * 3_600_000;
  const msg = (at: number, delivered: boolean, arrival: r.Arrival | null = null): r.Message => ({ commitment: c(at), sent: { block: at, time: T0 + at * 60_000, ref: `ref ${at}` }, delivered, arrival });
  const rep = (over: Partial<r.DirectionReport>): r.DirectionReport => ({ direction: 'out', windowHours: 72, newest: null, lastDelivered: null, oldestPending: over.newest && !over.newest.delivered ? over.newest : null, problem: null, ...over });
  test('running, waiting, not observed, unreadable', () => {
    const done = msg(500, true);
    expect(r.verdict(rep({ newest: done, lastDelivered: done }), NOW)).toBe('running');
    expect(r.verdict(rep({ newest: msg(590, false), lastDelivered: done }), NOW)).toBe('running');
    expect(r.verdict(rep({ newest: msg(500, false), lastDelivered: msg(400, true) }), NOW)).toBe('waiting');
    expect(r.verdict(rep({ newest: msg(500, false), lastDelivered: msg(400, true) }), NOW, { stuckMinutes: 120 })).toBe('running');
    expect(r.verdict(rep({ newest: msg(500, false) }), NOW)).toBe('notObserved');
    expect(r.verdict(rep({ problem: 'x' }), NOW)).toBe('unreadable');
  });
  test('what is printed for each case', () => {
    const arrival = { block: 77, time: T0 + 500 * 60_000 + 31 * 60_000 + 12_000, relayer: '0xrelayer', ref: '0xt' };
    const d = msg(500, true, arrival);
    expect(r.reportLines(rep({ newest: d, lastDelivered: d }), NOW)).toEqual([
      'out (Polkadex to Sepolia), last 72 h of chain data:',
      `  last delivered: sent in Polkadex block 500 at 2026-12-01T08:20:00.000Z (ref 500), commitment ${c(500)}`,
      '  arrived in Sepolia block 77 at 2026-12-01T08:51:12.000Z, 31.2 min after sending, relayer 0xrelayer',
      '  RUNNING: the relayer delivered in this direction within the last 24 h',
    ]);
    const inLines = r.reportLines(rep({ direction: 'in', newest: msg(500, false), lastDelivered: msg(400, true, { ...arrival, relayer: null }) }), NOW);
    expect(inLines[0]).toBe('in (Sepolia to Polkadex), last 72 h of chain data:');
    expect(inLines[2]).toMatch(/^ {2}arrived in Polkadex block 77 at .*after sending$/);
    expect(inLines[3]).toBe(`  newest message: sent in Sepolia block 500 at 2026-12-01T08:20:00.000Z, not delivered 100 min later, commitment ${c(500)}`);
    expect(inLines[4]).toMatch(/^ {2}check by hand: recent ismp\.PostRequestHandled/);
    expect(inLines[5]).toBe('  WAITING: a message has waited over 60 min; the relayer may be stopped or may have dropped it');
    expect(r.reportLines(rep({ newest: d, lastDelivered: d, direction: 'in' }), NOW)[2]).toBe('  arrived in Polkadex block 77 at 2026-12-01T08:51:12.000Z, 31.2 min after sending, relayer 0xrelayer');
    const noArrival = msg(500, true);
    expect(r.reportLines(rep({ newest: noArrival, lastDelivered: noArrival }), NOW)[2]).toBe('  delivered (the Sepolia receipt exists), arrival block not found in the window');
    expect(r.reportLines(rep({}), NOW)).toEqual([
      'out (Polkadex to Sepolia), last 72 h of chain data:',
      '  no delivered message found, and no message sent in the window',
      '  check by hand: the Sepolia host contract on Sepolia Etherscan (its recent PostRequestHandled events), and the relayer server log for deliveries to Sepolia',
      '  NOT OBSERVED: no delivery seen in the window; try --relayer-hours with a larger number',
    ]);
    expect(r.reportLines(rep({ newest: msg(590, false) }), NOW)[1]).toBe('  no delivered message found in the window');
    expect(r.reportLines(rep({ problem: 'State already discarded' }), NOW)).toEqual([
      'out (Polkadex to Sepolia), last 72 h of chain data:',
      '  could not be read: State already discarded',
      '  check by hand: the Sepolia host contract on Sepolia Etherscan (its recent PostRequestHandled events), and the relayer server log for deliveries to Sepolia',
      '  UNREADABLE: the chain data needed was not available',
    ]);
  });
  test('a live leg needs RUNNING for its own direction only', () => {
    const d = msg(500, true);
    const running = rep({ newest: d, lastDelivered: d });
    const waiting = rep({ direction: 'in', newest: msg(100, false), lastDelivered: msg(50, true) });
    expect(r.relayerRefusals([running, waiting], ['out'], NOW)).toEqual([]);
    expect(r.relayerRefusals([running, waiting], ['out', 'in'], NOW)).toEqual(['the relayer check for in (Sepolia to Polkadex) is WAITING']);
    expect(r.relayerRefusals([running], ['in'], NOW)).toEqual(['the relayer check for in (Sepolia to Polkadex) is NOT OBSERVED']);
    expect(r.relayerRefusals([rep({ problem: 'x' })], ['out'], NOW)).toEqual(['the relayer check for out (Polkadex to Sepolia) is UNREADABLE']);
    expect(r.RELAYER).toMatchObject({ hours: 72, maxHours: 720, stuckMinutes: 60, maxAgeHours: 24, maxMaxAgeHours: 720 });
  });
  test('RUNNING needs the last delivery within the maximum age (default 24 h); older is NOT OBSERVED, or WAITING when the newest message waits', () => {
    const H = 3_600_000, LATER = T0 + 40 * H;
    // Sent 30 h before LATER, arrived 2 h after sending: 28 h old by its arrival.
    const old = msg(600, true, { block: 9, time: T0 + 12 * H, relayer: '0xr', ref: '0xt' });
    expect(r.verdict(rep({ newest: old, lastDelivered: old }), LATER)).toBe('notObserved');
    expect(r.stale(rep({ newest: old, lastDelivered: old }), LATER)).toBe(true);
    expect(r.verdict(rep({ newest: old, lastDelivered: old }), LATER, { maxAgeHours: 28 })).toBe('running');
    expect(r.verdict(rep({ newest: old, lastDelivered: old }), LATER, { maxAgeHours: 27 })).toBe('notObserved');
    // The arrival time counts when it is known: 23 h old by arrival is within 24 h although it was sent 25 h ago.
    const arrivedLate = msg(900, true, { block: 9, time: T0 + 17 * H, relayer: null, ref: null });
    expect(r.verdict(rep({ newest: arrivedLate, lastDelivered: arrivedLate }), T0 + 40 * H)).toBe('running');
    // No arrival found: the sending time counts, so an old message never passes for a recent delivery.
    const noArrival = msg(600, true);
    expect(r.verdict(rep({ newest: noArrival, lastDelivered: noArrival }), T0 + 10 * H + 24 * H + 1)).toBe('notObserved');
    expect(r.verdict(rep({ newest: noArrival, lastDelivered: noArrival }), T0 + 10 * H + 24 * H)).toBe('running');
    // A newer message waiting over the stuck limit is WAITING whatever the age.
    expect(r.verdict(rep({ newest: msg(2000, false), lastDelivered: old }), LATER)).toBe('waiting');
    // A newer message not yet waiting too long, with an old last delivery: NOT OBSERVED.
    expect(r.verdict(rep({ newest: msg(2390, false), lastDelivered: old }), LATER)).toBe('notObserved');
    expect(r.stale(rep({}), LATER)).toBe(false);
    const lines = r.reportLines(rep({ newest: old, lastDelivered: old }), LATER);
    expect(lines.at(-2)).toMatch(/^ {2}check by hand: /);
    expect(lines.at(-1)).toBe('  NOT OBSERVED: the last delivery seen is older than 24 h (--relayer-max-age-hours); the relayer may be stopped');
    expect(r.reportLines(rep({ newest: old, lastDelivered: old }), LATER, { maxAgeHours: 48 }).at(-1)).toBe('  RUNNING: the relayer delivered in this direction within the last 48 h');
    expect(r.reportLines(rep({ newest: msg(2000, false), lastDelivered: old }), LATER, { stuckMinutes: 30 }).at(-1)).toBe('  WAITING: a message has waited over 30 min; the relayer may be stopped or may have dropped it');
    expect(r.relayerRefusals([rep({ newest: old, lastDelivered: old })], ['out'], LATER)).toEqual(['the relayer check for out (Polkadex to Sepolia) is NOT OBSERVED']);
    expect(r.relayerRefusals([rep({ newest: old, lastDelivered: old })], ['out'], LATER, { maxAgeHours: 48 })).toEqual([]);
  });
});

describe('an older transfer that is stuck is found behind a newer delivery (#157)', () => {
  const MIN = 60_000;
  test('out: the newest request arrived, an older one did not: WAITING, and the lines name the older one', async () => {
    const { px } = polkadex({ head: 20_000, sends: { 19_000: [req(0, c(1))], 19_300: [req(1, c(2))], 19_900: [req(2, c(3))] } });
    const sep = sepolia({ head: 20_000, delivered: [c(1), c(3)], handled: { [c(3)]: [{ block: 19_920, tx: '0xt' }] } });
    const now = T0 + 20_000 * PX_MS;
    const rep = await r.outboundReport(px, sep, W);
    expect(rep.newest).toMatchObject({ commitment: c(3), delivered: true });
    expect(rep.lastDelivered?.commitment).toBe(c(3));
    expect(rep.oldestPending).toMatchObject({ commitment: c(2), delivered: false });
    expect(r.verdict(rep, now)).toBe('waiting');
    expect(r.relayerRefusals([rep], ['out'], now)).toEqual(['the relayer check for out (Polkadex to Sepolia) is WAITING']);
    const lines = r.reportLines(rep, now);
    expect(lines).toContain(`  oldest message not delivered: sent in Polkadex block 19300 at ${new Date(T0 + 19_300 * PX_MS).toISOString()}, not delivered 140 min later, commitment ${c(2)}`);
    expect(lines.at(-1)).toBe('  WAITING: a message has waited over 60 min; the relayer may be stopped or may have dropped it');
  });
  test('in: the newest message arrived, an older one did not: WAITING', async () => {
    const sent: SentLog[] = [{ block: 19_300, tx: '0xstuck', commitment: c(2) }, { block: 19_900, tx: '0xnew', commitment: c(3) }];
    const { px } = polkadex({ head: 20_000, receipts: { [c(3)]: 19_930 } });
    const rep = await r.inboundReport(px, sepolia({ head: 20_000, sent }), W);
    expect(rep.lastDelivered?.commitment).toBe(c(3));
    expect(rep.oldestPending).toMatchObject({ commitment: c(2), sent: { ref: '0xstuck' } });
    expect(r.verdict(rep, T0 + 20_000 * PX_MS)).toBe('waiting');
  });
  test('the oldest one decides when several wait; exactly 60 minutes is not yet too long', async () => {
    const { px } = polkadex({ head: 20_000, sends: { 19_700: [req(0, c(1))], 19_800: [req(1, c(2))], 19_900: [req(2, c(3))] } });
    const rep = await r.outboundReport(px, sepolia({ head: 20_000, delivered: [c(3)] }), W);
    expect(rep.oldestPending?.commitment).toBe(c(1));
    const sentAt = T0 + 19_700 * PX_MS;
    expect(r.verdict(rep, sentAt + 60 * MIN)).toBe('running');
    expect(r.verdict(rep, sentAt + 60 * MIN + 1)).toBe('waiting');
  });
  test('in: two messages in one Sepolia block: the later log is the newest', async () => {
    const sent: SentLog[] = [{ block: 19_990, tx: '0xa', commitment: c(1) }, { block: 19_990, tx: '0xb', commitment: c(2) }];
    const rep = await r.inboundReport(polkadex({ head: 20_000 }).px, sepolia({ head: 20_000, sent }), W);
    expect(rep.newest?.commitment).toBe(c(2));
    expect(rep.oldestPending?.commitment).toBe(c(1));
  });
  test('in: the sending time is read only for the messages the report names or that wait', async () => {
    const sent: SentLog[] = [1, 2, 3, 4, 5].map((n) => ({ block: 19_000 + n, tx: `0x${n}`, commitment: c(n) }));
    const sep = sepolia({ head: 20_000, sent });
    const { px } = polkadex({ head: 20_000, receipts: { [c(1)]: 19_500, [c(3)]: 19_500, [c(4)]: 19_500, [c(5)]: 19_500 } });
    const rep = await r.inboundReport(px, sep, W);
    expect(rep.oldestPending?.commitment).toBe(c(2));
    expect(vi.mocked(sep.time).mock.calls.map(([n]) => n)).toEqual([19_005, 19_002]);
  });
  test.each(['search', 'receipts'] as const)('out: past the shared deadline nothing more is read (%s), so the runner never has to kill the check', async (where) => {
    let now = 0;
    const { px } = polkadex({ head: 20_000, sends: { 19_000: [req(0, c(1))], 19_500: [req(1, c(2))] } });
    const sep = sepolia({ head: 20_000, delivered: [c(1), c(2)] });
    if (where === 'search') vi.mocked(px.requests).mockImplementationOnce(async () => { now = 100; return [req(1, c(2))]; });
    else vi.mocked(sep.delivered).mockImplementationOnce(async () => { now = 100; return true; });
    const rep = await r.outboundReport(px, sep, { ...W, now: () => now, deadline: 100 });
    expect(rep.problem).toBe('move.rpc');
    expect(vi.mocked(px.requests)).toHaveBeenCalledTimes(where === 'search' ? 1 : 2);
    expect(vi.mocked(sep.delivered)).toHaveBeenCalledTimes(where === 'search' ? 0 : 1);
  });
  test.each(['out', 'in'] as const)('%s: the search for a block stops at the shared deadline too', async (way) => {
    let now = 0, searched = 0;
    const { px } = polkadex({ head: 20_000, sends: { 19_000: [req(0, c(1))] }, receipts: { [c(1)]: 19_500 } });
    const before = 1; // both read the block at the start of the window first
    vi.mocked(px.block).mockImplementation(async (n) => { if (++searched > before) now += 60; return { number: n, hash: `h${n}` }; });
    const w = { ...W, now: () => now, deadline: 100 };
    const sep = sepolia({ head: 20_000, sent: [{ block: 19_000, tx: '0xa', commitment: c(1) }], delivered: [c(1)] });
    const rep = await (way === 'out' ? r.outboundReport(px, sep, w) : r.inboundReport(px, sep, w));
    expect(rep.problem).toBe('move.rpc');
    expect(searched).toBe(before + 2);
  });
  test('in: past the shared deadline no more receipts are read', async () => {
    let now = 0;
    const sent: SentLog[] = [{ block: 19_000, tx: '0xa', commitment: c(1) }, { block: 19_500, tx: '0xb', commitment: c(2) }];
    const { px } = polkadex({ head: 20_000 });
    vi.mocked(px.received).mockImplementationOnce(async () => { now = 100; return true; });
    expect((await r.inboundReport(px, sepolia({ head: 20_000, sent }), { ...W, now: () => now, deadline: 100 })).problem).toBe('move.rpc');
    expect(vi.mocked(px.received)).toHaveBeenCalledTimes(1);
  });
  test('more than five requests are followed, so a stuck one is not lost behind a busy hour', async () => {
    const sends: Record<number, Request[]> = { 19_000: [req(0, c(1))] };
    for (let n = 1; n <= 8; n++) sends[19_800 + n * 10] = [req(n, c(n + 1))];
    const { px } = polkadex({ head: 20_000, sends });
    const rep = await r.outboundReport(px, sepolia({ head: 20_000, delivered: [2, 3, 4, 5, 6, 7, 8, 9].map(c) }), W);
    expect(rep.problem).toBeNull();
    expect(rep.oldestPending?.commitment).toBe(c(1));
  });
});

describe('the public Sepolia gateway reads at most 1,400 blocks of logs at a time without an access key (#335)', () => {
  const LIMIT = 1400;
  /** Like the gateway: a log read over more than LIMIT blocks is refused with its own message. */
  function capped(sep: SepoliaHistory): SepoliaHistory {
    const refuse = (from: number, to: number): void => {
      if (to - from + 1 > LIMIT) throw new Error(`Block range too large: maximum ${LIMIT} blocks without an access key.`);
    };
    const { sent, handled } = sep;
    sep.sent = vi.fn(async (from: number, to: number) => { refuse(from, to); return sent(from, to); });
    sep.handled = vi.fn(async (x: string, from: number, to: number) => { refuse(from, to); return handled(x, from, to); });
    return sep;
  }
  /** The widest block range asked for, from each call's first and last block. */
  const widest = (ranges: (readonly [number, number])[]): number => Math.max(...ranges.map(([from, to]) => to - from + 1));

  test('out: the arrival of a delivery sent hours ago is still found', async () => {
    const { px } = polkadex({ head: 20_000, sends: { 10_000: [req(0, c(1))] } });
    const sep = capped(sepolia({ head: 20_100, delivered: [c(1)], handled: { [c(1)]: [{ block: 15_000, tx: '0xt' }] }, senders: { '0xt': '0xrelayer' } }));
    const rep = await r.outboundReport(px, sep, W);
    expect(rep.problem).toBeNull();
    expect(rep.lastDelivered?.arrival).toMatchObject({ block: 15_000, relayer: '0xrelayer', ref: '0xt' });
    expect(widest(vi.mocked(sep.handled).mock.calls.map(([, from, to]) => [from, to] as const))).toBeLessThanOrEqual(LIMIT);
  });

  test('in: the newest Sent log is still found', async () => {
    const sep = capped(sepolia({ head: 20_000, sent: [{ block: 19_990, tx: '0xnew', commitment: c(3) }] }));
    const { px } = polkadex({ head: 30_000 });
    const rep = await r.inboundReport(px, sep, W);
    expect(rep.problem).toBeNull();
    expect(rep.newest?.commitment).toBe(c(3));
    expect(widest(vi.mocked(sep.sent).mock.calls.map(([from, to]) => [from, to] as const))).toBeLessThanOrEqual(LIMIT);
  });
});

describe('a gateway that rate limits or narrows its log range does not leave blocks unread (#335 follow-ups)', () => {
  /** How the daily Sepolia transport fails: one message for every failure, the HTTP status or JSON-RPC error as the cause. */
  const failure = (cause: object) => new Error('move.rpc', { cause });
  const range = ([from, to]: readonly number[]) => [from!, to!] as const;
  /** Log reads over these ranges fail with `fails` (in turn, the last one for every later read) until `times` reads have failed. */
  function flaky(sep: SepoliaHistory, which: 'sent' | 'handled', at: (from: number, to: number) => boolean, fails: unknown[], times = Infinity): SepoliaHistory {
    let failed = 0;
    if (which === 'sent') {
      const sent = sep.sent;
      sep.sent = vi.fn(async (from: number, to: number) => {
        if (at(from, to) && failed < times) throw fails[Math.min(failed++, fails.length - 1)];
        return sent(from, to);
      });
    } else {
      const handled = sep.handled;
      sep.handled = vi.fn(async (x: string, from: number, to: number) => {
        if (at(from, to) && failed < times) throw fails[Math.min(failed++, fails.length - 1)];
        return handled(x, from, to);
      });
    }
    return sep;
  }
  const sentCalls = (sep: SepoliaHistory) => vi.mocked(sep.sent).mock.calls.map(range);
  const handledCalls = (sep: SepoliaHistory) => vi.mocked(sep.handled).mock.calls.map(([, from, to]) => range([from, to]));

  test.each([
    ['HTTP 429', failure({ status: 429 })],
    ['JSON-RPC -32005', failure({ code: -32005, message: 'limit exceeded' })],
    ['JSON-RPC -32005 without rate text', failure({ code: -32005, message: 'busy' })],
    ['JSON-RPC -32029 without rate text', failure({ code: -32029, message: 'busy' })],
    ['a "rate limit" message', new Error('Your app has exceeded its rate limit')],
    ['a "too many requests" message', 'Too Many Requests'],
  ])('in: %s twice, then an answer: the same range is read again after 1 s and 2 s, and the report is fine', async (_name, fail) => {
    const sep = flaky(sepolia({ head: 20_000, sent: [{ block: 19_990, tx: '0xnew', commitment: c(3) }] }), 'sent', (_f, to) => to === 20_000, [fail], 2);
    const { px } = polkadex({ head: 30_000 });
    const sleep = vi.fn(async (_ms: number) => {});
    const w = { ...W, sleep };
    const rep = await r.inboundReport(px, sep, w);
    expect(rep.problem).toBeNull();
    expect(rep.newest?.commitment).toBe(c(3));
    expect(sentCalls(sep).filter(([, to]) => to === 20_000)).toEqual([[19_001, 20_000], [19_001, 20_000], [19_001, 20_000]]);
    expect(sleep.mock.calls).toEqual([[1000], [2000]]);
  });

  test('out: a rate limited arrival search is tried again too, and finds the arrival', async () => {
    const { px } = polkadex({ head: 20_000, sends: { 10_000: [req(0, c(1))] } });
    const sep = flaky(sepolia({ head: 20_100, delivered: [c(1)], handled: { [c(1)]: [{ block: 15_000, tx: '0xt' }] } }), 'handled', () => true, [failure({ status: 429 })], 1);
    const rep = await r.outboundReport(px, sep, W);
    expect(rep.problem).toBeNull();
    expect(rep.lastDelivered?.arrival).toMatchObject({ block: 15_000, ref: '0xt' });
    const calls = handledCalls(sep);
    expect(calls[0]).toEqual(calls[1]);
  });

  test('a rate limit that lasts: 3 reads of that range, then the read problem as before (UNREADABLE), no blocks skipped', async () => {
    const sep = flaky(sepolia({ head: 20_000, sent: [{ block: 100, tx: '0xold', commitment: c(3) }] }), 'sent', (_f, to) => to === 19_000, [failure({ status: 429 })]);
    const { px } = polkadex({ head: 30_000 });
    const sleep = vi.fn(async (_ms: number) => {});
    const w = { ...W, sleep };
    const rep = await r.inboundReport(px, sep, w);
    expect(rep.problem).toBe('move.rpc');
    expect(r.verdict(rep, T0)).toBe('unreadable');
    expect(sentCalls(sep)).toEqual([[19_001, 20_000], [18_001, 19_000], [18_001, 19_000], [18_001, 19_000]]);
    expect(sleep.mock.calls).toEqual([[1000], [2000]]);
    const out = flaky(sepolia({ head: 20_100, delivered: [c(1)] }), 'handled', () => true, [failure({ code: -32005, message: 'rate limit' })]);
    const rep2 = await r.outboundReport(polkadex({ head: 20_000, sends: { 10_000: [req(0, c(1))] } }).px, out, { ...W, sleep } as typeof W);
    expect(rep2.problem).toBe('move.rpc');
    expect(out.handled).toHaveBeenCalledTimes(3);
  });

  test.each([
    ['an HTTP 503', failure({ status: 503 })],
    ['a JSON-RPC error that is neither', failure({ code: -32000, message: 'header not found' })],
    ['a timeout', new Error('the Sepolia history read (sent) timed out')],
    ['a bare failure', 'plain'],
    ['an empty cause', failure({})],
    ['a cause that is not an object', new Error('move.rpc', { cause: 'x' })],
  ])('%s is not tried again: one read, the problem as before', async (_name, fail) => {
    const sep = flaky(sepolia({ head: 20_000 }), 'sent', () => true, [fail]);
    const sleep = vi.fn(async (_ms: number) => {});
    const w = { ...W, sleep };
    const rep = await r.inboundReport(polkadex({ head: 30_000 }).px, sep, w);
    expect(rep.problem).toBe(fail instanceof Error ? fail.message : fail);
    expect(sep.sent).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  /** A gateway that refuses log reads over more than `limit` blocks with `refusal`. */
  function narrower(sep: SepoliaHistory, limit: number, refusal: unknown = new Error(`Block range too large: maximum ${limit} blocks without an access key.`)): SepoliaHistory {
    const over = (from: number, to: number) => to - from + 1 > limit;
    flaky(sep, 'sent', over, [refusal]);
    return flaky(sep, 'handled', over, [refusal]);
  }
  /** The accepted reads cover exactly [low, high], each block once, each read at most `limit` blocks. */
  function coversOnce(ranges: (readonly [number, number])[], limit: number, low: number, high: number): void {
    const ok = ranges.filter(([from, to]) => to - from + 1 <= limit).sort((x, y) => x[0] - y[0]);
    for (const [from, to] of ok) expect(to - from + 1).toBeLessThanOrEqual(limit);
    expect(ok[0]![0]).toBe(low);
    expect(ok.at(-1)![1]).toBe(high);
    for (let i = 1; i < ok.length; i++) expect(ok[i]![0]).toBe(ok[i - 1]![1] + 1);
  }

  test.each([
    ['Block range too large', (n: number) => new Error(`Block range too large: maximum ${n} blocks without an access key.`)],
    ['query returned more than', () => failure({ code: -32005, message: 'query returned more than 10000 results' })],
    ['exceed maximum block range', () => failure({ code: -32000, message: 'exceed maximum block range: 500' })],
    ['-32614', () => failure({ code: -32614, message: 'eth_getLogs is limited' })],
    ['-32602 naming the range', () => failure({ code: -32602, message: 'Log response size exceeded. You can make eth_getLogs requests with up to a 500 block range' })],
  ])('in: a gateway capped at 500 blocks (%s): the range is halved once, every block read exactly once, nothing past the window', async (_name, refusal) => {
    const sep = narrower(sepolia({ head: 30_000, sent: [{ block: 12_345, tx: '0xs', commitment: c(9) }] }), 500, refusal(500));
    const { px } = polkadex({ head: 30_000 });
    const rep = await r.inboundReport(px, sep, W);
    expect(rep.problem).toBeNull();
    expect(rep.newest?.commitment).toBe(c(9));
    const calls = sentCalls(sep), low = 30_000 - 72 * 300;
    expect(calls.filter(([from, to]) => to - from + 1 > 500)).toEqual([[29_001, 30_000]]);
    coversOnce(calls, 500, low, 30_000);
    for (const [from, to] of calls) { expect(from).toBeGreaterThanOrEqual(low); expect(to).toBeLessThanOrEqual(30_000); }
  });

  test('out: retry from the first refused block and find an arrival in the first smaller range', async () => {
    const { px } = polkadex({ head: 20_000, sends: { 10_000: [req(0, c(1))] } });
    const sep = narrower(sepolia({ head: 20_100, delivered: [c(1)], handled: { [c(1)]: [{ block: 10_001, tx: '0xt' }] } }), 500);
    const rep = await r.outboundReport(px, sep, W);
    expect(rep.problem).toBeNull();
    // The search starts 50 blocks before the send. The accepted read must start there too.
    expect(handledCalls(sep)).toEqual([[9_950, 10_949], [9_950, 10_449]]);
    expect(rep.lastDelivered?.arrival).toMatchObject({ block: 10_001, ref: '0xt' });
  });

  test('a 300 block cap: the chunk halves to 500 (the minimum) and no lower, so both directions end UNREADABLE with the refusal, never reading under 500 blocks', async () => {
    const out = narrower(sepolia({ head: 20_100, delivered: [c(1)], handled: { [c(1)]: [{ block: 15_000, tx: '0xt' }] } }), 300);
    const rep = await r.outboundReport(polkadex({ head: 20_000, sends: { 10_000: [req(0, c(1))] } }).px, out, W);
    expect(rep.problem).toBe('Block range too large: maximum 300 blocks without an access key.');
    expect(r.verdict(rep, T0)).toBe('unreadable');
    expect(handledCalls(out).map(([from, to]) => to - from + 1)).toEqual([1000, 500]);
    const inb = narrower(sepolia({ head: 30_000, sent: [{ block: 29_990, tx: '0xs', commitment: c(9) }] }), 300);
    const rep2 = await r.inboundReport(polkadex({ head: 30_000 }).px, inb, W);
    expect(rep2.problem).toBe('Block range too large: maximum 300 blocks without an access key.');
    expect(r.verdict(rep2, T0)).toBe('unreadable');
    expect(sentCalls(inb)).toEqual([[29_001, 30_000], [29_501, 30_000]]);
  });

  test('a short last range that is refused is halved too, but never below 500 blocks; a refusal at 500 is the problem', async () => {
    // Window 21,601 blocks: after 21 reads of 1,000 the last range, [8400, 9000], is 601 blocks; a gateway refusing it
    // is then read newest first in ranges of 500 (half of 601 is under the minimum), down to the window's first block and not past it.
    const low = 30_000 - 72 * 300;
    const tail = flaky(sepolia({ head: 30_000 }), 'sent', (from, to) => from === low && to - from + 1 > 500, [new Error('Block range too large')]);
    expect((await r.inboundReport(polkadex({ head: 30_000 }).px, tail, W)).problem).toBeNull();
    const tailCalls = sentCalls(tail);
    expect(tailCalls.slice(-3)).toEqual([[8400, 9000], [8501, 9000], [8400, 8500]]);
    coversOnce(tailCalls.filter(([from, to]) => !(from === 8400 && to === 9000)), 1000, low, 30_000);
    // A 120 block cap: 1,000 and 500 are refused; 250 is never asked for.
    const sep = narrower(sepolia({ head: 30_000 }), 120);
    const bad = await r.inboundReport(polkadex({ head: 30_000 }).px, sep, W);
    expect(bad.problem).toBe('Block range too large: maximum 120 blocks without an access key.');
    expect(sentCalls(sep).map(([from, to]) => to - from + 1)).toEqual([1000, 500]);
  });

  test('the public gateway\'s refusal says the range only in `data` under -32602 invalid params: that is a range refusal, and the chunk halves', async () => {
    const tenderly = failure({ code: -32602, message: 'invalid params', data: 'Block range too large: maximum 1400 blocks without an access key. Try [0xbc9519, 0xbc9a91], or use an access key for larger ranges.' });
    expect(r.refusal(tenderly)).toBe('range');
    // -32602 alone (or naming something else) is not a refusal: invalid params has many causes.
    expect(r.refusal(failure({ code: -32602, message: 'invalid params', data: 'invalid argument 0: hex string has odd length' }))).toBeNull();
    expect(r.refusal(failure({ code: -32602, message: 'invalid params', data: 42 }))).toBeNull();
    const sep = narrower(sepolia({ head: 30_000, sent: [{ block: 12_345, tx: '0xs', commitment: c(9) }] }), 1400, tenderly);
    const rep = await r.inboundReport(polkadex({ head: 30_000 }).px, sep, { ...W, chunk: 2000 });
    expect(rep.problem).toBeNull();
    expect(rep.newest?.commitment).toBe(c(9));
    const calls = sentCalls(sep);
    expect(calls.filter(([from, to]) => to - from + 1 > 1400)).toEqual([[28_001, 30_000]]);
    coversOnce(calls, 1000, 30_000 - 72 * 300, 30_000);
  });

  /** A clock that moves `step` ms on with every log read. */
  function ticking(sep: SepoliaHistory, step: number) {
    let t = T0;
    const { sent, handled } = sep;
    sep.sent = vi.fn(async (from: number, to: number) => { t += step; return sent(from, to); });
    sep.handled = vi.fn(async (x: string, from: number, to: number) => { t += step; return handled(x, from, to); });
    return { sep, now: () => t };
  }

  test('a scan past its deadline stops before the next read and is UNREADABLE (move.rpc), not killed by the daily runner', async () => {
    // In: 22 reads would cover the window; at 100 s a read the 420 s deadline passes after the 5th, and no 6th read is made.
    const inb = ticking(sepolia({ head: 30_000 }), 100_000);
    const w = { ...W, now: inb.now };
    const rep = await r.inboundReport(polkadex({ head: 30_000 }).px, inb.sep, w);
    expect(rep.problem).toBe('move.rpc');
    expect(r.verdict(rep, T0)).toBe('unreadable');
    expect(inb.sep.sent).toHaveBeenCalledTimes(5);
    // An explicit deadline (the script shares one across both directions) is kept: 250 s at 100 s a read is 3 reads.
    const given = ticking(sepolia({ head: 30_000 }), 100_000);
    const w2 = { ...W, now: given.now, deadline: T0 + 250_000 };
    const rep2 = await r.inboundReport(polkadex({ head: 30_000 }).px, given.sep, w2);
    expect(rep2.problem).toBe('move.rpc');
    expect(given.sep.sent).toHaveBeenCalledTimes(3);
    // Out: the arrival search stops the same way.
    const out = ticking(sepolia({ head: 20_100, delivered: [c(1)] }), 100_000);
    const w3 = { ...W, now: out.now };
    const rep3 = await r.outboundReport(polkadex({ head: 20_000, sends: { 10_000: [req(0, c(1))] } }).px, out.sep, w3);
    expect(rep3.problem).toBe('move.rpc');
    expect(out.sep.handled).toHaveBeenCalledTimes(5);
    // A rate limited read is not read again once the deadline has passed.
    const slow = flaky(sepolia({ head: 30_000 }), 'sent', () => true, [failure({ status: 429 })]);
    let t = T0;
    const sleep = vi.fn(async (ms: number) => { t += ms * 1000; });
    const w4 = { ...W, now: () => t, sleep };
    const rep4 = await r.inboundReport(polkadex({ head: 30_000 }).px, slow, w4);
    expect(rep4.problem).toBe('move.rpc');
    expect(slow.sent).toHaveBeenCalledTimes(1);
    // A scan that ends in time is unaffected.
    const fast = ticking(sepolia({ head: 30_000, sent: [{ block: 29_990, tx: '0xs', commitment: c(9) }] }), 1000);
    const w5 = { ...W, now: fast.now };
    expect((await r.inboundReport(polkadex({ head: 30_000 }).px, fast.sep, w5)).problem).toBeNull();
  });

  test('the refusals recognised are kept in one list', () => {
    const lib: typeof r & Partial<{ LOG_REFUSALS: readonly { kind: string }[]; refusal: (e: unknown) => string | null }> = r;
    expect(lib.LOG_REFUSALS?.map((x) => x.kind)).toEqual(['range', 'rate']);
    const refusal = lib.refusal ?? (() => undefined);
    expect(refusal(new Error('Block range too large'))).toBe('range');
    expect(refusal(failure({ status: 429 }))).toBe('rate');
    expect(refusal(failure({ status: 500 }))).toBeNull();
    expect(refusal(null)).toBeNull();
    expect(r.RELAYER).toMatchObject({ retryMs: [1000, 2000], minChunk: 500, scanMs: 420_000 });
  });
});
