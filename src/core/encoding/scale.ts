// The few SCALE primitives this app needs, by hand. Import-free.
// Used for the hand-written read path (raw state_call, LLD S1) and to pin the
// exact bytes of the runtime API arguments in tests.

import { U128_MAX } from '../amounts/rounding.ts';

export type Hex = `0x${string}`;

const HEX_RE = /^0x([0-9a-fA-F]{2})*$/;

export function isHex(s: unknown): s is Hex {
  return typeof s === 'string' && HEX_RE.test(s);
}

export function bytesToHex(b: Uint8Array): Hex {
  let s = '0x';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s as Hex;
}

export function hexToBytes(h: string): Uint8Array {
  if (!isHex(h)) throw new TypeError('not an even-length 0x hex string');
  const out = new Uint8Array((h.length - 2) / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(2 + 2 * i, 4 + 2 * i), 16);
  return out;
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** u128 little endian, 16 bytes (not compact). */
export function encodeU128(v: bigint): Uint8Array {
  if (v < 0n || v > U128_MAX) throw new RangeError('u128 out of range');
  const out = new Uint8Array(16);
  let x = v;
  for (let i = 0; i < 16; i++) { out[i] = Number(x & 0xffn); x >>= 8n; }
  return out;
}

export function decodeU128(b: Uint8Array, offset = 0): bigint {
  if (b.length < offset + 16) throw new RangeError('not enough bytes for u128');
  let v = 0n;
  for (let i = 15; i >= 0; i--) v = (v << 8n) | BigInt(b[offset + i] as number);
  return v;
}

export function encodeBool(v: boolean): Uint8Array {
  return Uint8Array.of(v ? 1 : 0);
}

/** SCALE compact for unsigned integers (used here for vector lengths). */
export function encodeCompact(v: bigint | number): Uint8Array {
  const n = BigInt(v);
  if (n < 0n) throw new RangeError('compact takes unsigned values');
  if (n < 1n << 6n) return Uint8Array.of(Number(n << 2n));
  if (n < 1n << 14n) {
    const x = Number((n << 2n) | 1n);
    return Uint8Array.of(x & 0xff, x >> 8);
  }
  if (n < 1n << 30n) {
    const x = (n << 2n) | 2n;
    return Uint8Array.of(Number(x & 0xffn), Number((x >> 8n) & 0xffn), Number((x >> 16n) & 0xffn), Number((x >> 24n) & 0xffn));
  }
  const bytes: number[] = [];
  let x = n;
  while (x > 0n) { bytes.push(Number(x & 0xffn)); x >>= 8n; }
  if (bytes.length > 67) throw new RangeError('compact too large');
  return Uint8Array.of(((bytes.length - 4) << 2) | 3, ...bytes);
}

/** Decodes Option<u128>: 0x00 = None, 0x01 ++ 16 bytes = Some. Rejects trailing bytes. */
export function decodeOptionU128(h: string): bigint | null {
  const b = hexToBytes(h);
  if (b.length === 1 && b[0] === 0) return null;
  if (b.length === 17 && b[0] === 1) return decodeU128(b, 1);
  throw new TypeError('not a SCALE Option<u128>');
}

/** Decodes Option<(u128, u128)>. Rejects trailing bytes. */
export function decodeOptionU128Pair(h: string): [bigint, bigint] | null {
  const b = hexToBytes(h);
  if (b.length === 1 && b[0] === 0) return null;
  if (b.length === 33 && b[0] === 1) return [decodeU128(b, 1), decodeU128(b, 17)];
  throw new TypeError('not a SCALE Option<(u128, u128)>');
}
