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
