import { feeWithBuffer, spendableAsset, spendableNative, type AssetBalance, type NativeBalance } from '../amounts/balances.ts';

/** Exact conversion only: never round tokens away between chains. */
export function convertAmount(value: bigint, from: number, to: number): bigint {
  if (value <= 0n || value > (1n << 128n) - 1n) throw new Error('amount');
  if (![from, to].every((d) => Number.isInteger(d) && d >= 0 && d <= 30)) throw new Error('decimals');
  const factor = 10n ** BigInt(Math.abs(to - from));
  if (to < from && value % factor !== 0n) throw new Error('precision');
  const result = to < from ? value / factor : value * factor;
  if (result > (1n << 128n) - 1n) throw new Error('amount');
  return result;
}

const U128 = (1n << 128n) - 1n;
const checkDecimals = (...d: number[]): void => {
  if (!d.every((x) => Number.isInteger(x) && x >= 0 && x <= 30)) throw new Error('decimals');
};

/** The smallest amount that arrives as one unit on the receiving side, in sending units. */
export function smallestMove(from: number, to: number): bigint {
  checkDecimals(from, to);
  return from > to ? 10n ** BigInt(from - to) : 1n;
}

/**
 * Outbound moves (PRD FR-B10, LLD 3.8): the pallet burns the full amount but
 * the receiving side truncates, so the remainder would be lost. Round the
 * amount sent DOWN to what the receiving network can hold; the review shows
 * the rounded amount. An amount that would arrive as nothing is refused.
 */
export function roundDownForDestination(value: bigint, from: number, to: number): { sent: bigint; received: bigint; dropped: bigint } {
  if (value <= 0n || value > U128) throw new Error('amount');
  const unit = smallestMove(from, to);
  const sent = value - (value % unit);
  if (sent === 0n) throw new Error('zero');
  const received = to < from ? sent / unit : sent * 10n ** BigInt(to - from);
  if (received > U128) throw new Error('amount');
  return { sent, received, dropped: value - sent };
}

export function bridgeBudget(amount: bigint, tokenFee: bigint, deliveryFee: bigint, networkFee: bigint, nativeAsset: boolean) {
  if (amount <= 0n || tokenFee < 0n || deliveryFee < 0n || networkFee < 0n) throw new Error('amount');
  const token = amount + tokenFee;
  const network = (networkFee * 12n + 9n) / 10n;
  return { token, native: deliveryFee + network + (nativeAsset ? token : 0n) };
}

/**
 * What a follow-up swap may spend from an arrival: never more than arrived,
 * never the wallet minimum, and never the PDEX kept back for the swap fee
 * (buffered, when an estimate is known; the swap pre-flight still checks the
 * fee before review). Without a balance reading, the minimum is taken from
 * the arrival itself.
 */
export function arrivalSpend(
  received: bigint, asset: 'PDEX' | 'USDT', balances: { native: NativeBalance; usdt: AssetBalance } | null,
  minBalance: bigint, fee: bigint | null | 'failed', feeBufferBps: number,
): bigint {
  const pdex = asset === 'PDEX';
  const spendable = balances === null ? received - minBalance
    : pdex ? spendableNative(balances.native, minBalance, true) : spendableAsset(balances.usdt, minBalance, true);
  const reserve = pdex && typeof fee === 'bigint' ? feeWithBuffer(fee, feeBufferBps) : 0n;
  const spend = (received < spendable ? received : spendable) - reserve;
  return spend > 0n ? spend : 0n;
}

/** PDEX to have for fees on top of the wallet minimum: about five swaps (0.0194 PDEX each on testnet). */
const FEE_RESERVE_PDEX = 100_000_000_000n;

/**
 * The PDEX a wallet must still get before it can swap or move what arrives, or
 * null when it has enough. Fees are paid in PDEX only (DECISIONS 312), and the
 * wallet minimum always stays.
 */
export function pdexLacking(native: NativeBalance, minBalance: bigint): bigint | null {
  const kept = native.frozen - native.reserved > minBalance ? native.frozen - native.reserved : minBalance;
  const need = kept + FEE_RESERVE_PDEX - native.free;
  return need > 0n ? need : null;
}
