// Pure parts of the relayer check in scripts/spikes/bridge-live-roundtrip.mjs
// (issue #168: does the testnet relayer deliver between Polkadex testnet and
// Sepolia?). Import-free and global-free: the script hands in readers over
// the two networks and the clock; this module decides what to read, in which
// order, and what the answer is. Unit tested at 100%
// (test/unit/roundtripRelayer.test.ts).
//
// Out (Polkadex to Sepolia): the ISMP pallet counts the requests it has sent
// (Ismp.Nonce). A binary search over final blocks finds the block where the
// count last rose, that block's Ismp.Request events name the destination and
// the commitment, and the Sepolia host's requestReceipts(commitment) says
// whether it was delivered (the same read the app makes). The arrival block is
// the host log whose first topic after the signature is the commitment.
// In (Sepolia to Polkadex): the route contracts' Sent logs on Sepolia give the
// commitment; the ISMP child trie's RequestReceipts on Polkadex says whether
// it was delivered (the same read the app makes), and a binary search over
// final blocks finds the block where that receipt appeared.

export type Direction = 'out' | 'in';
export interface Block { number: number; hash: string }
/** One Ismp.Request event: the destination when it is an Ethereum chain, the nonce and the commitment. */
export interface Request { destEvm: number | null; nonce: bigint; commitment: string }
export interface PolkadexHistory {
  finalized(): Promise<Block>;
  block(n: number): Promise<Block>;
  /** Ismp.Nonce at the block: how many requests this chain has sent. */
  nonce(b: Block): Promise<bigint>;
  /** Timestamp.Now at the block, in ms. */
  time(b: Block): Promise<number>;
  requests(b: Block): Promise<Request[]>;
  /** The ISMP RequestReceipts entry for this commitment exists at the block. */
  received(b: Block, commitment: string): Promise<boolean>;
  /** The relayer named by the block's Ismp.PostRequestHandled event for this commitment. */
  relayerOf(b: Block, commitment: string): Promise<string | null>;
}
export interface SentLog { block: number; tx: string; commitment: string }
export interface SepoliaHistory {
  head(): Promise<{ number: number; time: number }>;
  time(n: number): Promise<number>;
  /** The route contracts' Sent logs to Polkadex in [from, to]. */
  sent(from: number, to: number): Promise<SentLog[]>;
  /** The host's request receipt for this commitment, at a final block. */
  delivered(commitment: string): Promise<boolean>;
  /** The host's logs whose first indexed topic is this commitment, in [from, to]. */
  handled(commitment: string, from: number, to: number): Promise<{ block: number; tx: string }[]>;
  /** The account that sent a transaction (the relayer for a delivery). */
  sender(tx: string): Promise<string | null>;
}
export interface Arrival { block: number; time: number; relayer: string | null; ref: string | null }
export interface Message {
  commitment: string;
  sent: { block: number; time: number; ref: string };
  delivered: boolean;
  arrival: Arrival | null;
}
export interface DirectionReport { direction: Direction; windowHours: number; newest: Message | null; lastDelivered: Message | null; oldestPending: Message | null; problem: string | null }
export type Verdict = 'running' | 'waiting' | 'notObserved' | 'unreadable';

export const RELAYER = Object.freeze({
  /** Default and largest look-back, in hours of chain time. */
  hours: 72, maxHours: 720,
  /** At most this many messages are followed per direction; more in the window is a problem, never a pass (#157). */
  messages: 50,
  /** A message still undelivered after this long counts as waiting, also when a newer one was delivered (#157). */
  stuckMinutes: 60,
  /** RUNNING needs the last delivery seen to be at most this old: default and largest, in hours. */
  maxAgeHours: 24, maxMaxAgeHours: 720,
  /** Sepolia blocks per eth_getLogs query: the public gateway refuses more than 1,400 without an access key (#335). Sepolia makes a block every 12 s. */
  chunk: 1000, sepoliaBlockMs: 12_000,
  /** The widest range that gateway serves; a refusal still halves it. The script reads in this one to finish in time (#157). */
  widestChunk: 1400,
  /**
   * A range refusal halves the chunk, down to this many blocks (the gateway's cap can change, #335). Not lower: at
   * the daily transport's 2 s a read, a 336 h window (100,800 blocks) in 500 block reads already takes about 400 s.
   */
  minChunk: 500,
  /**
   * The reads of one relayer check stop after this long and the direction is UNREADABLE (#335 review, #157).
   * relayerCheck shares one deadline across both directions: the daily runner kills the script at 600 s, which
   * leaves 180 s for connecting, the route and status checks, a read already under way (60 s at most) and the output.
   */
  scanMs: 420_000,
  /** Waits before reading a rate limited log range again: at most this many tries more, then the read problem stands (#335). */
  retryMs: Object.freeze([1000, 2000]),
  /** Extra Sepolia blocks searched before the estimated arrival block. */
  margin: 50,
  /** Upper bound on the Polkadex blocks with requests searched in the window; more is a problem, never a pass (#157). */
  steps: 100,
});

/** A little-endian unsigned integer from SCALE storage bytes; absent storage is 0 (a ValueQuery default). */
export function leUint(raw: string | null | undefined): bigint {
  if (raw === null || raw === undefined || raw === '0x') return 0n;
  if (!/^0x(?:[0-9a-fA-F]{2})+$/.test(raw)) throw new Error('storage value is not hex');
  let v = 0n;
  for (let i = raw.length - 2; i >= 2; i -= 2) v = (v << 8n) + BigInt(parseInt(raw.slice(i, i + 2), 16));
  return v;
}

/**
 * A route contract's Sent log data (address from, bytes to, string dest,
 * uint256 amount, bytes32 commitment, all in the data): the commitment, as
 * the app reads it, and the destination state machine. Null when it does not
 * have that shape.
 */
export function sentData(data: string): { commitment: string; dest: string } | null {
  if (!/^0x(?:[0-9a-fA-F]{64})+$/.test(data)) return null;
  const h = data.slice(2).toLowerCase(), words = h.length / 64;
  if (words < 5) return null;
  const at = (i: number): bigint => BigInt(`0x${h.slice(i * 64, (i + 1) * 64)}`);
  const offset = at(2);
  if (offset % 32n !== 0n || offset / 32n > BigInt(words - 1)) return null;
  const start = Number(offset / 32n), length = at(start);
  if (length > BigInt((words - start - 1) * 32)) return null;
  const bytes = h.slice((start + 1) * 64, (start + 1) * 64 + Number(length) * 2);
  let dest = '';
  for (let i = 0; i < bytes.length; i += 2) dest += String.fromCharCode(parseInt(bytes.slice(i, i + 2), 16));
  return { commitment: `0x${h.slice(256, 320)}`, dest };
}

/** The smallest n in [low, high] for which `holds` is true; `holds(high)` must be true and `holds` monotone. */
export async function firstHolding(low: number, high: number, holds: (n: number) => Promise<boolean>): Promise<number> {
  let a = low, z = high;
  while (a < z) {
    const mid = Math.floor((a + z) / 2);
    if (await holds(mid)) z = mid; else a = mid + 1;
  }
  return a;
}

/**
 * `sleep` waits between tries of a rate limited log read; the script passes a real one. With a clock (`now`, in
 * ms), a log scan reads nothing at or after `deadline` (on that clock; by default RELAYER.scanMs after the scan starts).
 */
export interface Window {
  hours: number; polkadexBlockMs: number; chainId: number; messages?: number; chunk?: number; steps?: number; sleep?: (ms: number) => Promise<void>;
  now?: () => number; deadline?: number;
}
const blocksIn = (hours: number, ms: number): number => Math.ceil((hours * 3_600_000) / ms);
const text = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * How gateways refuse an eth_getLogs read, checked in order (the first match
 * decides): a range too large for them, or a rate limit. Matched on the
 * error's message and its cause (the daily transport's move.rpc carries the
 * HTTP status or the JSON-RPC error there). Infura's -32005 is also its
 * "query returned more than 10000 results", so the range patterns come first.
 */
export const LOG_REFUSALS: readonly { kind: 'range' | 'rate'; codes: readonly number[]; status: number | null; pattern: RegExp }[] = Object.freeze([
  { kind: 'range', codes: [-32614], status: null, pattern: /block range|range (?:is )?too (?:large|wide|big)|query returned more than|exceeds? (?:the )?max(?:imum)? (?:block )?range|response size exceeded|too many blocks/i },
  { kind: 'rate', codes: [-32005, -32029], status: 429, pattern: /rate.?limit|too many requests|request limit|limit exceeded|throttl/i },
]);
/** Which refusal a failed log read is, or null for any other failure (never tried again). */
export function refusal(e: unknown): 'range' | 'rate' | null {
  const cause: unknown = e instanceof Error ? e.cause : undefined;
  const c = (typeof cause === 'object' && cause !== null ? cause : {}) as { status?: unknown; code?: unknown; message?: unknown; data?: unknown };
  // The public gateway names the range only in `data`, under -32602 invalid params (#335 review).
  const said = [text(e), c.message, c.data].filter((x) => typeof x === 'string').join(' ');
  const found = LOG_REFUSALS.find((x) => x.pattern.test(said) || x.codes.includes(c.code as number) || (x.status !== null && c.status === x.status));
  return found ? found.kind : null;
}

/** The chunk of one log scan, which a range refusal narrows for the rest of the scan, and when it must stop. */
interface Scan { chunk: number; sleep: (ms: number) => Promise<void>; now: () => number; deadline: number }
const scan = (w: Window): Scan => {
  const now = w.now ?? (() => 0);
  return { chunk: w.chunk ?? RELAYER.chunk, sleep: w.sleep ?? (async () => {}), now, deadline: w.deadline ?? (w.now ? now() + RELAYER.scanMs : Infinity) };
};
/** At or past the scan's deadline nothing more is read: move.rpc, unreadable. */
const inTime = (s: Scan): void => { if (s.now() >= s.deadline) throw new Error('move.rpc', { cause: { deadline: s.deadline } }); };
/**
 * One log read over [from, to]. A rate limit is read again after each wait in
 * RELAYER.retryMs; a range refusal over more than RELAYER.minChunk blocks
 * halves the scan's chunk and returns null, for the caller to read the same
 * blocks again in smaller ranges. Anything else, or a refusal past those
 * bounds, is thrown: the direction is unreadable, no block is skipped. At
 * or past the scan's deadline nothing more is read: move.rpc, unreadable.
 */
async function logRead<T>(s: Scan, from: number, to: number, read: (from: number, to: number) => Promise<T[]>): Promise<T[] | null> {
  for (let tried = 0; ; tried++) {
    inTime(s);
    try { return await read(from, to); } catch (e) {
      const kind = refusal(e), size = to - from + 1;
      if (kind === 'range' && size > RELAYER.minChunk) { s.chunk = Math.max(RELAYER.minChunk, Math.floor(size / 2)); return null; }
      if (kind !== 'rate' || tried >= RELAYER.retryMs.length) throw e;
      await s.sleep(RELAYER.retryMs[tried]!);
    }
  }
}
/** Not every message in the window was followed: the direction is unreadable, as an older one could be stuck (#157). */
const tooMany = (what: string): Error => new Error(`more than ${what} in the window; use a smaller --relayer-hours`);
/** The oldest message not delivered; the messages come newest first. */
const oldestPending = (ms: readonly Message[]): Message | null => firstOf([...ms].reverse(), (m) => !m.delivered);
const firstOf = (ms: readonly Message[], f: (m: Message) => boolean): Message | null => ms.find(f) ?? null;

/** Where a delivered Polkadex request arrived on Sepolia: the first host log naming its commitment after it was sent. */
async function sepoliaArrival(sep: SepoliaHistory, m: Message, s: Scan): Promise<Arrival | null> {
  const head = await sep.head();
  const back = Math.max(0, Math.ceil((head.time - m.sent.time) / RELAYER.sepoliaBlockMs)) + RELAYER.margin;
  for (let a = Math.max(0, head.number - back); a <= head.number;) {
    const z = Math.min(a + s.chunk - 1, head.number);
    const logs = await logRead(s, a, z, (from, to) => sep.handled(m.commitment, from, to));
    if (logs === null) continue;
    a = z + 1;
    if (logs.length) {
      const first = logs.reduce((x, y) => (y.block < x.block ? y : x));
      return { block: first.block, time: await sep.time(first.block), relayer: await sep.sender(first.tx), ref: first.tx };
    }
  }
  return null;
}

/** Out: every request this chain sent to the configured Ethereum chain in the window: the newest, the newest delivered and the oldest not delivered. */
export async function outboundReport(px: PolkadexHistory, sep: SepoliaHistory, w: Window): Promise<DirectionReport> {
  const report: DirectionReport = { direction: 'out', windowHours: w.hours, newest: null, lastDelivered: null, oldestPending: null, problem: null };
  const most = w.messages ?? RELAYER.messages, steps = w.steps ?? RELAYER.steps, s = scan(w);
  try {
    const fin = await px.finalized();
    const low = Math.max(0, fin.number - blocksIn(w.hours, w.polkadexBlockMs));
    const floor = await px.nonce(await px.block(low));
    let target = await px.nonce(fin);
    const found: Message[] = [];
    let high = fin.number;
    for (let step = 0; target > floor; step++) {
      inTime(s);
      if (step >= steps) throw tooMany(`${steps} blocks with requests`);
      const want = target;
      const n = await firstHolding(low + 1, high, async (k) => { inTime(s); return (await px.nonce(await px.block(k))) >= want; });
      const b = await px.block(n);
      const reqs = (await px.requests(b)).filter((r) => r.nonce < want).sort((x, y) => (x.nonce > y.nonce ? -1 : 1));
      // The count says these requests exist: one without its event could be a stuck one, so it is never passed over (#157).
      const gap = reqs.findIndex((r, i) => r.nonce !== want - 1n - BigInt(i));
      if (gap !== -1 || !reqs.length) throw new Error(`Polkadex block ${n}: request ${want - 1n - BigInt(Math.max(gap, 0))} has no matching event`);
      for (const r of reqs) {
        if (r.destEvm !== w.chainId) continue;
        if (found.length >= most) throw tooMany(`${most} messages`);
        found.push({ commitment: r.commitment, sent: { block: b.number, time: await px.time(b), ref: `nonce ${r.nonce}` }, delivered: false, arrival: null });
      }
      target = reqs[reqs.length - 1]!.nonce;
      high = n;
    }
    for (const m of found) { inTime(s); m.delivered = await sep.delivered(m.commitment); }
    report.newest = found[0] ?? null;
    report.oldestPending = oldestPending(found);
    report.lastDelivered = firstOf(found, (m) => m.delivered);
    if (report.lastDelivered) report.lastDelivered.arrival = await sepoliaArrival(sep, report.lastDelivered, s);
  } catch (e) { report.problem = text(e); }
  return report;
}

/** In: every Sent log to Polkadex on Sepolia in the window: the newest, the newest delivered on Polkadex and the oldest not delivered. */
export async function inboundReport(px: PolkadexHistory, sep: SepoliaHistory, w: Window): Promise<DirectionReport> {
  const report: DirectionReport = { direction: 'in', windowHours: w.hours, newest: null, lastDelivered: null, oldestPending: null, problem: null };
  const most = w.messages ?? RELAYER.messages, s = scan(w);
  try {
    const head = await sep.head();
    const low = Math.max(0, head.number - blocksIn(w.hours, RELAYER.sepoliaBlockMs));
    const logs: SentLog[] = [];
    for (let z = head.number; z >= low;) {
      const a = Math.max(low, z - s.chunk + 1);
      const got = await logRead(s, a, z, (from, to) => sep.sent(from, to));
      if (got === null) continue;
      z = a - 1;
      logs.push(...[...got].reverse().sort((x, y) => y.block - x.block));
      if (logs.length > most) throw tooMany(`${most} messages`);
    }
    const fin = await px.finalized();
    const found: Message[] = [];
    for (const l of logs) {
      inTime(s);
      const delivered = await px.received(fin, l.commitment);
      // Only the newest, the newest delivered and those still pending are reported: no block time is read for the rest.
      if (delivered && found.some((m) => m.delivered)) continue;
      found.push({ commitment: l.commitment, sent: { block: l.block, time: await sep.time(l.block), ref: l.tx }, delivered, arrival: null });
    }
    report.newest = found[0] ?? null;
    report.oldestPending = oldestPending(found);
    const last = report.lastDelivered = firstOf(found, (m) => m.delivered);
    if (last) {
      const pxLow = Math.max(0, fin.number - blocksIn(w.hours, w.polkadexBlockMs));
      if (!(await px.received(await px.block(pxLow), last.commitment))) {
        const n = await firstHolding(pxLow + 1, fin.number, async (k) => { inTime(s); return px.received(await px.block(k), last.commitment); });
        const b = await px.block(n);
        last.arrival = { block: n, time: await px.time(b), relayer: await px.relayerOf(b, last.commitment), ref: b.hash };
      }
    }
  } catch (e) { report.problem = text(e); }
  return report;
}

/** How recent a delivery must be, and how long any message may wait, for RUNNING. */
export interface Limits { maxAgeHours?: number; stuckMinutes?: number }
/**
 * When the last delivery seen happened, at the latest: its arrival time, or
 * when the arrival was not found, its sending time (the delivery came after
 * it, so an old sending time never passes for a recent delivery).
 */
const deliveredAt = (m: Message): number => (m.arrival ? m.arrival.time : m.sent.time);
/** The last delivery seen is older than the maximum age. */
export function stale(r: DirectionReport, nowMs: number, maxAgeHours: number = RELAYER.maxAgeHours): boolean {
  return r.lastDelivered !== null && nowMs - deliveredAt(r.lastDelivered) > maxAgeHours * 3_600_000;
}
/**
 * running: a delivery was seen within the maximum age (default 24 hours) and
 * every message in the window is delivered or younger than the stuck limit.
 * Any message waiting too long is waiting, also behind a newer delivery (the
 * relayer can drop one batch and deliver the next, #104); a last delivery
 * older than the maximum age, with nothing waiting too long, is not observed.
 */
export function verdict(r: DirectionReport, nowMs: number, limits: Limits = {}): Verdict {
  if (r.problem !== null) return 'unreadable';
  if (r.lastDelivered === null) return 'notObserved';
  const p = r.oldestPending;
  if (p !== null && nowMs - p.sent.time > (limits.stuckMinutes ?? RELAYER.stuckMinutes) * 60_000) return 'waiting';
  if (stale(r, nowMs, limits.maxAgeHours)) return 'notObserved';
  return 'running';
}

const NAMES: Readonly<Record<Direction, { route: string; from: string; to: string }>> = Object.freeze({
  out: { route: 'out (Polkadex to Sepolia)', from: 'Polkadex', to: 'Sepolia' },
  in: { route: 'in (Sepolia to Polkadex)', from: 'Sepolia', to: 'Polkadex' },
});
const iso = (ms: number): string => new Date(ms).toISOString();
const minutes = (ms: number): string => `${Math.round(ms / 6000) / 10} min`;
const HOW: Readonly<Record<Direction, string>> = Object.freeze({
  out: 'check by hand: the Sepolia host contract on Sepolia Etherscan (its recent PostRequestHandled events), and the relayer server log for deliveries to Sepolia',
  in: 'check by hand: recent ismp.PostRequestHandled and hyperFungibleToken.TokenReceived events in the Polkadex testnet explorer, and the relayer server log for deliveries to Polkadex',
});

/** What the check prints for one direction. */
export function reportLines(r: DirectionReport, nowMs: number, limits: Limits = {}): string[] {
  const n = NAMES[r.direction], v = verdict(r, nowMs, limits), maxAge = limits.maxAgeHours ?? RELAYER.maxAgeHours;
  const lines = [`${n.route}, last ${r.windowHours} h of chain data:`];
  if (r.problem !== null) {
    lines.push(`  could not be read: ${r.problem}`, `  ${HOW[r.direction]}`);
  } else {
    const d = r.lastDelivered;
    if (d === null) lines.push(`  no delivered message found${r.newest ? '' : ', and no message sent'} in the window`);
    else {
      lines.push(`  last delivered: sent in ${n.from} block ${d.sent.block} at ${iso(d.sent.time)} (${d.sent.ref}), commitment ${d.commitment}`);
      lines.push(d.arrival
        ? `  arrived in ${n.to} block ${d.arrival.block} at ${iso(d.arrival.time)}, ${minutes(d.arrival.time - d.sent.time)} after sending${d.arrival.relayer ? `, relayer ${d.arrival.relayer}` : ''}`
        : `  delivered (the ${n.to} receipt exists), arrival block not found in the window`);
    }
    const m = r.newest;
    if (m && m !== d) lines.push(`  newest message: sent in ${n.from} block ${m.sent.block} at ${iso(m.sent.time)}, not delivered ${minutes(nowMs - m.sent.time)} later, commitment ${m.commitment}`);
    const p = r.oldestPending;
    if (p && p !== m) lines.push(`  oldest message not delivered: sent in ${n.from} block ${p.sent.block} at ${iso(p.sent.time)}, not delivered ${minutes(nowMs - p.sent.time)} later, commitment ${p.commitment}`);
    if (v !== 'running') lines.push(`  ${HOW[r.direction]}`);
  }
  const say: Readonly<Record<Verdict, string>> = {
    running: `RUNNING: the relayer delivered in this direction within the last ${maxAge} h`,
    waiting: `WAITING: a message has waited over ${limits.stuckMinutes ?? RELAYER.stuckMinutes} min; the relayer may be stopped or may have dropped it`,
    notObserved: stale(r, nowMs, maxAge)
      ? `NOT OBSERVED: the last delivery seen is older than ${maxAge} h (--relayer-max-age-hours); the relayer may be stopped`
      : 'NOT OBSERVED: no delivery seen in the window; try --relayer-hours with a larger number',
    unreadable: 'UNREADABLE: the chain data needed was not available',
  };
  lines.push(`  ${say[v]}`);
  return lines;
}

/** Why a live leg in each direction must not be sent (empty when the relayer was seen delivering both ways asked for). */
export function relayerRefusals(reports: readonly DirectionReport[], directions: readonly Direction[], nowMs: number, limits: Limits = {}): string[] {
  const out: string[] = [];
  for (const d of directions) {
    const r = reports.find((x) => x.direction === d);
    const v = r ? verdict(r, nowMs, limits) : 'notObserved';
    if (v !== 'running') out.push(`the relayer check for ${NAMES[d].route} is ${v === 'notObserved' ? 'NOT OBSERVED' : v.toUpperCase()}`);
  }
  return out;
}
