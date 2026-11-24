// What the events of OUR extrinsic say happened (explorer tx-status.js rules).
// A failed extrinsic is still included (F-056); a batch with a failed item
// reports ExtrinsicSuccess at the outer level, so ItemFailed and
// BatchInterrupted are read too. polkadot.js SubmittableResult.events holds
// only the events whose phase is ApplyExtrinsic(our index).
//
// Success needs system.ExtrinsicSuccess. An empty or partial event list (the
// node could not give the events, or the reader got none) is NOT success: it
// is "unknown", settled later by reading the block by transaction hash.

import type { DispatchErrorInput } from '../core/errors/polkadexErrors.ts';
import { mapDispatchError } from '../core/errors/polkadexErrors.ts';
import type { TxOutcome } from '../core/lifecycle/txMachine.ts';

export interface EventRecordLike { event: { section: string; method: string; data: readonly unknown[] } }

const name = (x: any): string => (x == null ? 'Unknown' : typeof x === 'string' ? x : x.type ? String(x.type) : String(x));

/** DispatchError codec to the core input shape. */
export function toDispatchErrorInput(e: any, registry: any): DispatchErrorInput {
  try {
    if (e?.isModule) {
      try {
        const m = registry.findMetaError(e.asModule);
        return { kind: 'Module', section: String(m.section), name: String(m.name) };
      } catch {
        return { kind: 'Other', name: 'UnknownModuleError' };
      }
    }
    if (e?.isToken) return { kind: 'Token', name: name(e.asToken) };
    if (e?.isArithmetic) return { kind: 'Arithmetic', name: name(e.asArithmetic) };
    const t = typeof e?.type === 'string' && /^[A-Za-z]+$/.test(e.type) ? e.type : 'Other';
    return { kind: 'Other', name: t };
  } catch {
    return { kind: 'Other', name: 'Other' };
  }
}

export interface Outcome { outcome: TxOutcome; failedItem?: number }

export function outcomeFromEvents(events: readonly EventRecordLike[], registry: any): Outcome {
  let failed: unknown = null;
  let interrupted: { index: number; error: unknown } | null = null;
  let itemErr: unknown = null;
  let success = false;
  for (const rec of events) {
    const s = String(rec.event.section);
    const m = String(rec.event.method);
    const d = rec.event.data;
    if (s === 'system' && m === 'ExtrinsicFailed') failed = d[0];
    else if (s === 'system' && m === 'ExtrinsicSuccess') success = true;
    else if (s === 'utility' && m === 'BatchInterrupted') interrupted = { index: Number(d[0]), error: d[1] };
    else if (s === 'utility' && m === 'ItemFailed') itemErr = itemErr ?? d[0];
  }
  const fail = (err: unknown, extra: Partial<Outcome> = {}): Outcome => {
    const u = mapDispatchError(toDispatchErrorInput(err, registry));
    return { outcome: { ok: false, failure: { code: u.code } }, ...extra };
  };
  if (failed) return fail(failed);
  if (interrupted) return fail(interrupted.error, { failedItem: interrupted.index });
  if (itemErr) return fail(itemErr);
  if (!success) return { outcome: { ok: null, reason: 'noEvents' } };
  return { outcome: { ok: true } };
}

export type KindJson = 'Native' | { WithId: string };

/** NativeOrWithId codec (or plain JSON) to the app's JSON form; null when unreadable. */
export function assetKindOf(x: any): KindJson | null {
  try {
    if (x == null) return null;
    if (x === 'Native') return 'Native';
    if (x.isNative === true) return 'Native';
    if (x.isWithId === true) return { WithId: String(x.asWithId.toString()) };
    const j = typeof x.toJSON === 'function' ? x.toJSON() : x;
    if (j === 'Native' || j === 'native') return 'Native';
    if (j && typeof j === 'object') {
      if ('native' in j || 'Native' in j) return 'Native';
      const id = (j as Record<string, unknown>).withId ?? (j as Record<string, unknown>).WithId;
      if (id !== undefined && /^\d+$/.test(String(id))) return { WithId: String(id) };
    }
    return null;
  } catch {
    return null;
  }
}

export interface SwapExecuted {
  amountIn: bigint;
  amountOut: bigint;
  pathFirst: KindJson | null;
  pathLast: KindJson | null;
}

/**
 * What identifies the user's own swap among the extrinsic's events (audit
 * MON-17, roadmap S8-2): the plan's exact side (amount_in for exact-in,
 * amount_out for exact-out), the signer's 32-byte public key (Polkapool sends
 * to the signer, so it must be both `who` and `send_to`), and the plan's pair.
 */
export interface SwapWant { kind: 'exactIn' | 'exactOut'; amount: bigint; account: Uint8Array; path: readonly [KindJson, KindJson] }

/** An AccountId32 codec (or raw bytes) as its 32 bytes; null when unreadable (never a false match). */
function accountBytes(x: any): Uint8Array | null {
  try {
    const b: unknown = x instanceof Uint8Array ? x : x.toU8a();
    return b instanceof Uint8Array && b.length === 32 ? b : null;
  } catch {
    return null;
  }
}

const isAccount = (x: unknown, key: Uint8Array): boolean => {
  const b = accountBytes(x);
  return b !== null && key.length === 32 && b.every((v, i) => v === key[i]);
};

const sameKindJson = (a: KindJson | null, b: KindJson): boolean =>
  a !== null && (a === 'Native' || b === 'Native' ? a === b : BigInt(a.WithId) === BigInt(b.WithId));

function pathEnds(path: unknown): { first: KindJson | null; last: KindJson | null } {
  try {
    const items: any[] = path ? Array.from(path as Iterable<any>) : [];
    if (items.length >= 2) return { first: assetKindOf(items[0]?.[0]), last: assetKindOf(items[items.length - 1]?.[0]) };
  } catch { /* unreadable path: the result says so instead of guessing */ }
  return { first: null, last: null };
}

/**
 * Exact result amounts from assetConversion.SwapExecuted (FR-S6), never the estimate.
 *
 * Without `want` (the sell batch, which holds one swap), the first event.
 *
 * With `want`, only an event by and to the signer, for the plan's pair, whose
 * exact side equals the plan's amount. A fee paid in an asset can add swaps
 * of the same shape to the extrinsic (audit MON-17): a fee swap (asset to
 * PDEX) before the call and a refund swap (PDEX to asset) after it, both by
 * and to the signer. Runtime 394 reports those as SwapCreditExecuted, which
 * is never read here; for a runtime that reports them as SwapExecuted, a tie
 * is placed by that order: a plan selling for PDEX takes the last match (its
 * rival can only be the earlier fee swap), a plan selling PDEX the first (its
 * rival can only be the later refund). A tie for any other pair is
 * unreadable.
 */
export function readSwapExecuted(events: readonly EventRecordLike[], want?: SwapWant): SwapExecuted | null {
  const found: SwapExecuted[] = [];
  for (const rec of events) {
    if (rec.event.section !== 'assetConversion' || rec.event.method !== 'SwapExecuted') continue;
    // SwapExecuted { who, send_to, amount_in, amount_out, path: Vec<(AssetKind, Balance)> }
    const d = rec.event.data as readonly any[];
    const amountIn = d[2];
    const amountOut = d[3];
    if (!amountIn || !amountOut) { if (want) continue; return null; }
    const ends = pathEnds(d[4]);
    const e: SwapExecuted = { amountIn: BigInt(amountIn.toString()), amountOut: BigInt(amountOut.toString()), pathFirst: ends.first, pathLast: ends.last };
    if (!want) return e;
    if ((want.kind === 'exactIn' ? e.amountIn : e.amountOut) !== want.amount) continue;
    if (!isAccount(d[0], want.account) || !isAccount(d[1], want.account)) continue;
    if (!sameKindJson(e.pathFirst, want.path[0]) || !sameKindJson(e.pathLast, want.path[1])) continue;
    found.push(e);
  }
  if (found.length <= 1) return found[0] ?? null;
  if (want!.path[1] === 'Native') return found[found.length - 1]!;
  if (want!.path[0] === 'Native') return found[0]!;
  return null;
}

/** The fee actually charged, from transactionPayment.TransactionFeePaid or assetConversionTxPayment.AssetTxFeePaid. */
export function readFeePaid(events: readonly EventRecordLike[]): { fee: bigint; inAsset: boolean } | null {
  for (const rec of events) {
    const s = rec.event.section;
    const m = rec.event.method;
    const d = rec.event.data as readonly { toString(): string }[];
    if (s === 'transactionPayment' && m === 'TransactionFeePaid' && d[1]) return { fee: BigInt(d[1].toString()), inAsset: false };
    if (s === 'assetConversionTxPayment' && m === 'AssetTxFeePaid' && d[1]) return { fee: BigInt(d[1].toString()), inAsset: true };
  }
  return null;
}

export interface LiquidityEvent {
  kind: 'added' | 'removed';
  /** amount1 / amount2 of the event: the call's asset order, PDEX then USDT. */
  amount1: bigint;
  amount2: bigint;
  /** Pool shares received (added) or given back (removed). */
  shares: bigint;
  pool: [KindJson | null, KindJson | null];
  lpToken: string | null;
}

function poolIdOf(x: unknown): [KindJson | null, KindJson | null] {
  try {
    const items: any[] = x ? Array.from(x as Iterable<any>) : [];
    return items.length === 2 ? [assetKindOf(items[0]), assetKindOf(items[1])] : [null, null];
  } catch {
    return [null, null];
  }
}

const lpTokenOf = (x: any): string | null => {
  try { const s = x == null ? '' : String(x.toString()); return /^\d+$/.test(s) ? s : null; } catch { return null; }
};

/**
 * Exact pool results (FR-P2, LLD 5.3), never the estimate:
 *   LiquidityAdded { who, mint_to, pool_id, amount1_provided, amount2_provided, lp_token, lp_token_minted }
 *   LiquidityRemoved { who, withdraw_to, pool_id, amount1, amount2, lp_token, lp_token_burned, withdrawal_fee }
 * Field order read from the spec 393 metadata.
 */
export function readLiquidity(events: readonly EventRecordLike[]): LiquidityEvent | null {
  for (const rec of events) {
    if (rec.event.section !== 'assetConversion') continue;
    const m = rec.event.method;
    if (m !== 'LiquidityAdded' && m !== 'LiquidityRemoved') continue;
    const d = rec.event.data as readonly any[];
    const a1 = d[3];
    const a2 = d[4];
    const shares = d[6];
    if (!a1 || !a2 || !shares) return null;
    return {
      kind: m === 'LiquidityAdded' ? 'added' : 'removed',
      amount1: BigInt(a1.toString()), amount2: BigInt(a2.toString()), shares: BigInt(shares.toString()),
      pool: poolIdOf(d[2]), lpToken: lpTokenOf(d[5]),
    };
  }
  return null;
}
