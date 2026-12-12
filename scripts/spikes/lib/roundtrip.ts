// Pure parts of scripts/spikes/bridge-live-roundtrip.mjs (Sprint 7: S7-2,
// S7-3, S7-4, S7-9). Import-free and global-free: arguments, the refusal
// rules, amount and fee arithmetic, where the fee was taken (S7-4), delivery
// times (S7-9), the evidence file and its summary, and the bytes of a legacy
// EIP-155 Ethereum transaction. The network parts, keccak and the signature
// live in the script and are handed in. Unit tested at 100%
// (test/unit/roundtripCore.test.ts).

export type Direction = 'out' | 'in';
export type CapVerdict = 'none' | 'within' | 'over';
export interface Unit { symbol: string; decimals: number }

export const LIMITS = Object.freeze({ maxRuns: 20, watchMinutes: 90, maxWatchMinutes: 1440, pollSeconds: 15, relayerHours: 72, maxRelayerHours: 720, relayerMaxAgeHours: 24 });
/** Default amounts typed in, per direction: 2 tUSDT out, 1 tUSDT in. */
export const DEFAULT_AMOUNT: Readonly<Record<Direction, string>> = Object.freeze({ out: '2', in: '1' });

export interface Options {
  directions: Direction[];
  send: boolean;
  checksOnly: boolean;
  runs: number;
  amount: Record<Direction, string>;
  rpc: string;
  sepoliaRpc: string;
  watchMinutes: number;
  /** A dry run with both addresses reads no secret at all. */
  polkadexAddress: string | null;
  sepoliaAddress: string | null;
  relayerHours: number;
  /** RUNNING needs the last delivery each way within this many hours (1 to 720). */
  relayerMaxAgeHours: number;
  help: boolean;
  errors: string[];
}

/** The fallback for the hidden prompt: environment variables a secret may come from (DECISIONS 274). Never a file, never an argument. */
export const SECRET_ENV = Object.freeze({ polkadex: 'POLKAPOOL_RT_POLKADEX_SECRET', sepolia: 'POLKAPOOL_RT_SEPOLIA_KEY' });

export const USAGE = [
  'node --experimental-strip-types scripts/spikes/bridge-live-roundtrip.mjs',
  '  [--polkadex-address <ss58>] [--sepolia-address <0x address>] [--relayer-hours <1-720>] [--relayer-max-age-hours <1-720>]',
  '  [--direction out|in|both] [--amount <tUSDT>] [--amount-out <tUSDT>] [--amount-in <tUSDT>]',
  '  [--runs <1-20>] [--watch-minutes <1-1440>] [--rpc <wss url>] [--sepolia-rpc <https url>] [--send]',
  '  [--checks-only]  public checks in both directions, without wallets or transfer legs',
  'Without --send it is a dry run: it reads and checks everything and sends nothing.',
  'A dry run given both addresses reads no secret. Otherwise, and always with --send, the two',
  `secrets are asked for at a hidden prompt; as a fallback they may come from ${SECRET_ENV.polkadex}`,
  `and ${SECRET_ENV.sepolia}, never a file or an argument.`,
  '--send also needs the typed confirmation the script asks for.',
].join('\n');

const AMOUNT = /^(?:\d+(?:\.\d*)?|\.\d+)$/;
const wholeIn = (text: string, low: number, high: number): number | null => {
  if (!/^\d+$/.test(text)) return null;
  const n = Number(text);
  return n >= low && n <= high ? n : null;
};

/** The command line. Never reads a secret: those come from the hidden prompt. */
export function parseArgs(argv: readonly string[], defaults: { rpc: string; sepoliaRpc: string }): Options {
  const o: Options = {
    directions: ['out', 'in'], send: false, checksOnly: false, runs: 1, amount: { ...DEFAULT_AMOUNT }, rpc: defaults.rpc,
    sepoliaRpc: defaults.sepoliaRpc, watchMinutes: LIMITS.watchMinutes, polkadexAddress: null, sepoliaAddress: null,
    relayerHours: LIMITS.relayerHours, relayerMaxAgeHours: LIMITS.relayerMaxAgeHours, help: false, errors: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const value = (): string => {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) { o.errors.push(`${a} needs a value`); return ''; }
      i++;
      return v;
    };
    if (a === '--send') o.send = true;
    else if (a === '--checks-only') o.checksOnly = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else if (a === '--direction') {
      const v = value();
      if (v === 'out' || v === 'in') o.directions = [v];
      else if (v === 'both') o.directions = ['out', 'in'];
      else if (v) o.errors.push('--direction must be out, in or both');
    } else if (a === '--amount' || a === '--amount-out' || a === '--amount-in') {
      const v = value();
      if (v && !AMOUNT.test(v)) o.errors.push(`${a} must be a plain decimal number of tUSDT, such as 2 or 0.5`);
      else if (v) {
        if (a !== '--amount-in') o.amount.out = v;
        if (a !== '--amount-out') o.amount.in = v;
      }
    } else if (a === '--runs') {
      const v = value(), n = wholeIn(v, 1, LIMITS.maxRuns);
      if (n !== null) o.runs = n; else if (v) o.errors.push(`--runs must be a whole number from 1 to ${LIMITS.maxRuns}`);
    } else if (a === '--watch-minutes') {
      const v = value(), n = wholeIn(v, 1, LIMITS.maxWatchMinutes);
      if (n !== null) o.watchMinutes = n; else if (v) o.errors.push(`--watch-minutes must be a whole number from 1 to ${LIMITS.maxWatchMinutes}`);
    } else if (a === '--rpc') {
      const v = value();
      if (v && !/^wss?:\/\/\S+$/.test(v)) o.errors.push('--rpc must be a ws:// or wss:// address'); else if (v) o.rpc = v;
    } else if (a === '--sepolia-rpc') {
      const v = value();
      if (v && !/^https:\/\/\S+$/.test(v)) o.errors.push('--sepolia-rpc must be an https:// address'); else if (v) o.sepoliaRpc = v;
    } else if (a === '--relayer-hours') {
      const v = value(), n = wholeIn(v, 1, LIMITS.maxRelayerHours);
      if (n !== null) o.relayerHours = n; else if (v) o.errors.push(`--relayer-hours must be a whole number from 1 to ${LIMITS.maxRelayerHours}`);
    } else if (a === '--relayer-max-age-hours') {
      const v = value(), n = wholeIn(v, 1, LIMITS.maxRelayerHours);
      if (n !== null) o.relayerMaxAgeHours = n; else if (v) o.errors.push(`--relayer-max-age-hours must be a whole number from 1 to ${LIMITS.maxRelayerHours}`);
    } else if (a === '--polkadex-address') {
      const v = value();
      if (v && !/^[1-9A-HJ-NP-Za-km-z]{40,60}$/.test(v)) o.errors.push('--polkadex-address must be an SS58 address'); else if (v) o.polkadexAddress = v;
    } else if (a === '--sepolia-address') {
      const v = value();
      if (v && !/^0x[0-9a-fA-F]{40}$/.test(v)) o.errors.push('--sepolia-address must be 0x and 40 hex characters'); else if (v) o.sepoliaAddress = v.toLowerCase();
    } else if (a.startsWith('-')) o.errors.push(`unknown option ${a.split('=')[0]}`);
    // The value is never repeated: a secret pasted as an argument must not reach the screen.
    else o.errors.push(`unexpected argument at position ${i + 1} (not shown); the secrets are never arguments, they are asked for`);
  }
  if (o.checksOnly && (o.send || o.directions.length !== 2)) o.errors.push('--checks-only requires a dry run in both directions');
  return o;
}

/** Base units as a plain decimal, every digit kept, trailing zeros trimmed. */
export function decimalText(v: bigint, decimals: number): string {
  const sign = v < 0n ? '-' : '';
  const digits = (v < 0n ? -v : v).toString().padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals);
  const frac = digits.slice(digits.length - decimals).replace(/0+$/, '');
  return `${sign}${whole}${frac ? `.${frac}` : ''}`;
}
export const show = (v: bigint, u: Unit): string => `${decimalText(v, u.decimals)} ${u.symbol}`;

/** `v` in `from` decimals expressed in `to` decimals, or null when that would lose a digit. */
export function toUnits(v: bigint, from: number, to: number): bigint | null {
  if (to >= from) return v * 10n ** BigInt(to - from);
  const f = 10n ** BigInt(from - to);
  return v % f === 0n ? v / f : null;
}

const SECP256K1_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
/** A Sepolia private key as typed: 64 hex characters, with or without 0x. The reason never repeats the input. */
export function evmKeyProblem(text: string): { key: string } | { problem: string } {
  const t = text.trim();
  const h = /^0x/i.test(t) ? t.slice(2) : t;
  if (!/^[0-9a-fA-F]{64}$/.test(h)) return { problem: 'the Sepolia private key must be 64 hex characters (0x optional)' };
  const n = BigInt(`0x${h}`);
  if (n === 0n || n >= SECP256K1_N) return { problem: 'that is not a valid Sepolia private key' };
  return { key: `0x${h.toLowerCase()}` };
}

interface Common { ready: boolean; isTestnet: boolean; timeout: number; cap: CapVerdict }
const common = (f: Common): string[] => {
  const r: string[] = [];
  if (!f.isTestnet) r.push('this script runs on the testnet only');
  if (!f.ready) r.push('the readiness check did not say READY');
  if (f.isTestnet && f.timeout !== 0) r.push(`the configured timeout is ${f.timeout}; the testnet run expects timeout 0`);
  if (f.cap === 'over') r.push('the amount is over the advisory cap for this direction');
  return r;
};

export interface OutFacts extends Common {
  amount: bigint; budget: { token: bigint; native: bigint };
  /** Spendable while keeping the account alive: tUSDT above its minimum, PDEX above the existential deposit. */
  usdtSpendable: bigint; pdexSpendable: bigint;
  units: { usdt: Unit; pdex: Unit };
}
/** Polkadex to Sepolia: why the move must not be sent (empty when it may). */
export function outRefusals(f: OutFacts): string[] {
  const r = common(f);
  if (f.amount <= 0n) r.push('the amount rounds to nothing on Sepolia');
  if (f.usdtSpendable < f.budget.token) {
    r.push(`not enough ${f.units.usdt.symbol} on Polkadex: the amount and the move fee need ${show(f.budget.token, f.units.usdt)} above the token minimum; ${show(f.usdtSpendable, f.units.usdt)} can be spent`);
  }
  if (f.pdexSpendable < f.budget.native) {
    r.push(`not enough ${f.units.pdex.symbol} for the network fee: ${show(f.budget.native, f.units.pdex)} (with the 20% buffer) above the existential deposit; ${show(f.pdexSpendable, f.units.pdex)} can be spent`);
  }
  return r;
}

export interface InFacts extends Common {
  amount: bigint; budget: { token: bigint; native: bigint };
  tokenBalance: bigint; ethBalance: bigint; receivingStatus: string;
  units: { token: Unit; eth: Unit };
}
/** Sepolia to Polkadex: why the move must not be sent (empty when it may). */
export function inRefusals(f: InFacts): string[] {
  const r = common(f);
  if (f.amount <= 0n) r.push('the amount is zero');
  if (['Frozen', 'Blocked'].includes(f.receivingStatus)) r.push(`the receiving Polkadex account's tUSDT is ${f.receivingStatus}`);
  if (f.tokenBalance < f.budget.token) {
    r.push(`not enough ${f.units.token.symbol} on Sepolia: the amount and the Sepolia move fee need ${show(f.budget.token, f.units.token)}; the account holds ${show(f.tokenBalance, f.units.token)}`);
  }
  if (f.ethBalance < f.budget.native) {
    r.push(`not enough ${f.units.eth.symbol} for gas and the delivery fee: ${show(f.budget.native, f.units.eth)} (gas at the signer's 25% headroom); the account holds ${show(f.ethBalance, f.units.eth)}`);
  }
  return r;
}

export type Placement = 'onTop' | 'fromAmount' | 'noFee' | 'inconclusive';
/**
 * Where the move fee was taken (S7-4), from what left the sender and what
 * reached the recipient, both in sending units. On top: debit = amount + fee
 * and credit = amount. Out of the amount: debit = amount and credit = amount
 * less the fee. Anything else is inconclusive, never a guess.
 */
export function feePlacement(x: { amount: bigint; fee: bigint; debit: bigint | null; credit: bigint | null }): { placement: Placement; reason: string } {
  const { amount, fee, debit, credit } = x;
  if (debit === null || credit === null) return { placement: 'inconclusive', reason: 'the sending debit or the receiving credit was not observed' };
  if (fee > 0n && debit === amount + fee && credit === amount) return { placement: 'onTop', reason: `the sender paid ${debit} and the recipient got ${credit}: the fee was taken on top of the amount` };
  if (fee > 0n && debit === amount && credit === amount - fee) return { placement: 'fromAmount', reason: `the sender paid ${debit} and the recipient got ${credit}: the fee was taken out of the amount` };
  if (debit === amount && credit === amount) {
    if (fee === 0n) return { placement: 'noFee', reason: `the sender paid ${debit} and the recipient got ${credit}: no fee was expected and none was taken in this token` };
    return { placement: 'inconclusive', reason: `the sender paid ${debit} and the recipient got ${credit}, but a fee of ${fee} was expected: it may have been taken in another asset (PDEX), so no placement is claimed` };
  }
  return { placement: 'inconclusive', reason: `debit ${debit} and credit ${credit} match neither placement for amount ${amount} and fee ${fee} (other activity on either account?)` };
}

export interface EventLike { event: { section: string; method: string; data: readonly unknown[] } }
const only = (events: readonly EventLike[], method: string): EventLike | null => {
  const found = events.filter((e) => e.event.section === 'hyperFungibleToken' && e.event.method === method);
  return found.length === 1 ? found[0]! : null;
};
const bigOrNull = (v: unknown): bigint | null => { try { return BigInt(String(v)); } catch { return null; } };
/**
 * The outbound send's own events: BridgeFeePaid (from, collector, asset_id,
 * dest, fee) and TokenSent (from, to, amount, dest, commitment), 394 layout
 * (DECISIONS 193). A figure is given only when exactly one event holds it.
 */
export function outboundEventFacts(events: readonly EventLike[]): { fee: bigint | null; feeAsset: string | null; collector: string | null; sentAmount: bigint | null; commitment: string | null } {
  const paid = only(events, 'BridgeFeePaid'), sent = only(events, 'TokenSent');
  const commitment = sent ? String(sent.event.data[4]).toLowerCase() : '';
  return {
    fee: paid ? bigOrNull(paid.event.data[4]) : null,
    feeAsset: paid ? String(paid.event.data[2]) : null,
    collector: paid ? String(paid.event.data[1]) : null,
    sentAmount: sent ? bigOrNull(sent.event.data[2]) : null,
    commitment: /^0x[0-9a-f]{64}$/.test(commitment) ? commitment : null,
  };
}

/** Token and gas balances of one leg: the sending side's and the receiving side's. */
export interface Balances { sourceToken: bigint; sourceGas: bigint; destToken: bigint; destGas: bigint }
export interface LegUnits { source: Unit; dest: Unit; sourceGas: Unit; destGas: Unit }
export interface LegInput {
  direction: Direction; run: number; mode: 'dryRun' | 'send';
  units: LegUnits;
  sender: string; recipient: string;
  amount: bigint; expectedReceived: bigint;
  /** The move fee in the sent token (Polkadex BridgeFees out, the Sepolia contract's feeOf in). */
  tokenFee: bigint;
  /** Relayer fee (out, PDEX units) or the Sepolia delivery fee in ETH (in). */
  deliveryFee: bigint;
  /** The network fee estimate in the sending network's gas unit. */
  networkFee: bigint;
  /** Outbound only: what the chain's own events say. */
  events: { fee: bigint | null; feeAsset: string | null; sentAmount: bigint | null } | null;
  references: { approvals: string[]; send: string | null; commitment: string | null };
  before: Balances | null; after: Balances | null;
  /** Clock readings in ms. sentAt: just before the send; arrivedAt: the receiving balance rose; confirmedAt: the destination receipt was read. */
  times: { sentAt: number | null; sourceFinalAt: number | null; arrivedAt: number | null; confirmedAt: number | null };
  refused: string[]; error: string | null; notes: string[];
}
export type Outcome = 'refused' | 'dryRun' | 'failed' | 'delivered' | 'arrived' | 'confirmed' | 'notObserved';
type BalanceText = Record<keyof Balances, string>;
export interface LegRecord {
  direction: Direction; run: number; mode: 'dryRun' | 'send'; outcome: Outcome;
  route: string; sender: string; recipient: string;
  amountSent: { baseUnits: string; text: string };
  expectedReceived: { baseUnits: string; text: string };
  fees: { tokenFee: string; tokenFeeText: string; deliveryFee: string; networkFeeEstimate: string; eventFee: string | null; eventFeeAsset: string | null; eventSentAmount: string | null };
  references: { approvals: string[]; send: string | null; commitment: string | null };
  balances: { before: BalanceText | null; after: BalanceText | null; units: LegUnits };
  observed: { debit: string | null; credit: string | null; creditInSendingUnits: string | null; feeObserved: string | null; feeObservedText: string | null };
  feePlacement: { placement: Placement; reason: string };
  times: { sentAt: string | null; sourceFinalAt: string | null; arrivedAt: string | null; confirmedAt: string | null; secondsToArrive: number | null; secondsToConfirm: number | null };
  refused: string[]; error: string | null; notes: string[];
}

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());
const seconds = (from: number | null, to: number | null): number | null => (from === null || to === null ? null : Math.round((to - from) / 100) / 10);
const balanceText = (b: Balances | null): BalanceText | null => (b === null ? null
  : { sourceToken: String(b.sourceToken), sourceGas: String(b.sourceGas), destToken: String(b.destToken), destGas: String(b.destGas) });
const text = (v: bigint | null): string | null => (v === null ? null : String(v));

/** One leg as JSON-safe evidence, with its outcome, observed fee and fee placement. */
export function legRecord(i: LegInput): LegRecord {
  const { source, dest } = i.units;
  const t = i.times;
  const outcome: Outcome = i.refused.length ? 'refused' : i.error !== null ? 'failed' : i.mode === 'dryRun' ? 'dryRun'
    : t.arrivedAt !== null && t.confirmedAt !== null ? 'delivered' : t.arrivedAt !== null ? 'arrived' : t.confirmedAt !== null ? 'confirmed' : 'notObserved';
  const debit = i.before && i.after ? i.before.sourceToken - i.after.sourceToken : null;
  const credit = i.before && i.after ? i.after.destToken - i.before.destToken : null;
  const creditIn = credit === null ? null : toUnits(credit, dest.decimals, source.decimals);
  const feeObserved = debit !== null && creditIn !== null ? debit - creditIn : null;
  const placement = outcome === 'delivered' || outcome === 'arrived'
    ? feePlacement({ amount: i.amount, fee: i.tokenFee, debit, credit: creditIn })
    : { placement: 'inconclusive' as const, reason: `nothing to compare: the leg is ${outcome}` };
  return {
    direction: i.direction, run: i.run, mode: i.mode, outcome,
    route: i.direction === 'out' ? `Polkadex ${source.symbol} to Sepolia` : `Sepolia ${source.symbol} to Polkadex`,
    sender: i.sender, recipient: i.recipient,
    amountSent: { baseUnits: String(i.amount), text: show(i.amount, source) },
    expectedReceived: { baseUnits: String(i.expectedReceived), text: show(i.expectedReceived, dest) },
    fees: {
      tokenFee: String(i.tokenFee), tokenFeeText: show(i.tokenFee, source), deliveryFee: String(i.deliveryFee),
      networkFeeEstimate: String(i.networkFee),
      eventFee: text(i.events ? i.events.fee : null), eventFeeAsset: i.events ? i.events.feeAsset : null,
      eventSentAmount: text(i.events ? i.events.sentAmount : null),
    },
    references: { approvals: [...i.references.approvals], send: i.references.send, commitment: i.references.commitment },
    balances: { before: balanceText(i.before), after: balanceText(i.after), units: i.units },
    observed: {
      debit: text(debit), credit: text(credit), creditInSendingUnits: text(creditIn),
      feeObserved: text(feeObserved), feeObservedText: feeObserved === null ? null : show(feeObserved, source),
    },
    feePlacement: placement,
    times: { sentAt: iso(t.sentAt), sourceFinalAt: iso(t.sourceFinalAt), arrivedAt: iso(t.arrivedAt), confirmedAt: iso(t.confirmedAt),
      secondsToArrive: seconds(t.sentAt, t.arrivedAt), secondsToConfirm: seconds(t.sentAt, t.confirmedAt) },
    refused: i.refused.map(redactUrls), error: i.error === null ? null : redactUrls(i.error), notes: i.notes.map(redactUrls),
  };
}

export interface Stats { count: number; min: number; median: number; max: number }
/** Count, min, median and max; null for no values. */
export function stats(xs: readonly number[]): Stats | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), mid = Math.floor(s.length / 2);
  const median = s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
  return { count: s.length, min: s[0]!, median, max: s[s.length - 1]! };
}

export interface EvidenceMeta {
  createdAt: number; mode: 'dryRun' | 'send'; script: string;
  network: { label: string; genesis: string | null; spec: number | null; polkadexRpc: string; sepoliaRpc: string; sepoliaChainId: number };
  accounts: { polkadex: string; sepolia: string };
  readiness: { ok: boolean; lines: string[] };
  options: { directions: Direction[]; runs: number; amount: Record<Direction, string>; watchMinutes: number };
  checks?: Checks;
}
export interface DirectionSummary {
  legs: number; delivered: number; arrived: number;
  secondsToArrive: Stats | null; secondsToConfirm: Stats | null;
  placements: Placement[];
  /** One answer only when every leg that arrived agrees and none is inconclusive. */
  answer: Placement | null;
}
export interface Evidence extends Omit<EvidenceMeta, 'createdAt' | 'checks'> {
  checks: Checks | null;
  kind: 'polkapool-bridge-roundtrip'; version: 1; createdAt: string; ok: boolean;
  legs: LegRecord[];
  summary: Record<Direction, DirectionSummary>;
}

/** The scheme and host of an endpoint only: a key in a path, query or user part never reaches the file. */
export function originOf(url: string): string {
  const m = /^([a-z][a-z0-9+.-]*:\/\/)(?:[^@/?#]*@)?([^/?#]+)/i.exec(url.trim());
  return m ? `${m[1]!.toLowerCase()}${m[2]!.toLowerCase()}` : 'unparsed';
}

/** Every url in `text` reduced to scheme and host: a key in a path or query never reaches the terminal output or the file. */
export const redactUrls = (t: string): string => t.replace(/[a-z][a-z0-9+.-]*:\/\/[^\s"'<>,;]*/gi, (u) => { const tail = /[.:)]*$/.exec(u)![0]; return originOf(u.slice(0, u.length - tail.length)) + tail; });

/** A relayer report with its read error reduced to hosts: an --rpc address may carry a key. */
const redactProblem = (r: object): object => {
  const p = (r as { problem?: unknown }).problem;
  return typeof p === 'string' ? { ...r, problem: redactUrls(p) } : r;
};

/** The first line printed: endpoints as hosts only. */
export const bannerLine = (o: Pick<Options, 'rpc' | 'sepoliaRpc' | 'runs' | 'directions' | 'watchMinutes'>, chainName: string): string =>
  `Polkadex ${originOf(o.rpc)}, ${chainName} ${originOf(o.sepoliaRpc)}; ${o.runs} run(s) of ${o.directions.join(' then ')}; watch ${o.watchMinutes} min`;

/** Why the connected chain is not the configured testnet (null when it is). */
export function genesisProblem(actual: string, expected: string | null): string | null {
  if (expected === null) return 'the testnet genesis is not configured';
  return actual.toLowerCase() === expected.toLowerCase() ? null : `connected to a chain with genesis ${actual} but the testnet genesis is ${expected}`;
}

/** What testnet runs today. A live run on anything else is refused: a new runtime needs the send encoding reviewed again. */
export const EXPECTED_CHAIN = Object.freeze({ name: 'Polkadex Soak Testnet 3', spec: 394 });

/** Why the connected chain's name or runtime is not the one this script was reviewed for (empty when it is). */
export function chainProblems(actual: { name: string; spec: number }, expected: { name: string; spec: number } = EXPECTED_CHAIN): string[] {
  const r: string[] = [];
  if (actual.name !== expected.name) r.push(`the chain is "${actual.name}", not "${expected.name}"`);
  if (actual.spec !== expected.spec) r.push(`the runtime is ${actual.spec}, not ${expected.spec}; the script was reviewed for runtime ${expected.spec}`);
  return r;
}

/**
 * The most one live leg may send, in tUSDT as typed, the move fee not
 * counted: 5 (CEO, 2026-12-10, DECISIONS 279). null would refuse every live
 * run (DECISIONS 274). Dry runs are not affected.
 */
export const LIVE_CAP: Readonly<{ perLeg: string | null }> = Object.freeze({ perLeg: '5' });

/** A plain decimal as base units, or null when it is not one or has more digits than `decimals`. */
export function baseUnits(text: string, decimals: number): bigint | null {
  if (!AMOUNT.test(text)) return null;
  const [whole = '', frac = ''] = text.split('.');
  if (frac.length > decimals) return null;
  return BigInt(whole || '0') * 10n ** BigInt(decimals) + BigInt((frac || '0').padEnd(decimals, '0'));
}

/** Why the amounts may not be sent live (empty when they may, or for a dry run). */
export function capRefusals(o: Pick<Options, 'send' | 'directions' | 'amount'>, unit: Unit, cap: { perLeg: string | null } = LIVE_CAP): string[] {
  if (!o.send) return [];
  if (cap.perLeg === null) return ['no live cap is set for this script yet (DECISIONS 274): a live run is refused until one is chosen'];
  const limit = baseUnits(cap.perLeg, unit.decimals)!;
  return o.directions.filter((d) => (baseUnits(o.amount[d], unit.decimals) ?? limit + 1n) > limit)
    .map((d) => `the ${d} amount ${o.amount[d]} ${unit.symbol} is over the live cap of ${cap.perLeg} ${unit.symbol} per leg`);
}

/** The words a live run must be confirmed with: SEND and the total the run sends, so a mistyped amount shows. */
export function confirmPhrase(o: Pick<Options, 'directions' | 'amount' | 'runs'>, unit: Unit): string {
  const total = o.directions.reduce((n, d) => n + (baseUnits(o.amount[d], unit.decimals) ?? 0n), 0n) * BigInt(o.runs);
  return `SEND ${decimalText(total, unit.decimals)} ${unit.symbol}`;
}

/** The checks before any leg, as printed and saved. problems: wrong now; live: why a live run would be refused. */
export interface Checks {
  lines: string[];
  problems: string[];
  live: { allowed: boolean; refusals: string[]; confirmation: string };
  relayer: readonly object[];
  keys: 'none' | 'environment' | 'prompt' | 'environment and prompt';
}
/** Builds the checks; a live run is allowed only with no problem and no refusal. */
export function checks(x: { lines: string[]; problems: string[]; liveOnly: string[]; confirmation: string; relayer: readonly object[]; keys: Checks['keys'] }): Checks {
  const refusals = [...x.problems, ...x.liveOnly];
  return { lines: x.lines, problems: x.problems, live: { allowed: refusals.length === 0, refusals, confirmation: x.confirmation }, relayer: x.relayer, keys: x.keys };
}

const summarize = (legs: readonly LegRecord[], d: Direction): DirectionSummary => {
  const mine = legs.filter((l) => l.direction === d);
  const reached = mine.filter((l) => l.outcome === 'delivered' || l.outcome === 'arrived');
  const placements = reached.map((l) => l.feePlacement.placement);
  const first = placements[0];
  const answer = first !== undefined && first !== 'inconclusive' && placements.every((p) => p === first) ? first : null;
  const nums = (xs: (number | null)[]): number[] => xs.filter((x): x is number => x !== null);
  return {
    legs: mine.length, delivered: mine.filter((l) => l.outcome === 'delivered').length, arrived: reached.length,
    secondsToArrive: stats(nums(mine.map((l) => l.times.secondsToArrive))), secondsToConfirm: stats(nums(mine.map((l) => l.times.secondsToConfirm))),
    placements, answer,
  };
};

/**
 * The evidence file. ok: a dry run with nothing refused and no check
 * problem, or a sent run where every leg was delivered (balance seen and
 * destination receipt read).
 */
export function evidence(meta: EvidenceMeta, legs: readonly LegRecord[]): Evidence {
  const c = meta.checks ?? null;
  const ok = legs.length > 0 && legs.every((l) => l.outcome === (meta.mode === 'dryRun' ? 'dryRun' : 'delivered')) && (meta.mode === 'send' || !c || c.problems.length === 0);
  return {
    kind: 'polkapool-bridge-roundtrip', version: 1, ...meta, createdAt: new Date(meta.createdAt).toISOString(),
    checks: c && { ...c, lines: c.lines.map(redactUrls), problems: c.problems.map(redactUrls), live: { ...c.live, refusals: c.live.refusals.map(redactUrls) },
      relayer: c.relayer.map(redactProblem) },
    network: { ...meta.network, polkadexRpc: originOf(meta.network.polkadexRpc), sepoliaRpc: originOf(meta.network.sepoliaRpc) },
    readiness: { ...meta.readiness, lines: meta.readiness.lines.map(redactUrls) },
    ok, legs: [...legs], summary: { out: summarize(legs, 'out'), in: summarize(legs, 'in') },
  };
}

export const evidenceFileName = (ms: number): string => `bridge-roundtrip-${new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}.json`;

/** True when any secret (8 characters or more) appears in `text`, in any letter case, a hex one with or without 0x. */
export function containsSecret(text: string, secrets: readonly string[]): boolean {
  const t = text.toLowerCase();
  return secrets.some((s) => {
    const v = s.trim().toLowerCase();
    if (v.length < 8) return false;
    return t.includes(v) || (v.startsWith('0x') && t.includes(v.slice(2)));
  });
}

const PLACEMENT_TEXT: Readonly<Record<Placement, string>> = Object.freeze({
  onTop: 'taken on top of the amount', fromAmount: 'taken out of the amount', noFee: 'no fee taken in this token', inconclusive: 'inconclusive',
});
const statText = (s: Stats | null): string => (s ? `${s.count} timed, min ${s.min} s, median ${s.median} s, max ${s.max} s` : 'none timed');

/** The short human summary printed at the end. */
export function summaryLines(e: Evidence, file: string | null): string[] {
  const lines: string[] = [`${e.mode === 'dryRun' ? 'DRY RUN' : 'SENT'}: ${e.ok ? 'OK' : 'NOT OK'}${file ? `, evidence in ${file}` : ''}`];
  for (const l of e.legs) {
    lines.push(`run ${l.run} ${l.direction} (${l.route}): ${l.outcome}, sent ${l.amountSent.text}, expected ${l.expectedReceived.text}, move fee ${l.fees.tokenFeeText}`);
    if (l.references.send) lines.push(`  send ${l.references.send}${l.references.commitment ? `, delivery ${l.references.commitment}` : ''}`);
    if (l.observed.feeObservedText !== null) lines.push(`  observed fee ${l.observed.feeObservedText}: ${PLACEMENT_TEXT[l.feePlacement.placement]}`);
    if (l.times.secondsToArrive !== null || l.times.secondsToConfirm !== null) lines.push(`  arrived after ${l.times.secondsToArrive ?? '-'} s, receipt after ${l.times.secondsToConfirm ?? '-'} s`);
    for (const r of l.refused) lines.push(`  refused: ${r}`);
    if (l.error) lines.push(`  error: ${l.error}`);
    for (const n of l.notes) lines.push(`  note: ${n}`);
  }
  for (const d of ['out', 'in'] as const) {
    const s = e.summary[d];
    if (!s.legs) continue;
    lines.push(`${d}: ${s.delivered}/${s.legs} delivered; arrival ${statText(s.secondsToArrive)}; receipt ${statText(s.secondsToConfirm)}; fee ${s.answer ? PLACEMENT_TEXT[s.answer] : 'not settled by this run'}`);
  }
  if (e.checks && e.mode === 'dryRun') {
    for (const p of e.checks.problems) lines.push(`problem: ${p}`);
    lines.push(e.checks.live.allowed
      ? `A live run (--send) would send the legs above after you type: ${e.checks.live.confirmation}`
      : `A live run (--send) would be refused now: ${e.checks.live.refusals.join('; ')}`);
  }
  return lines;
}

// Legacy (EIP-155) Ethereum transaction bytes. The script hashes the payload
// with keccak-256, signs it with secp256k1 and hands the signature back here.

export type RlpItem = Uint8Array | readonly RlpItem[];
export function hexBytes(h: string): Uint8Array {
  const s = h.replace(/^0x/i, '');
  if (!/^(?:[0-9a-fA-F]{2})*$/.test(s)) throw new Error('hex');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(2 * i, 2 * i + 2), 16);
  return out;
}
export const bytesHex = (u: Uint8Array): string => `0x${Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('')}`;
/** Minimal big-endian bytes; zero is empty (RLP's integer rule). */
export function bigBytes(v: bigint): Uint8Array {
  if (v < 0n) throw new Error('negative');
  if (v === 0n) return new Uint8Array(0);
  const h = v.toString(16);
  return hexBytes(h.length % 2 ? `0${h}` : h);
}
const concat = (parts: readonly Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const lengthPrefix = (length: number, short: number): Uint8Array => {
  if (length < 56) return new Uint8Array([short + length]);
  const l = bigBytes(BigInt(length));
  return concat([new Uint8Array([short + 55 + l.length]), l]);
};
export function rlp(item: RlpItem): Uint8Array {
  if (item instanceof Uint8Array) {
    if (item.length === 1 && item[0]! < 0x80) return item;
    return concat([lengthPrefix(item.length, 0x80), item]);
  }
  const body = concat(item.map(rlp));
  return concat([lengthPrefix(body.length, 0xc0), body]);
}

export interface LegacyTx { nonce: bigint; gasPrice: bigint; gas: bigint; to: string; value: bigint; data: string; chainId: bigint }
const fields = (t: LegacyTx): Uint8Array[] => {
  const to = hexBytes(t.to);
  if (to.length !== 20) throw new Error('to');
  return [bigBytes(t.nonce), bigBytes(t.gasPrice), bigBytes(t.gas), to, bigBytes(t.value), hexBytes(t.data)];
};
/** The EIP-155 signing payload: the six fields, then chainId, 0, 0. */
export const legacySigningPayload = (t: LegacyTx): Uint8Array => rlp([...fields(t), bigBytes(t.chainId), bigBytes(0n), bigBytes(0n)]);
/** The raw signed transaction; v = chainId * 2 + 35 + recovery, r and s without leading zero bytes. */
export function legacySignedTx(t: LegacyTx, sig: { r: Uint8Array; s: Uint8Array; recovery: number }): string {
  if (sig.r.length !== 32 || sig.s.length !== 32 || (sig.recovery !== 0 && sig.recovery !== 1)) throw new Error('signature');
  const v = t.chainId * 2n + 35n + BigInt(sig.recovery);
  return bytesHex(rlp([...fields(t), bigBytes(v), bigBytes(BigInt(bytesHex(sig.r))), bigBytes(BigInt(bytesHex(sig.s)))]));
}
/** `v` raised by `percent`, rounded up: gas limits and prices with headroom. */
export const withHeadroom = (v: bigint, percent: number): bigint => (v * BigInt(100 + percent) + 99n) / 100n;

/** The headroom the local Sepolia signer adds to the gas estimate and to the gas price, in percent. */
export const SIGNER_HEADROOM = 25;
/** The most a transaction can cost the signer for a gas fee of estimate x price: headroom on both. */
export const signerCost = (gasFee: bigint): bigint => withHeadroom(withHeadroom(gasFee, SIGNER_HEADROOM), SIGNER_HEADROOM);
