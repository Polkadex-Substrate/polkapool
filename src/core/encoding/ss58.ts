// SS58 address rules for Polkadex (prefix 88, addresses start "es").
// Import-free: the blake2b-512 hash for the checksum is passed in by the
// caller (chain layer passes @polkadot/util-crypto), so this module runs in
// Node tests and keeps core free of packages.
//
// Rules (FR-W4, explorer wallet-safety F-012): only prefix 88 is accepted; a
// 0x hex string (a hash or a raw key pasted by mistake) is rejected outright;
// only 32-byte account ids (sr25519/ed25519 public keys) are accepted.

export const POLKADEX_SS58_PREFIX = 88;

export type Blake2b512 = (data: Uint8Array) => Uint8Array;
export type Ss58Failure = 'empty' | 'hex' | 'alphabet' | 'length' | 'prefix' | 'checksum';
export type Ss58Result = { ok: true; publicKey: Uint8Array; prefix: number } | { ok: false; reason: Ss58Failure };

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const SS58PRE = Uint8Array.of(0x53, 0x53, 0x35, 0x38, 0x50, 0x52, 0x45); // "SS58PRE"

export function base58Decode(s: string): Uint8Array | null {
  let n = 0n;
  for (const ch of s) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) return null;
    n = n * 58n + BigInt(i);
  }
  const bytes: number[] = [];
  while (n > 0n) { bytes.unshift(Number(n & 0xffn)); n >>= 8n; }
  let zeros = 0;
  while (zeros < s.length && s[zeros] === '1') zeros++;
  return Uint8Array.from([...new Array<number>(zeros).fill(0), ...bytes]);
}

export function base58Encode(b: Uint8Array): string {
  let n = 0n;
  for (const x of b) n = (n << 8n) | BigInt(x);
  let s = '';
  while (n > 0n) { s = ALPHABET[Number(n % 58n)] + s; n /= 58n; }
  for (const x of b) { if (x !== 0) break; s = '1' + s; }
  return s;
}

function prefixBytes(prefix: number): Uint8Array {
  if (prefix < 64) return Uint8Array.of(prefix);
  // Two-byte form per the SS58 spec.
  const first = ((prefix & 0b0000_0000_1111_1100) >> 2) | 0b0100_0000;
  const second = (prefix >> 8) | ((prefix & 0b0000_0000_0000_0011) << 6);
  return Uint8Array.of(first, second);
}

function decodePrefix(b: Uint8Array): { prefix: number; len: number } | null {
  const b0 = b[0] as number; // undefined (empty input) fails both comparisons below: null
  if (b0 < 64) return { prefix: b0, len: 1 };
  if (b0 < 128) {
    const b1 = b[1];
    if (b1 === undefined) return null;
    const lower = ((b0 << 2) | (b1 >> 6)) & 0xff;
    const upper = b1 & 0b0011_1111;
    return { prefix: lower | (upper << 8), len: 2 };
  }
  return null;
}

function checksum(hash: Blake2b512, payload: Uint8Array): Uint8Array {
  const data = new Uint8Array(SS58PRE.length + payload.length);
  data.set(SS58PRE, 0);
  data.set(payload, SS58PRE.length);
  return hash(data).subarray(0, 2);
}

export function checkSs58(address: string, hash: Blake2b512, expectedPrefix = POLKADEX_SS58_PREFIX): Ss58Result {
  const s = String(address ?? '').trim();
  if (!s) return { ok: false, reason: 'empty' };
  if (/^0x/i.test(s)) return { ok: false, reason: 'hex' };
  const raw = base58Decode(s);
  if (!raw) return { ok: false, reason: 'alphabet' };
  const p = decodePrefix(raw);
  if (!p) return { ok: false, reason: 'prefix' };
  if (raw.length !== p.len + 32 + 2) return { ok: false, reason: 'length' };
  const payload = raw.subarray(0, p.len + 32);
  const sum = raw.subarray(p.len + 32);
  const expected = checksum(hash, payload);
  if (sum[0] !== expected[0] || sum[1] !== expected[1]) return { ok: false, reason: 'checksum' };
  if (p.prefix !== expectedPrefix) return { ok: false, reason: 'prefix' };
  return { ok: true, publicKey: raw.slice(p.len, p.len + 32), prefix: p.prefix };
}

/**
 * Decodes an address under ANY prefix (checksum still verified). Wallet
 * extensions hand back addresses under prefix 42, 0 or others; the app
 * compares and re-encodes by public key, never by printed text (UX rule 7.6).
 */
export function decodeAnySs58(address: string, hash: Blake2b512): Ss58Result {
  const s = String(address ?? '').trim();
  if (!s) return { ok: false, reason: 'empty' };
  if (/^0x/i.test(s)) return { ok: false, reason: 'hex' };
  const raw = base58Decode(s);
  if (!raw) return { ok: false, reason: 'alphabet' };
  const p = decodePrefix(raw);
  if (!p) return { ok: false, reason: 'prefix' };
  return checkSs58(s, hash, p.prefix);
}

/** The 32-byte public key of an address at any prefix; empty (matches no key) when it does not decode. */
export function publicKeyOf(address: string, hash: Blake2b512): Uint8Array {
  const d = decodeAnySs58(address, hash);
  return d.ok ? d.publicKey : new Uint8Array(0);
}

/** Same account? Compares public keys; anything that does not decode is "not the same" (never a false match). */
export function sameAccount(a: string, b: string, hash: Blake2b512): boolean {
  const x = decodeAnySs58(a, hash);
  const y = decodeAnySs58(b, hash);
  if (!x.ok || !y.ok) return false;
  for (let i = 0; i < 32; i++) if (x.publicKey[i] !== y.publicKey[i]) return false;
  return true;
}

export function encodeSs58(publicKey: Uint8Array, hash: Blake2b512, prefix = POLKADEX_SS58_PREFIX): string {
  if (publicKey.length !== 32) throw new RangeError('expected a 32-byte public key');
  const pre = prefixBytes(prefix);
  const payload = new Uint8Array(pre.length + 32);
  payload.set(pre, 0);
  payload.set(publicKey, pre.length);
  const sum = checksum(hash, payload);
  const full = new Uint8Array(payload.length + 2);
  full.set(payload, 0);
  full.set(sum, payload.length);
  return base58Encode(full);
}
