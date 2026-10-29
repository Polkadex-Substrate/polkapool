// Phase flags (P0 testnet): Swap and Pool on; Move and the combined routes off
// until M5/M6. A flag that is on still needs its chain capability and the
// status file's permission before an operation can start.

export interface FeatureFlags {
  swap: boolean;
  pool: boolean;
  moveIn: boolean;
  moveOut: boolean;
  routeBuy: boolean;
  routeSell: boolean;
  sellAsOneApproval: boolean;
  feeInUsdt: { enabled: boolean; walletAllowlist: readonly string[] };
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
  sellAsOneApproval: true,
  feeInUsdt: { enabled: false, walletAllowlist: [] },
  walletConnect: false,
  selfDeliver: false,
  historyIndexer: false,
  testnetBanner: false,
  hbSdkWorker: false,
  lightClientOption: false,
};

export const TESTNET_FLAGS: Readonly<FeatureFlags> = Object.freeze({ ...BASE, testnetBanner: true });

/** Mainnet: everything off until the P1 gates clear (LLD 3.2 mainnet values are null). */
export const MAINNET_FLAGS: Readonly<FeatureFlags> = Object.freeze({ ...BASE, swap: false, pool: false });
