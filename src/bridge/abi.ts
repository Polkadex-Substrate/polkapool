// Narrow ABI codec for the audited HFT interface. No SDK or dynamic ABI loader.
import { keccak_256 } from '@noble/hashes/sha3';

// This pinned package was already used by polkadot.js. Its small JS-only
// Keccak avoids pulling the wallet cryptography/WASM into the initial chunk.
const keccakAsHex = (text: string): string => `0x${Array.from(keccak_256(new TextEncoder().encode(text)), (b) => b.toString(16).padStart(2, '0')).join('')}`;

export const hex = (s: string): string => {
  if (!/^0x(?:[a-fA-F0-9]{2})*$/.test(s)) throw new Error('hex');
  return s.slice(2).toLowerCase();
};
export const asciiHex = (s: string): string => `0x${Array.from(s, (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('')}`;
export const word = (v: bigint): string => {
  if (v < 0n || v >= 1n << 256n) throw new Error('uint256');
  return v.toString(16).padStart(64, '0');
};
export function address(a: string): string {
  const h = hex(a);
  if (h.length !== 40 || /^0+$/.test(h)) throw new Error('address');
  // Lower/upper case is allowed; mixed case must have a valid EIP-55 checksum.
  const raw = a.slice(2);
  const hash = keccakAsHex(h).slice(2);
  if (raw !== raw.toLowerCase() && raw !== raw.toUpperCase()
    && [...h].some((c, i) => /[a-f]/.test(c) && raw[i] !== (parseInt(hash[i]!, 16) >= 8 ? c.toUpperCase() : c))) throw new Error('address');
  return `0x${h}`;
}
const bytes = (v: string): string => { const h = hex(v); return word(BigInt(h.length / 2)) + h.padEnd(Math.ceil(h.length / 64) * 64, '0'); };
export const selector = (signature: string): string => keccakAsHex(signature).slice(0, 10);
export const call = (signature: string, ...words: string[]): string => selector(signature) + words.join('');
export const addressWord = (a: string): string => hex(address(a)).padStart(64, '0');
export const bytesCall = (signature: string, value: string): string => call(signature, word(32n), bytes(value));
export function uint(data: string, index = 0): bigint {
  const h = hex(data);
  if (h.length < (index + 1) * 64) throw new Error('short ABI response');
  return BigInt(`0x${h.slice(index * 64, (index + 1) * 64)}`);
}
export function returnedBytes(data: string): string {
  const h = hex(data);
  const offset = Number(uint(data));
  if (offset !== 32) throw new Error('ABI offset');
  const length = Number(uint(data, 1));
  if (!Number.isSafeInteger(length) || length < 0 || length * 2 > h.length - 128) throw new Error('ABI length');
  return `0x${h.slice(128, 128 + length * 2)}`;
}
export const returnedAddress = (data: string): string => {
  if (uint(data) >> 160n) throw new Error('ABI address');
  return address(`0x${hex(data).slice(24, 64)}`);
};
export interface EvmSend { dest: string; to: string; amount: bigint; timeout: number; relayerFee: bigint }
export function sendCall(method: 'send' | 'quote', p: EvmSend): string {
  // 0 is no timeout in Hyperbridge (testnet config); otherwise a whole number of seconds.
  if (!Number.isSafeInteger(p.timeout) || p.timeout < 0) throw new Error('timeout');
  const dest = bytes(p.dest), to = bytes(p.to);
  const tuple = word(192n) + word(BigInt(192 + dest.length / 2)) + word(p.amount)
    + word(BigInt(p.timeout)) + word(p.relayerFee) + word(BigInt(192 + (dest.length + to.length) / 2))
    + dest + to + bytes('0x');
  return call(`${method}((bytes,bytes,uint256,uint64,uint256,bytes))`, word(32n), tuple);
}
export const SENT_TOPIC = keccakAsHex('Sent(address,bytes,string,uint256,bytes32)');
