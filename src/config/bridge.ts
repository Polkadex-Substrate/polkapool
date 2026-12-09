import type { AdvisoryCaps } from '../core/bridge/caps.ts';

/** Public testnet endpoints. Token addresses are read from the finalized
 * HFT registry for the exact pool asset, checked in both directions and must
 * equal the configured `tokens`. Never substitute another token just because
 * its symbol is USDT. */
export interface BridgeConfig {
  chainId: number;
  /** Shown in the switch prompt and sent with wallet_addEthereumChain. */
  chainName: string;
  rpcUrl: string;
  explorerUrl: string;
  /** The explorer's name as shown on links: Etherscan for Ethereum, Sepolia Etherscan for Sepolia. */
  explorerName: string;
  host: `0x${string}`;
  /**
   * The Ethereum token contracts the chain registered for each move asset
   * (HyperFungibleToken.TokenContracts). A route whose registry entry is any
   * other contract is refused, so a re-registration needs a release.
   */
  tokens: Readonly<{ PDEX: `0x${string}`; USDT: `0x${string}` }>;
  stateMachine: string;
  palletId: `0x${string}`;
  /** The HFT asset id of the Polkadex native token (PDEX); tUSDT moves under the pool asset id (assets.USDT). */
  nativeAssetId: string;
  /** The Ethereum network's own currency, for its fees and wallet_addEthereumChain. */
  nativeCurrency: Readonly<{ name: string; symbol: string; decimals: number }>;
  /**
   * The timeout put into every send, both directions. Hyperbridge reads 0 as
   * no timeout: the transfer cannot expire and is never refunded by timeout,
   * so the app shows no expiry and offers no refund path. 0 is accepted on a
   * testnet only (validate.ts); a mainnet window is a decision still to make.
   */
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
  // Hyperbridge's own Sepolia host (polytope-labs/hyperbridge@57982b9), the one both Sepolia token contracts name
  // (host(), read on 2026-12-09, issue 102).
  host: '0x9AA003594d59C62EE17A73A569Fd7B1DbdBd71E1',
  // Testnet runtime 394 registrations, read on 2026-11-09 (test/fixtures/storage-394.json).
  tokens: Object.freeze({ PDEX: '0x9c02d7ee15a9f5fcf0a50c2c19e6bb81e1c00ec9', USDT: '0x48224cdca08dbeb1b388ad1d408584c23e33db3b' }),
  stateMachine: 'SUBSTRATE-PDEX',
  palletId: '0x70616c6c5f686674',
  nativeAssetId: '0',
  nativeCurrency: Object.freeze({ name: 'Ether', symbol: 'ETH', decimals: 18 }),
  // Chain team, 2026-11-08 (runtime 394): use timeout 0 for bridge sends on testnet.
  timeoutSeconds: 0,
  relayerFee: 0n,
  // The Sepolia test token is not Tether's contract; the getter is not assumed.
  blockListCheck: Object.freeze({ PDEX: false, USDT: false }),
  // The PRD's launch example, 10,000 USDT at the pool token's 6 decimals, so testers see the limit.
  advisoryCaps: Object.freeze({
    in: Object.freeze({ PDEX: null, USDT: 10_000_000_000n }),
    out: Object.freeze({ PDEX: null, USDT: 10_000_000_000n }),
  }),
});
