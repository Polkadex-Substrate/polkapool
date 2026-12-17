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
    expect(sep.delivered).toHaveBeenCalledTimes(2);
    expect(reads.nonce).toBeLessThan(80);
  });
  test('a request this chain sent elsewhere is passed over; a block whose events cannot be matched steps back one nonce', async () => {
    const { px } = polkadex({ head: 1000, sends: { 100: [req(0, c(1))], 900: [req(1, c(2), 99)] }, empty: [] });
    const sep = sepolia({ head: 5000, delivered: [c(1)] });
    const rep = await r.outboundReport(px, sep, W);
    expect(rep.newest!.commitment).toBe(c(1));
    expect(rep.lastDelivered!.arrival).toBeNull();
    const blind = polkadex({ head: 1000, sends: { 100: [req(0, c(1))], 900: [req(1, c(2))] }, empty: [900] });
    const rb = await r.outboundReport(blind.px, sepolia({ head: 5000, delivered: [c(1)] }), W);
    expect(rb.newest!.commitment).toBe(c(1));
  });
  test('nothing sent in the window; at most `messages` followed; the step bound holds', async () => {
    const quiet = polkadex({ head: 100_000, sends: { 10: [req(0, c(1))] } });
    expect(await r.outboundReport(quiet.px, sepolia({ head: 1 }), W)).toEqual({ direction: 'out', windowHours: 72, newest: null, lastDelivered: null, problem: null });
    const busy = polkadex({ head: 1000, sends: { 900: [req(1, c(2)), req(0, c(1)), req(2, c(3))] } });
    const sep = sepolia({ head: 10 });
    const rep = await r.outboundReport(busy.px, sep, { ...W, messages: 2 });
    expect(rep.newest!.commitment).toBe(c(3));
    expect(sep.delivered).toHaveBeenCalledTimes(2);
    expect(rep.lastDelivered).toBeNull();
    const steps = polkadex({ head: 1000, sends: { 100: [req(0, c(1))], 900: [req(1, c(2), 99)] } });
    expect((await r.outboundReport(steps.px, sepolia({ head: 10, delivered: [c(1)] }), { ...W, steps: 1 })).newest).toBeNull();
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
  test('older chunks are read until enough messages are found; a receipt older than the window has no arrival block', async () => {
    const sent: SentLog[] = [{ block: 3, tx: '0xa', commitment: c(1) }, { block: 4, tx: '0xb', commitment: c(2) }];
    const sep = sepolia({ head: 25, sent });
    const { px } = polkadex({ head: 30_000, receipts: { [c(2)]: 0 } });
    const rep = await r.inboundReport(px, sep, { ...W, chunk: 10, messages: 1 });
    expect((sep.sent as any).mock.calls).toEqual([[16, 25], [6, 15], [0, 5]]);
    expect(rep.newest!.commitment).toBe(c(2));
    expect(rep.lastDelivered!.arrival).toBeNull();
  });
  test('nothing sent; a failed read', async () => {
    const { px } = polkadex({ head: 10 });
    expect(await r.inboundReport(px, sepolia({ head: 10 }), W)).toEqual({ direction: 'in', windowHours: 72, newest: null, lastDelivered: null, problem: null });
    expect((await r.inboundReport(px, sepolia({ head: 10, fail: 'move.rpc' }), W)).problem).toBe('move.rpc');
  });
});

describe('verdict, lines and refusals', () => {
  const NOW = T0 + 10 * 3_600_000;
  const msg = (at: number, delivered: boolean, arrival: r.Arrival | null = null): r.Message => ({ commitment: c(at), sent: { block: at, time: T0 + at * 60_000, ref: `ref ${at}` }, delivered, arrival });
  const rep = (over: Partial<r.DirectionReport>): r.DirectionReport => ({ direction: 'out', windowHours: 72, newest: null, lastDelivered: null, problem: null, ...over });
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
    expect(inLines[5]).toBe('  WAITING: the newest message has waited over 60 min; the relayer may be stopped');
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
    expect(r.reportLines(rep({ newest: msg(2000, false), lastDelivered: old }), LATER, { stuckMinutes: 30 }).at(-1)).toBe('  WAITING: the newest message has waited over 30 min; the relayer may be stopped');
    expect(r.relayerRefusals([rep({ newest: old, lastDelivered: old })], ['out'], LATER)).toEqual(['the relayer check for out (Polkadex to Sepolia) is NOT OBSERVED']);
    expect(r.relayerRefusals([rep({ newest: old, lastDelivered: old })], ['out'], LATER, { maxAgeHours: 48 })).toEqual([]);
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
