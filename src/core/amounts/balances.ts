// What a wallet can spend, the Max button, and "Left after". Import-free.

import { bpsUp, maxBig } from './rounding.ts';

export interface NativeBalance {
  free: bigint;
  reserved: bigint;
  frozen: bigint;
  /** System.Account consumers: what keeps this account alive and counts against the runtime's limit; absent when not read. */
  consumers?: number;
}
export type AssetStatus = 'Liquid' | 'Frozen' | 'Blocked' | 'none';
export interface AssetBalance { balance: bigint; status: AssetStatus }

/**
 * FRAME reducible balance for the native token:
 * untouchable = max(frozen - reserved, 0), raised to the existential deposit
 * when keepAlive. Equals PRD FR-S8's `free - max(frozen, ED)` when reserved = 0.
 */
export function spendableNative(b: NativeBalance, ed: bigint, keepAlive: boolean): bigint {
  let untouchable = maxBig(b.frozen - b.reserved, 0n);
  if (keepAlive) untouchable = maxBig(untouchable, ed);
  return maxBig(b.free - untouchable, 0n);
}

/** Spendable balance of a pallet-assets token; frozen or blocked accounts spend nothing. */
export function spendableAsset(b: AssetBalance, minBalance: bigint, keepAlive: boolean): bigint {
  if (b.status !== 'Liquid') return 0n;
  return keepAlive ? maxBig(b.balance - minBalance, 0n) : b.balance;
}

/** Fee estimate with the safety buffer (PRD FR-S8: x 1.2 is bufferBps 2000), rounded up. */
export function feeWithBuffer(fee: bigint, bufferBps: number): bigint {
  return bpsUp(fee, 10_000 + bufferBps);
}

/**
 * Max button. `feeInSameAsset` is the buffered fee when the fee is paid in the
 * token being spent (0 otherwise); `extraInSameAsset` covers anything else that
 * leaves in the same token. Never negative.
 */
export function maxSpend(spendable: bigint, feeInSameAsset: bigint, extraInSameAsset: bigint): bigint {
  return maxBig(spendable - feeInSameAsset - extraInSameAsset, 0n);
}

/**
 * "Left after" (UX rule 7.7): balance minus everything that leaves. The
 * minimum the wallet must keep is NOT subtracted, because it stays. The result
 * can be negative, which means the plan does not fit; callers treat that as a
 * preflight failure rather than showing it.
 */
export function leftAfter(balance: bigint, leaves: readonly bigint[]): bigint {
  return leaves.reduce((acc, x) => acc - x, balance);
}
