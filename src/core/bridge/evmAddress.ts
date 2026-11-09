// An Ethereum address is exactly 20 bytes: 0x and 40 hex characters. The
// Polkadex HFT send takes the recipient as plain Bytes, and testnet runtime
// 394 does not check its length, so a 32-byte left-padded word or a byte too
// many or too few would be accepted on chain and the tokens could never be
// claimed. Every place an Ethereum address enters a move uses this check, and
// the bridge chain applies it to the bytes it encodes. Import-free.

export type EvmAddressProblem = 'empty' | 'notHex' | 'length' | 'zero';

/** Why `value` is not a 20-byte Ethereum address, or null when it is one. */
export function evmAddressProblem(value: unknown): EvmAddressProblem | null {
  if (typeof value !== 'string' || value === '' || value === '0x') return 'empty';
  if (!/^0x[0-9a-fA-F]+$/.test(value)) return 'notHex';
  if (value.length !== 42) return 'length';
  return /^0x0{40}$/.test(value) ? 'zero' : null;
}

/** The address in lower case; throws 'move.evmAddress' unless it is exactly 20 bytes (and not the zero address). */
export function evmAddress20(value: unknown): `0x${string}` {
  if (evmAddressProblem(value) !== null) throw new Error('move.evmAddress');
  return (value as string).toLowerCase() as `0x${string}`;
}
