// NativeOrWithId<u128>, the Polkadex AssetConversion asset kind. Import-free.
//
// JSON form (what polkadot.js takes): 'Native' or { WithId: '<decimal u128>' }.
// Ids are decimal strings, never JS numbers (u128 does not fit a double).
// SCALE: Native = 0x00; WithId(id) = 0x01 ++ u128 LE.

import { U128_MAX } from '../amounts/rounding.ts';
import { concatBytes, encodeCompact, encodeU128, decodeU128, bytesToHex, type Hex } from './scale.ts';

export type AssetKindJson = 'Native' | { WithId: string };

const ID_RE = /^(0|[1-9]\d*)$/;

export function isValidAssetId(id: string): boolean {
  return ID_RE.test(id) && BigInt(id) <= U128_MAX;
}

export function withId(id: string): AssetKindJson {
  if (!isValidAssetId(id)) throw new RangeError(`not a u128 decimal asset id: ${id}`);
  return { WithId: id };
}

export function isNative(k: AssetKindJson): k is 'Native' {
  return k === 'Native';
}

export function sameAssetKind(a: AssetKindJson, b: AssetKindJson): boolean {
  if (isNative(a) || isNative(b)) return a === b;
  return BigInt(a.WithId) === BigInt(b.WithId);
}

export function encodeAssetKind(k: AssetKindJson): Uint8Array {
  if (isNative(k)) return Uint8Array.of(0);
  if (!isValidAssetId(k.WithId)) throw new RangeError(`not a u128 decimal asset id: ${k.WithId}`);
  return concatBytes(Uint8Array.of(1), encodeU128(BigInt(k.WithId)));
}

/** Decodes one asset kind at `offset`; returns the kind and the bytes read. */
export function decodeAssetKind(b: Uint8Array, offset = 0): { kind: AssetKindJson; read: number } {
  const tag = b[offset];
  if (tag === 0) return { kind: 'Native', read: 1 };
  if (tag === 1) return { kind: { WithId: decodeU128(b, offset + 1).toString() }, read: 17 };
  throw new TypeError('unknown NativeOrWithId variant');
}

export function assetKindHex(k: AssetKindJson): Hex {
  return bytesToHex(encodeAssetKind(k));
}

/** Vec<Box<AssetKind>>: compact length ++ each kind. */
export function encodePath(path: readonly AssetKindJson[]): Uint8Array {
  return concatBytes(encodeCompact(path.length), ...path.map(encodeAssetKind));
}

/** The direct-pair swap path (FR-S9: no multi-hop). */
export function directPath(from: AssetKindJson, to: AssetKindJson): [AssetKindJson, AssetKindJson] {
  if (sameAssetKind(from, to)) throw new RangeError('a swap path needs two different assets');
  return [from, to];
}
