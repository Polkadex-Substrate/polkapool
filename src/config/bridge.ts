import type { AdvisoryCaps } from '../core/bridge/caps.ts';

/** Public testnet endpoints. Token addresses are resolved from the finalized
 * HFT registry for the exact pool asset, then checked in both directions.
 * Never substitute another token just because its symbol is USDT. */
export interface BridgeConfig {
  chainId: number;
  /** Shown in the switch prompt and sent with wallet_addEthereumChain. */
  chainName: string;
  rpcUrl: string;
  explorerUrl: string;
  /** The explorer's name as shown on links: Etherscan for Ethereum, Sepolia Etherscan for Sepolia. */
  explorerName: string;
  host: `0x${string}`;
  stateMachine: string;
  palletId: `0x${string}`;
  timeoutSeconds: number;
  /** Subsidised testnet delivery. PDEX units outbound; host fee-token units inbound. */
  relayerFee: bigint;
  /**
   * Tokens whose Ethereum contract exposes the issuer block list getter
   * `isBlackListed(address)` (PRD FR-B10). Only a token marked true is asked;
   * any other shows "not checked" in the review, never a pass.
   */
  blockListCheck: Readonly<{ PDEX: boolean; USDT: boolean }>;
  /**
   * Per-transfer advisory caps (PRD FR-B8), per direction and token, in
   * Polkadex base units; null = no cap. App limits, not enforced by the chain.
   */
  advisoryCaps: Readonly<AdvisoryCaps>;
}

export const SEPOLIA: Readonly<BridgeConfig> = Object.freeze({
  chainId: 11155111,
  chainName: 'Sepolia',
  rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com',
  explorerUrl: 'https://sepolia.etherscan.io',
  explorerName: 'Sepolia Etherscan',
  host: '0x2EdB74C269948b60ec1000040E104cef0eABaae8',
  stateMachine: 'SUBSTRATE-PDEX',
  palletId: '0x70616c6c5f686674',
  timeoutSeconds: 86400,
  relayerFee: 0n,
  // The Sepolia test token is not Tether's contract; the getter is not assumed.
  blockListCheck: Object.freeze({ PDEX: false, USDT: false }),
  // The PRD's launch example, 10,000 USDT at the pool token's 6 decimals, so testers see the limit.
  advisoryCaps: Object.freeze({
    in: Object.freeze({ PDEX: null, USDT: 10_000_000_000n }),
    out: Object.freeze({ PDEX: null, USDT: 10_000_000_000n }),
  }),
});
