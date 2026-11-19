import { isTxReference } from '../../core/tx/reference.ts';
// Block explorer links for the Ethereum side of a move, built from the
// network's own bridge config (Sepolia Etherscan on the test network,
// Etherscan once a mainnet config exists), never from a constant in a screen.
// NFR-12: a person checks a contract or a transfer there, so a link is made
// only from a well-formed address or hash.
export interface ExplorerBase { explorerUrl: string }

const base = (c: ExplorerBase): string => c.explorerUrl.replace(/\/+$/, '');

export function explorerAddressUrl(c: ExplorerBase, address: string): string | null {
  return /^0x[0-9a-fA-F]{40}$/.test(address) ? `${base(c)}/address/${address}` : null;
}

export function explorerTxUrl(c: ExplorerBase, hash: string): string | null {
  return isTxReference(hash) ? `${base(c)}/tx/${hash}` : null;
}
