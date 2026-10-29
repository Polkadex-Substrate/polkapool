// AssetConversionApi arguments and results as raw state_call bytes.
// Import-free. Matches the testnet note's worked example byte for byte.

import { encodeAssetKind, encodePath, type AssetKindJson } from './assetKind.ts';
import { bytesToHex, concatBytes, encodeBool, encodeU128, decodeOptionU128, decodeOptionU128Pair, type Hex } from './scale.ts';

export const RUNTIME_API = Object.freeze({
  quoteExactIn: 'AssetConversionApi_quote_price_exact_tokens_for_tokens',
  quoteExactOut: 'AssetConversionApi_quote_price_tokens_for_exact_tokens',
  getReserves: 'AssetConversionApi_get_reserves',
});

/** (asset1, asset2, amount: u128, include_fee: bool). Use include_fee = true (TSI). */
export function encodeQuoteArgs(a1: AssetKindJson, a2: AssetKindJson, amount: bigint, includeFee: boolean): Hex {
  return bytesToHex(concatBytes(encodeAssetKind(a1), encodeAssetKind(a2), encodeU128(amount), encodeBool(includeFee)));
}

export function encodeGetReservesArgs(a1: AssetKindJson, a2: AssetKindJson): Hex {
  return bytesToHex(concatBytes(encodeAssetKind(a1), encodeAssetKind(a2)));
}

/** Option<u128>; null = no pool or no liquidity. */
export const decodeQuoteResult = decodeOptionU128;

/** Option<(u128, u128)> in the order asked; null = no pool. */
export const decodeReservesResult = decodeOptionU128Pair;

/**
 * Argument bytes of swap_exact_tokens_for_tokens(path, amount_in, amount_out_min,
 * send_to, keep_alive), WITHOUT the 2-byte call index (the app never hardcodes
 * call indices; tests prepend the index read from metadata).
 */
export function encodeSwapExactInArgs(
  path: readonly AssetKindJson[], amountIn: bigint, amountOutMin: bigint, sendTo: Uint8Array, keepAlive: boolean,
): Hex {
  if (sendTo.length !== 32) throw new RangeError('send_to must be a 32-byte account id');
  return bytesToHex(concatBytes(encodePath(path), encodeU128(amountIn), encodeU128(amountOutMin), sendTo, encodeBool(keepAlive)));
}

/** swap_tokens_for_exact_tokens(path, amount_out, amount_in_max, send_to, keep_alive), no call index. */
export function encodeSwapExactOutArgs(
  path: readonly AssetKindJson[], amountOut: bigint, amountInMax: bigint, sendTo: Uint8Array, keepAlive: boolean,
): Hex {
  if (sendTo.length !== 32) throw new RangeError('send_to must be a 32-byte account id');
  return bytesToHex(concatBytes(encodePath(path), encodeU128(amountOut), encodeU128(amountInMax), sendTo, encodeBool(keepAlive)));
}
