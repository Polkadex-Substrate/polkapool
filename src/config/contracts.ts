// Fixed host allowlist. HFT token addresses come from the Polkadex registry
// for the exact pool asset and are checked against this host and pallet peer.
import { SEPOLIA } from './bridge.ts';

export type Address = `0x${string}`;

export interface ContractEntry {
  name: string;
  chainId: number;
  address: Address;
}

export const CONTRACTS: readonly ContractEntry[] = Object.freeze([
  Object.freeze({ name: 'Sepolia ISMP host', chainId: SEPOLIA.chainId, address: SEPOLIA.host }),
]);
