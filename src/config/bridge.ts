/** Public testnet endpoints. Token addresses are resolved from the finalized
 * HFT registry for the exact pool asset, then checked in both directions.
 * Never substitute another token just because its symbol is USDT. */
export interface BridgeConfig {
  chainId: number;
  /** Shown in the switch prompt and sent with wallet_addEthereumChain. */
  chainName: string;
  rpcUrl: string;
  explorerUrl: string;
  host: `0x${string}`;
  stateMachine: string;
  palletId: `0x${string}`;
  timeoutSeconds: number;
  /** Subsidised testnet delivery. PDEX units outbound; host fee-token units inbound. */
  relayerFee: bigint;
}

export const SEPOLIA: Readonly<BridgeConfig> = Object.freeze({
  chainId: 11155111,
  chainName: 'Sepolia',
  rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com',
  explorerUrl: 'https://sepolia.etherscan.io',
  host: '0x2EdB74C269948b60ec1000040E104cef0eABaae8',
  stateMachine: 'SUBSTRATE-PDEX',
  palletId: '0x70616c6c5f686674',
  timeoutSeconds: 86400,
  relayerFee: 0n,
});
