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

/**
 * Why `value` cannot receive a move: not 20 bytes, or one of `contracts` (the
 * token gateway contract, the underlying token, the ISMP host or a pinned
 * token). Tokens sent to a contract the move itself uses can never be claimed.
 */
export function evmRecipientProblem(value: unknown, contracts: readonly string[]): EvmAddressProblem | 'contract' | null {
  const problem = evmAddressProblem(value);
  if (problem !== null) return problem;
  const lower = (value as string).toLowerCase();
  return contracts.some((c) => c.toLowerCase() === lower) ? 'contract' : null;
}

/** `evmAddress20`, and also throws 'move.evmRecipientContract' when the address is one of `contracts`. */
export function evmRecipient20(value: unknown, contracts: readonly string[]): `0x${string}` {
  if (evmRecipientProblem(value, contracts) === 'contract') throw new Error('move.evmRecipientContract');
  return evmAddress20(value);
}
