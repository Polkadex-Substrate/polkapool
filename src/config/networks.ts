// Network configuration (LLD 3.2). One place for every chain constant.
//
// Testnet values were read from chain on 2026-10-28 (testnet swap note) and
// cross-checked against the committed spec 393 metadata snapshot where the
// snapshot can show them. Mainnet values that do not exist yet are null: a
// null turns the feature off, `validateNetwork` refuses to run mainnet while
// any required value is null, and scripts/guards/mainnet-nulls.sh refuses a
// mainnet release.
//
// RPC policy: free endpoints first; keyed URLs never (guard keyed-url.sh);
// dead vendors never. Testnet has exactly one endpoint and no fallback.

import type { AssetKindJson } from '../core/encoding/assetKind.ts';
import type { NetworkId } from '../core/status/statusFile.ts';
import type { Trial } from '../core/trial.ts';
import { DEFAULT_LIMITS, type Limits } from './limits.ts';
import { MAINNET_FLAGS, TESTNET_FLAGS, type FeatureFlags } from './flags.ts';
import { SEPOLIA, type BridgeConfig } from './bridge.ts';
import { STATUS_KEY_SLOTS, statusKeysFrom } from './statusKeys.ts';

export type { NetworkId };
export type Hex = `0x${string}`;
export type AssetKey = 'PDEX' | 'USDT';

// The public explorer serves mainnet. This is a general resource link, not
// an explorer template for testnet transactions or accounts.
export const POLKADEX_EXPLORER_URL = 'https://explorer.polkadex.ee/';

export interface AssetConfig {
  key: AssetKey;
  symbol: string; // display name; never used to find a token (FR-G2)
  kind: AssetKindJson;
  assetsPalletId: string | null; // plain id for the Assets pallet; null for PDEX
  decimals: number; // cross-checked against chain metadata at start (FR-G4)
  minBalance: bigint; // PDEX: existential deposit; USDT: assets.asset(id).minBalance
  mustBeSufficient: boolean;
}

export interface StatusConfig {
  /**
   * Absolute address of the signed status file. It is served by the same
   * Cloudflare Worker as the app (deploy copies the signed file next to
   * index.html), so on the app's own origin it is a same-origin read; an IPFS
   * copy of the app reads the same address cross-origin (CORS in _headers).
   * Fallback if that host is down: the app fails closed for new operations
   * and recovery keeps working (docs/RELEASE.md, Status file fallback).
   */
  url: string;
  publicKeys: readonly [Hex, Hex, Hex] | null; // issued at the key ceremony (M7)
  threshold: 2;
  /**
   * The lowest status sequence this release accepts (DECISIONS 264). A file
   * below it is refused as a rollback on every read, so a first visit cannot
   * take an older open file put back in KV after a halt. After a halt, raise
   * it to the halt file's sequence and deploy (docs/RELEASE.md section 7a).
   * It never goes down (scripts/guards/status-min-seq.sh).
   */
  minSeq: number;
}

/** Where the release notes and the published releases live. null until they exist; the pages say "not published yet". */
export interface ReleaseLinks { notesUrl: string | null; publishUrl: string | null }

export interface PolkadexNetworkConfig {
  id: NetworkId;
  label: string;
  isTestnet: boolean;
  genesisHash: Hex | null;
  ss58Prefix: 88;
  rpc: { endpoints: readonly string[]; crossCheck: readonly string[]; userSelectable: readonly string[] };
  status: StatusConfig;
  minSpecVersion: number | null;
  assets: { PDEX: AssetConfig; USDT: AssetConfig | null };
  pool: { lpTokenId: string | null; account: string | null };
  /** Page templates of this network's own explorer: {hash}, with {block} where the page needs it, and {address}. */
  explorer: { extrinsicUrl: string | null; accountUrl: string | null };
  historyIndexerUrl: string | null;
  /**
   * Base of the testnet faucet API. The faucet page calls `{base}/status` and
   * `{base}/drip` from the browser, sending only the address; the faucet
   * server's nginx answers CORS for the testnet site and adds the API key
   * itself (DECISIONS 278, docs/TESTNET-FAUCET.md). Its origin is in the
   * testnet connect-src. null: no faucet (mainnet).
   */
  faucetUrl: string | null;
  /** Sepolia transfer configuration; mainnet remains null. */
  bridge: Readonly<BridgeConfig> | null;
  /**
   * Public site address: canonical link and link previews (OG tags). Brand
   * Polkadex, product address swap.polkadex.ee (decided 2026-10-29). The
   * testnet build keeps its own origin (LLD A7) so its storage and wallet
   * permissions never mix with the real app's.
   */
  siteUrl: string;
  /** Status and Help show these (FR-C2, FR-C4). Placeholders until the first published release. */
  release: Readonly<ReleaseLinks>;
  limits: Limits;
  /**
   * The limited mainnet test (DECISIONS 309): only these wallets may swap or
   * add to the pool, up to the limit. An empty list means nobody. null opens
   * the network to every wallet, which is a launch decision of the CEO.
   */
  trial: Readonly<Trial> | null;
  features: FeatureFlags;
}

const PDEX: AssetConfig = Object.freeze({
  key: 'PDEX',
  symbol: 'PDEX',
  kind: 'Native',
  assetsPalletId: null,
  decimals: 12,
  minBalance: 1_000_000_000_000n, // existential deposit 1 PDEX
  mustBeSufficient: false,
});

export const TESTNET: Readonly<PolkadexNetworkConfig> = Object.freeze({
  id: 'polkadex-testnet',
  label: 'Polkadex testnet',
  isTestnet: true,
  genesisHash: '0xc8e4ae0edf9fb6ce7432ea680038880d10ed34723e86f3982b1c6be911e35880',
  ss58Prefix: 88,
  rpc: Object.freeze({
    endpoints: Object.freeze(['wss://polkadex-testnet.polkadex.ee']),
    crossCheck: Object.freeze([]),
    userSelectable: Object.freeze(['wss://polkadex-testnet.polkadex.ee']),
  }),
  status: Object.freeze({
    url: 'https://swap-testnet.polkadex.ee/status.json',
    publicKeys: statusKeysFrom(STATUS_KEY_SLOTS['polkadex-testnet']),
    threshold: 2,
    minSeq: 0,
  }),
  minSpecVersion: 393,
  assets: Object.freeze({
    PDEX,
    USDT: Object.freeze({
      key: 'USDT',
      symbol: 'tUSDT',
      kind: Object.freeze({ WithId: '777001' }),
      assetsPalletId: '777001',
      decimals: 6,
      minBalance: 1n,
      mustBeSufficient: true,
    }),
  }),
  pool: Object.freeze({ lpTokenId: '256008', account: 'esnsVFAzp6U56mhTB6T9dQxYrkQyC8k9ajSpuXDdZWBRf6xs3' }),
  explorer: Object.freeze({ extrinsicUrl: null, accountUrl: null }),
  historyIndexerUrl: null,
  faucetUrl: 'https://faucet-testnet.polkadex.ee/faucet/v1',
  bridge: SEPOLIA,
  siteUrl: 'https://swap-testnet.polkadex.ee/',
  release: Object.freeze({ notesUrl: null, publishUrl: null }),
  limits: DEFAULT_LIMITS,
  trial: null,
  features: TESTNET_FLAGS,
});

export const MAINNET: Readonly<PolkadexNetworkConfig> = Object.freeze({
  id: 'polkadex',
  label: 'Polkadex',
  isTestnet: false,
  // Read from wss://rpc.polkadex.ee on 2026-12-16 (chain "Polkadex Main Network").
  genesisHash: '0x3920bcb4960a1eef5580cd5367ff3f430eef052774f78468852f7b9cb39f8a3c',
  ss58Prefix: 88,
  rpc: Object.freeze({
    endpoints: Object.freeze(['wss://rpc.polkadex.ee']),
    crossCheck: Object.freeze([]), // validator-run endpoints, PRD D16
    userSelectable: Object.freeze(['wss://rpc.polkadex.ee']),
  }),
  status: Object.freeze({
    url: 'https://swap.polkadex.ee/status.json',
    publicKeys: statusKeysFrom(STATUS_KEY_SLOTS.polkadex),
    threshold: 2,
    minSeq: 0,
  }),
  minSpecVersion: 394, // the runtime mainnet runs, with Ismp and HyperFungibleToken (read 2026-12-23, #110)
  assets: Object.freeze({ PDEX, USDT: null }), // created by governance (facts U3)
  pool: Object.freeze({ lpTokenId: null, account: null }), // after seeding
  // Checked on the live explorer on 2026-12-23 (#123): a transaction page needs its block number and hash.
  explorer: Object.freeze({ extrinsicUrl: `${POLKADEX_EXPLORER_URL}tx/{block}/{hash}`, accountUrl: `${POLKADEX_EXPLORER_URL}account/{address}` }),
  historyIndexerUrl: null,
  faucetUrl: null, // no faucet on mainnet
  bridge: null,
  siteUrl: 'https://swap.polkadex.ee/',
  release: Object.freeze({ notesUrl: null, publishUrl: null }),
  limits: DEFAULT_LIMITS,
  trial: Object.freeze({
    wallets: Object.freeze([
      'esoGuiQRmZqcKq4d1xyZZtbs9cBsdtTYmv1Fq7RZKtpbdJtrf',
      'esngZZgQPDT6X7L5pqDG91gbk5ce3trhzAdCtkJTx5BDVYAEq',
      'esoKC7Au3yTnJV1eXHjwnH8z474ibnYXtLkMHxiZs1fURw72d',
      'esnwg4V3arcDw7fwm1bJN9fwGZoJR811jJ7FByiDkrH4HrQ47',
    ]),
    maxSwapUsdt: 10_000_000n, // 10 USDT a swap (CEO, 2026-12-23)
  }),
  features: MAINNET_FLAGS,
});

export const NETWORKS: Readonly<Record<NetworkId, Readonly<PolkadexNetworkConfig>>> = Object.freeze({
  'polkadex-testnet': TESTNET,
  polkadex: MAINNET,
});

/**
 * The HFT asset id a move of `asset` uses on this network: the bridge's native
 * id for PDEX, the pool's asset id for USDT (never another token named USDT).
 * Null for PDEX when the network has no bridge, and for USDT when it has no USDT.
 */
export function moveAssetId(net: Readonly<PolkadexNetworkConfig>, asset: AssetKey): string | null {
  // USDT's id is an Assets pallet id, known without a bridge config, so saved
  // USDT moves stay readable when the current config has no bridge (DECISIONS 142).
  if (asset !== 'PDEX') return net.assets.USDT?.assetsPalletId ?? null;
  return net.bridge?.nativeAssetId ?? null;
}

/**
 * The HFT asset id a saved move row of `asset` must carry. Without a bridge in
 * the config PDEX has no configured id; saved rows are then read with the
 * native token's id, '0' on every Polkadex network so far (as before release
 * 394, review S1 L1), so they stay listed and exported. Nothing is tracked or
 * sent without a bridge; `moveAssetId` stays null for routes.
 */
export function savedMoveAssetId(net: Readonly<PolkadexNetworkConfig>, asset: AssetKey): string | null {
  return moveAssetId(net, asset) ?? (asset === 'PDEX' ? '0' : null);
}

/**
 * True when this network's moves use timeout 0 (Hyperbridge reads it as no
 * timeout): nothing expires, so Help answers "a transfer has not arrived"
 * instead of "transfer expired", and links to Help must use that question.
 */
export function noDeliveryDeadline(net?: Readonly<PolkadexNetworkConfig>): boolean {
  return net?.bridge?.timeoutSeconds === 0;
}

export function getNetwork(id: NetworkId): Readonly<PolkadexNetworkConfig> {
  return NETWORKS[id];
}

/** The build's network. P0 builds are testnet only. */
export function parseNetworkId(v: unknown): NetworkId | null {
  return v === 'polkadex' || v === 'polkadex-testnet' ? v : null;
}
