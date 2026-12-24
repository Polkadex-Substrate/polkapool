import type { AdvisoryCaps } from '../core/bridge/caps.ts';

/**
 * The ERC-20 a wallet holds for a move asset. It is the bridge contract itself for PDEX and may be another contract
 * for USDT, where the bridge contract is a gateway. `bridgeContract` names the entry of `tokens` it belongs to, so a
 * changed route cannot show the old token.
 */
export interface WalletToken { address: `0x${string}`; bridgeContract: `0x${string}`; symbol: string; decimals: number }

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
  /** What a wallet holds and shows for each move asset. See `walletToken`. */
  walletTokens: Readonly<{ chainId: number; PDEX: Readonly<WalletToken>; USDT: Readonly<WalletToken> }>;
  stateMachine: string;
  palletId: `0x${string}`;
  /** The HFT asset id of the Polkadex native token (PDEX); tUSDT moves under the pool asset id (assets.USDT). */
  nativeAssetId: string;
  /** The Ethereum network's own currency, for its fees and wallet_addEthereumChain. */
  nativeCurrency: Readonly<{ name: string; symbol: string; decimals: number }>;
  /**
   * The timeout put into every send, both directions. Hyperbridge reads 0 as
   * no timeout: the transfer cannot expire and is never refunded by timeout,
   * so the app shows no expiry and offers no refund path. Token transfers
   * use 0 at launch (#245). Mainnet routes remain independently disabled.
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
  /**
   * True when this network's Ethereum token contracts hold transfers to Ethereum
   * to a shared daily payout cap, so that one past it waits until after 00:00 UTC
   * (issue 159). Only then does the text for a transfer to Ethereum that has not
   * arrived name that limit. Set it only once the deployed contracts have the cap.
   */
  hasDailyPayoutCap: boolean;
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
  // Sepolia uses 18 decimals for PDEX, while Polkadex uses 12. The tUSDT a wallet holds is the gateway's underlying
  // token; `tokens` keeps the gateway for routing. See the two pins in TESTING-BRIDGE.md.
  walletTokens: Object.freeze({
    chainId: 11155111,
    PDEX: Object.freeze({ address: '0x9c02d7ee15a9f5fcf0a50c2c19e6bb81e1c00ec9', bridgeContract: '0x9c02d7ee15a9f5fcf0a50c2c19e6bb81e1c00ec9', symbol: 'PDEX', decimals: 18 }),
    USDT: Object.freeze({ address: '0xefead3fd6e56a1721789eef2f23865d137f4ae69', bridgeContract: '0x48224cdca08dbeb1b388ad1d408584c23e33db3b', symbol: 'tUSDT', decimals: 6 }),
  }),
  stateMachine: 'SUBSTRATE-PDEX',
  palletId: '0x70616c6c5f686674',
  nativeAssetId: '0',
  nativeCurrency: Object.freeze({ name: 'Ether', symbol: 'ETH', decimals: 18 }),
  // Chain team, 2026-11-08 (runtime 394): use timeout 0 for bridge sends on testnet.
  timeoutSeconds: 0,
  relayerFee: 0n,
  // The Sepolia test token is not Tether's contract; the getter is not assumed.
  blockListCheck: Object.freeze({ PDEX: false, USDT: false }),
  // 2,500 USDT a transfer in both directions, at the pool token's 6 decimals, and no PDEX limit: a starting
  // setting for the launch, decided by the CEO on issue 159.
  advisoryCaps: Object.freeze({
    in: Object.freeze({ PDEX: null, USDT: 2_500_000_000n }),
    out: Object.freeze({ PDEX: null, USDT: 2_500_000_000n }),
  }),
  // The Sepolia token contracts do not have the daily payout cap yet (issue 159).
  hasDailyPayoutCap: false,
});

/**
 * The wallet token of a move asset, or null when it was written for another network or another bridge contract. The
 * metadata never comes from a saved record or an RPC response.
 */
export function walletToken(bridge: Readonly<BridgeConfig> | null | undefined, asset: 'PDEX' | 'USDT'): Readonly<WalletToken> | null {
  if (!bridge || bridge.walletTokens.chainId !== bridge.chainId) return null;
  const token = bridge.walletTokens[asset];
  return token.bridgeContract.toLowerCase() === bridge.tokens[asset].toLowerCase() ? token : null;
}

/** Refuse pasted contract addresses even when moving the other asset. */
export function bridgeContracts(bridge: Readonly<BridgeConfig>): string[] {
  const { host, tokens } = bridge, contracts = new Set<string>([host, tokens.PDEX, tokens.USDT]);
  for (const asset of ['PDEX', 'USDT'] as const) {
    const token = walletToken(bridge, asset);
    if (token) contracts.add(token.address);
  }
  return [...contracts];
}
