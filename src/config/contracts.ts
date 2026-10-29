// Ethereum contract allowlist (LLD 7.1 T7). Empty until Move (M5): no
// Ethereum address is used by any feature in this release. Every entry added
// later must be EIP-55 checksummed (build guard) and self-checked against
// chain state at start-up.

export type Address = `0x${string}`;

export interface ContractEntry {
  name: string;
  chainId: number;
  address: Address;
}

export const CONTRACTS: readonly ContractEntry[] = Object.freeze([]);
