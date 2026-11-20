// Testnet exposes Swap, Pool and staged moves. An enabled flag still needs
// verified on-chain configuration and the status gate before signing.

export interface FeatureFlags {
  swap: boolean;
  pool: boolean;
  moveIn: boolean;
  moveOut: boolean;
  routeBuy: boolean;
  routeSell: boolean;
  sellAsOneApproval: boolean;
  feeInUsdt: { enabled: boolean; walletAllowlist: readonly string[] };
  /**
   * Wallets (extension keys, PolkadexAccount.source) that sign only with
   * CheckMetadataHash mode 1 (RFC-0078 metadata hash, roadmap S9-2). Every
   * other wallet signs mode 0. Empty means mode 1 is never used. DECISIONS 258:
   * NEEDS FABLE REVIEW before any wallet is added.
   */
  metadataHashWallets: readonly string[];
  walletConnect: boolean;
  selfDeliver: boolean;
  historyIndexer: boolean;
  testnetBanner: boolean;
  hbSdkWorker: boolean;
  lightClientOption: boolean;
}

const BASE: FeatureFlags = {
  swap: true,
  pool: true,
  moveIn: false,
  moveOut: false,
  routeBuy: false,
  routeSell: false,
  // Off everywhere until a network's release 394 run confirms where BridgeFees is taken from (DECISIONS 104).
  sellAsOneApproval: false,
  feeInUsdt: { enabled: false, walletAllowlist: [] },
  metadataHashWallets: [],
  walletConnect: false,
  selfDeliver: false,
  historyIndexer: false,
  testnetBanner: false,
  hbSdkWorker: false,
  lightClientOption: false,
};

export const TESTNET_FLAGS: Readonly<FeatureFlags> = Object.freeze({ ...BASE, testnetBanner: true, moveIn: true, moveOut: true, routeBuy: true, routeSell: true });

/** Mainnet: everything off until the P1 gates clear (LLD 3.2 mainnet values are null). */
export const MAINNET_FLAGS: Readonly<FeatureFlags> = Object.freeze({ ...BASE, swap: false, pool: false });
