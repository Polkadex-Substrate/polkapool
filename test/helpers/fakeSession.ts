// A ChainSession fake with the real pool maths (testnet reserves), manual
// heads, scriptable cross-check and send. Used by the controller tests and the
// screen tests, so both exercise the same production code paths.

import { getAmountIn, getAmountOut } from '../../src/core/amm/formula.ts';
import { priceImpactBps } from '../../src/core/amm/impact.ts';
import { lpFee } from '../../src/core/amm/formula.ts';
import type { ChainSession, Head, SendHandlers } from '../../src/chain/swapSession.ts';
import type { CrossCheckRun } from '../../src/chain/crossCheck.ts';
import type { Quote, QuoteOutcome, QuoteRequest } from '../../src/chain/quotes.ts';
import type { AnyPlan } from '../../src/chain/liquidityTx.ts';
import type { ConnState } from '../../src/chain/client.ts';
import { TESTNET } from '../../src/config/networks.ts';
import type { AssetBalance, NativeBalance } from '../../src/core/amounts/balances.ts';

export const P = 10n ** 12n;
export const R_PDEX = 2_227_222_222_222_222n;
export const R_USDT = 399_110_075n;
export const FEE = 19_408_000_000n;
export const TX_HASH = `0x${'ab'.repeat(32)}`;
/** Testnet pool share supply at seeding (LLD 6.2 E7): isqrt(2,222,222,222,222,222 x 400,000,000). */
export const LP_SUPPLY = 942_809_041_582n;
export const headAt = (n: number): Head => ({ number: n, hash: `0x${n.toString(16).padStart(64, '0')}` });

export interface FakeOptions {
  reserves?: [bigint, bigint];
  balances?: { native: NativeBalance; usdt: AssetBalance };
  crossCheck?: Partial<CrossCheckRun>;
  quoteOffset?: bigint; // runtime quote off by this many base units (consistency mismatch)
  selfCheck?: string[];
  maxConsumers?: number;
  /** The block time the network reports (audit MON-20); the testnet's 12 s when absent. */
  blockTimeMs?: number;
  lpSupply?: bigint | null;
  held?: bigint;
}

export interface SentCall { plan: AnyPlan; callHex: string; account: { address: string; signer: unknown }; h: SendHandlers }

export function fakeSession(o: FakeOptions = {}) {
  let reserves: [bigint, bigint] = o.reserves ?? [R_PDEX, R_USDT];
  let state: ConnState = 'connected';
  let quoteHold: Promise<void> | null = null;
  let sendThrows: Error | null = null;
  let crossCheck: CrossCheckRun = { result: 'unavailable', reference: { number: 1, reserves: [reserves[0], reserves[1]] }, agreeing: 0, at: 1, excluded: [], ...o.crossCheck };
  let balances = o.balances ?? { native: { free: 1000n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 50_000_000n, status: 'Liquid' as const } };
  const heads = new Set<(h: Head) => void>();
  const stateCbs = new Set<(s: ConnState) => void>();
  const runtimeCbs = new Set<(v: number) => void>();
  const sent: SentCall[] = [];
  const counts = { quote: 0, crossCheck: 0, fee: 0, balances: 0, poolState: 0 };
  let lpSupply: bigint | null = o.lpSupply === undefined ? LP_SUPPLY : o.lpSupply;
  let held = o.held ?? 0n;
  let poolHold: Promise<void> | null = null;
  let currentHead = 0;
  let selfCheckProblems: string[] = o.selfCheck ?? [];
  let maxConsumers = o.maxConsumers ?? 16;

  const kindOf = (k: unknown): 'PDEX' | 'USDT' => (k === 'Native' ? 'PDEX' : 'USDT');
  const session: ChainSession = {
    network: TESTNET,
    endpoint: () => 'wss://polkadex-testnet.polkadex.ee',
    state: () => state,
    onState: (cb) => { stateCbs.add(cb); return () => { stateCbs.delete(cb); }; },
    capabilities: () => ({ specVersion: 393, signing: { ok: true }, swap: { ok: true }, pool: { ok: true }, hftSend: { ok: false, reason: 'cap.moveMissing' }, batchAll: { ok: true }, assetFeeExtension: 'ok' }),
    onRuntimeChange: (cb) => { runtimeCbs.add(cb); return () => { runtimeCbs.delete(cb); }; },
    subscribeHeads: (cb) => { heads.add(cb); return () => { heads.delete(cb); }; },
    selfCheck: async () => selfCheckProblems,
    maxConsumers: () => maxConsumers,
    blockTimeMs: () => o.blockTimeMs ?? TESTNET.limits.blockTimeMs,
    reserves: async () => [reserves[0], reserves[1]],
    async quote(req: QuoteRequest, at: Head): Promise<QuoteOutcome> {
      counts.quote++;
      if (quoteHold) await quoteHold;
      const fromPdex = kindOf(req.from) === 'PDEX';
      const [rIn, rOut] = fromPdex ? reserves : [reserves[1], reserves[0]];
      const r = req.kind === 'exactIn' ? getAmountOut(req.amount, rIn, rOut) : getAmountIn(req.amount, rIn, rOut);
      if (!r.ok) return 'no-quote';
      const value = r.value + (o.quoteOffset ?? 0n);
      const amountIn = req.kind === 'exactIn' ? req.amount : value;
      const amountOut = req.kind === 'exactIn' ? value : req.amount;
      const q: Quote = {
        ...req, amountIn, amountOut, reserveIn: rIn, reserveOut: rOut,
        impactBps: priceImpactBps(amountIn, amountOut, rIn, rOut), lpFee: lpFee(amountIn),
        at: { number: at.number, hash: at.hash }, fetchedAtMs: 0, endpoint: 'wss://polkadex-testnet.polkadex.ee',
        consistency: o.quoteOffset ? 'mismatch' : 'match',
      };
      return q;
    },
    async poolState(_at, address) {
      counts.poolState++;
      if (poolHold) await poolHold;
      return { reserves: [reserves[0], reserves[1]], lpSupply, held: address === null ? null : held };
    },
    crossCheck: async () => { counts.crossCheck++; return crossCheck; },
    balances: async () => { counts.balances++; return balances; },
    estimateFee: async () => { counts.fee++; return FEE; },
    describe: (plan) => {
      if (plan.kind === 'add') {
        return { section: 'assetConversion', method: 'addLiquidity', callHex: `0x2e01${[plan.pdexDesired, plan.usdtDesired, plan.pdexMin, plan.usdtMin].map((x) => x.toString(16)).join('')}`, args: { amount1Desired: plan.pdexDesired.toString() } };
      }
      if (plan.kind === 'remove') {
        return { section: 'assetConversion', method: 'removeLiquidity', callHex: `0x2e02${[plan.shares, plan.pdexMin, plan.usdtMin].map((x) => x.toString(16)).join('')}`, args: { lpTokenBurn: plan.shares.toString() } };
      }
      return {
        section: 'assetConversion', method: plan.kind === 'exactIn' ? 'swapExactTokensForTokens' : 'swapTokensForExactTokens',
        callHex: `0x2e0${plan.kind === 'exactIn' ? 3 : 4}${plan.amountIn.toString(16)}${plan.amountOutMin.toString(16)}${plan.amountOut.toString(16)}${plan.amountInMax.toString(16)}${plan.keepAlive ? '01' : '00'}`,
        args: { path: plan.path, amountIn: plan.amountIn.toString() },
      };
    },
    send(plan, callHex, account, h) {
      if (sendThrows) throw sendThrows;
      sent.push({ plan, callHex, account, h });
      h.emit({ type: 'openWallet' });
      return { cancelWatch: () => {}, done: Promise.resolve() };
    },
    verify: async () => ({ found: false, eraExpired: false, scannedTo: 0 }),
    close: async () => {},
  };
  return {
    session, sent, counts,
    emitHead(n?: number, hash?: string) { currentHead = n ?? currentHead + 1; const h = headAt(currentHead); for (const cb of heads) cb(hash ? { ...h, hash } : h); },
    setReserves(r: [bigint, bigint]) { reserves = r; },
    setLpSupply(v: bigint | null) { lpSupply = v; },
    setHeld(v: bigint) { held = v; },
    setSelfCheck(p: string[]) { selfCheckProblems = p; },
    setMaxConsumers(n: number) { maxConsumers = n; },
    holdPool() { let release!: () => void; poolHold = new Promise((r) => { release = () => { poolHold = null; r(); }; }); return release; },
    setCrossCheck(c: Partial<CrossCheckRun>) { crossCheck = { ...crossCheck, ...c }; },
    setBalances(b: typeof balances) { balances = b; },
    setState(s: ConnState) { state = s; for (const cb of stateCbs) cb(s); },
    upgrade(v = 394) { for (const cb of runtimeCbs) cb(v); },
    holdQuotes() { let release!: () => void; quoteHold = new Promise((r) => { release = () => { quoteHold = null; r(); }; }); return release; },
    failSend(e: Error | null) { sendThrows = e; },
    headCount: () => heads.size,
  };
}

/** Lets every pending promise chain settle. */
export async function flush(times = 6): Promise<void> {
  for (let i = 0; i < times; i++) await new Promise((r) => setTimeout(r, 0));
}

/** Timers that run only when told: debounce is deterministic. `delays` keeps each requested delay, in order. */
export function manualTimers() {
  const pending = new Map<number, () => void>();
  const delays: Array<number | undefined> = [];
  let id = 0;
  return {
    setTimeout: (fn: () => void, ms?: number) => { pending.set(++id, fn); delays.push(ms); return id; },
    clearTimeout: (h: unknown) => { pending.delete(h as number); },
    runAll: () => { const fns = [...pending.values()]; pending.clear(); fns.forEach((f) => f()); },
    size: () => pending.size,
    delays,
  };
}

export function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, m };
}
