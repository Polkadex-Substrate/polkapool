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
