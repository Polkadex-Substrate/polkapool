// Startup and build-time config validation (LLD 3.2). Fails closed: an empty
// list means usable; any entry means the app shows "This app's settings do not
// match the network" and starts nothing.

import type { FeatureFlags } from './flags.ts';
import { U128_MAX } from '../core/amounts/rounding.ts';
import { isValidAssetId } from '../core/encoding/assetKind.ts';
import { capProblems } from '../core/bridge/caps.ts';
import { walletToken, type BridgeConfig } from './bridge.ts';
import { POLKADEX_EXPLORER_URL, type AssetConfig, type PolkadexNetworkConfig } from './networks.ts';

/** PDEX is its own bridge contract. USDT may sit behind a gateway, but is never PDEX or the host. */
function walletTokensValid(b: Readonly<BridgeConfig>): boolean {
  try {
    const pdex = walletToken(b, 'PDEX')!, usdt = walletToken(b, 'USDT')!;
    const address = usdt.address.toLowerCase();
    return pdex.address.toLowerCase() === b.tokens.PDEX.toLowerCase() && address !== b.tokens.PDEX.toLowerCase() && address !== b.host.toLowerCase()
      && [pdex, usdt].every((t) => /^0x[0-9a-fA-F]{40}$/.test(t.address) && !/^0x0+$/.test(t.address) && !!t.symbol.trim() && t.symbol.length <= 11
        && Number.isInteger(t.decimals) && t.decimals >= 0 && t.decimals <= 30);
  } catch { return false; } // A missing token or field.
}

const GENESIS_RE = /^0x[0-9a-f]{64}$/;
/** Prefix 88 addresses start with es and have 49 characters. */
const POLKADEX_ADDRESS_RE = /^es[1-9A-HJ-NP-Za-km-z]{47}$/;

/**
 * Patterns that mean an API key or account token sits in a URL. Mirrors
 * scripts/guards/keyed-url.sh so the same rule holds at run time.
 */
export const KEYED_URL_PATTERNS: readonly RegExp[] = Object.freeze([
  /\/v[0-9]+\/[A-Za-z0-9_-]{16,}/,
  /[?&](api[-_]?key|apikey|key|token|access[-_]?token)=/i,
  /lb\.drpc\.(live|org)\//i,
  /\/[A-Za-z0-9_-]{32,}([/?#]|$)/,
]);

export const DEAD_VENDORS: readonly RegExp[] = Object.freeze([/onfinality/i, /radiumblock/i]);

export function isKeyedUrl(url: string): boolean {
  return KEYED_URL_PATTERNS.some((r) => r.test(url));
}

function checkEndpoint(where: string, url: string, out: string[]): void {
  let u: URL;
  try { u = new URL(url); } catch { out.push(`${where}: not a URL: ${url}`); return; }
  if (u.protocol !== 'wss:') out.push(`${where}: must be wss:// (got ${u.protocol})`);
  if (u.username || u.password) out.push(`${where}: credentials in URL`);
  if (isKeyedUrl(url)) out.push(`${where}: looks like a keyed URL; keyed URLs never go in the bundle`);
  if (DEAD_VENDORS.some((r) => r.test(url))) out.push(`${where}: dead vendor endpoint`);
}

function checkAsset(where: string, a: AssetConfig, out: string[]): void {
  if (!Number.isInteger(a.decimals) || a.decimals < 0 || a.decimals > 30) out.push(`${where}.decimals out of range`);
  if (a.minBalance <= 0n) out.push(`${where}.minBalance must be positive`);
  if (a.kind === 'Native') {
    if (a.assetsPalletId !== null) out.push(`${where}: Native asset must not have an Assets pallet id`);
  } else {
    if (!isValidAssetId(a.kind.WithId)) out.push(`${where}.kind.WithId is not a u128 decimal string`);
    if (a.assetsPalletId !== a.kind.WithId) out.push(`${where}.assetsPalletId must equal kind.WithId`);
  }
}

// The faucet base is called from the browser (DECISIONS 278): a plain https
// base, so nothing but the path can vary, and a testnet only.
function checkFaucet(url: string, isTestnet: boolean, out: string[]): void {
  let u: URL;
  try { u = new URL(url); } catch { out.push('faucetUrl is not a URL'); return; }
  if (u.protocol !== 'https:' || u.port !== '' || url !== u.origin + u.pathname || url.endsWith('/') || isKeyedUrl(url)) {
    out.push('faucetUrl must be an https base with no credentials, port, query, fragment, trailing slash or key');
  }
  if (!isTestnet) out.push('faucetUrl is set on a network that is not a testnet; only a testnet has a faucet');
}

/** Shape checks that hold for every network, nulls allowed. */
export function validateConfig(c: PolkadexNetworkConfig): string[] {
  const out: string[] = [];
  if (c.ss58Prefix !== 88) out.push('ss58Prefix must be 88');
  if (c.genesisHash !== null && !GENESIS_RE.test(c.genesisHash)) out.push('genesisHash must be 0x + 64 lowercase hex');
  if (c.rpc.endpoints.length === 0) out.push('rpc.endpoints is empty');
  c.rpc.endpoints.forEach((u, i) => checkEndpoint(`rpc.endpoints[${i}]`, u, out));
  c.rpc.crossCheck.forEach((u, i) => checkEndpoint(`rpc.crossCheck[${i}]`, u, out));
  c.rpc.userSelectable.forEach((u, i) => {
    checkEndpoint(`rpc.userSelectable[${i}]`, u, out);
    if (!c.rpc.endpoints.includes(u) && !c.rpc.crossCheck.includes(u)) out.push(`rpc.userSelectable[${i}] is not in endpoints or crossCheck`);
  });
  const seen = new Set<string>();
  for (const u of c.rpc.endpoints) { if (seen.has(u)) out.push(`rpc.endpoints has a duplicate: ${u}`); seen.add(u); }
  let statusUrl: URL | null = null;
  try { statusUrl = new URL(c.status.url); } catch { out.push('status.url is not a URL'); }
  if (statusUrl && statusUrl.protocol !== 'https:') out.push('status.url must be https://');
  if (c.status.threshold !== 2) out.push('status.threshold must be 2');
  if (!Number.isSafeInteger(c.status.minSeq) || c.status.minSeq < 0) out.push('status.minSeq must be a whole number, 0 or more');
  if (c.status.publicKeys !== null) {
    const ks = c.status.publicKeys;
    if (ks.length !== 3 || new Set(ks.map((k) => k.toLowerCase())).size !== 3) out.push('status.publicKeys must be 3 distinct keys');
    ks.forEach((k, i) => { if (!/^0x[0-9a-fA-F]{64}$/.test(k)) out.push(`status.publicKeys[${i}] is not a 32-byte hex key`); });
  }
  if (c.minSpecVersion !== null && (!Number.isInteger(c.minSpecVersion) || c.minSpecVersion <= 0)) out.push('minSpecVersion must be a positive integer');
  checkAsset('assets.PDEX', c.assets.PDEX, out);
  if (c.assets.PDEX.kind !== 'Native') out.push('assets.PDEX must be Native');
  if (c.assets.USDT) {
    checkAsset('assets.USDT', c.assets.USDT, out);
    if (c.assets.USDT.kind === 'Native') out.push('assets.USDT must not be Native');
  }
  if (c.pool.lpTokenId !== null && !isValidAssetId(c.pool.lpTokenId)) out.push('pool.lpTokenId is not a u128 decimal string');
  for (const [key, part] of [['extrinsicUrl', '{hash}'], ['accountUrl', '{address}']] as const) {
    const url = c.explorer[key];
    if (url === null) continue;
    try {
      const u = new URL(url), isPublic = u.host === new URL(POLKADEX_EXPLORER_URL).host;
      if (u.protocol !== 'https:') out.push(`explorer.${key} must be https://`);
      if (c.isTestnet && isPublic) out.push(`explorer.${key} points a testnet at the mainnet explorer`);
      if (isPublic && key === 'extrinsicUrl' && !url.includes('{block}')) out.push('explorer.extrinsicUrl must contain {block} for the public explorer');
    } catch { out.push(`explorer.${key} is not a URL`); }
    if (!url.includes(part)) out.push(`explorer.${key} must contain ${part}`);
  }
  if (c.bridge) {
    const b = c.bridge;
    try {
      const u = new URL(b.rpcUrl);
      if (u.protocol !== 'https:' || u.username || u.password || isKeyedUrl(b.rpcUrl) || DEAD_VENDORS.some((r) => r.test(b.rpcUrl))) out.push('bridge.rpcUrl must be a public HTTPS endpoint');
    } catch { out.push('bridge.rpcUrl is not a URL'); }
    if (!Number.isSafeInteger(b.chainId) || b.chainId <= 0 || b.chainId > 0xffffffff) out.push('bridge.chainId out of range');
    if (!/^0x[0-9a-fA-F]{40}$/.test(b.host) || /^0x0+$/.test(b.host)) out.push('bridge.host invalid');
    const tokens = [b.tokens.PDEX, b.tokens.USDT];
    if (tokens.some((t) => !/^0x[0-9a-fA-F]{40}$/.test(t) || /^0x0+$/.test(t)) || tokens[0]!.toLowerCase() === tokens[1]!.toLowerCase()) out.push('bridge.tokens invalid');
    if (!walletTokensValid(b)) out.push('bridge.walletTokens invalid');
    if (!isValidAssetId(b.nativeAssetId)) out.push('bridge.nativeAssetId is not a u128 decimal string');
    if (!b.nativeCurrency.symbol.trim() || !b.nativeCurrency.name.trim() || !Number.isInteger(b.nativeCurrency.decimals) || b.nativeCurrency.decimals < 0 || b.nativeCurrency.decimals > 30) out.push('bridge.nativeCurrency invalid');
    if (!/^SUBSTRATE-[A-Z0-9]{4}$/.test(b.stateMachine) || !/^0x[0-9a-fA-F]{16}$/.test(b.palletId)) out.push('bridge peer invalid');
    // The launch policy is independent of the route gate below. Keep the
    // historical testnet window range for fixture and rehearsal networks.
    if (!c.isTestnet && b.timeoutSeconds !== 0) out.push('bridge.timeoutSeconds must be 0 for mainnet token transfers');
    else if (b.timeoutSeconds !== 0 && (!Number.isSafeInteger(b.timeoutSeconds) || b.timeoutSeconds < 3600 || b.timeoutSeconds > 86400)) out.push('bridge.timeoutSeconds out of range');
    if (b.relayerFee < 0n || b.relayerFee >= 1n << 128n) out.push('bridge.relayerFee out of range');
    for (const p of capProblems(b.advisoryCaps)) out.push(`bridge.${p} must be null or a positive amount`);
    if (!c.isTestnet || b.chainId !== 11155111) out.push('only Sepolia testnet routes are configured');
    if (!b.chainName.trim() || b.chainName.length > 40) out.push('bridge.chainName invalid');
    if (!b.explorerName.trim() || b.explorerName.length > 40) out.push('bridge.explorerName invalid');
    try { if (new URL(b.explorerUrl).protocol !== 'https:') out.push('bridge.explorerUrl must be https://'); } catch { out.push('bridge.explorerUrl is not a URL'); }
  } else if (c.features.moveIn || c.features.moveOut) out.push('bridge configuration missing');
  // Spike S7 has not passed (src/wallets/walletconnect.ts): no build may turn WalletConnect on.
  if (c.features.walletConnect) out.push('features.walletConnect is not available in this build (spike S7)');
  if (c.limits.protectionMaxBps > 500) out.push('limits.protectionMaxBps above the 5% cap (PRD FR-S2)');
  if (!c.limits.protectionPresetsBps.includes(c.limits.protectionDefaultBps)) out.push('limits.protectionDefaultBps is not a preset');
  if (c.limits.protectionPresetsBps.some((p) => p > c.limits.protectionMaxBps)) out.push('a protection preset exceeds the cap');
  const cap = c.limits.singleSourceSwapCapUsdt;
  if (cap !== null && (typeof cap !== 'bigint' || cap <= 0n || cap > U128_MAX)) {
    out.push('limits.singleSourceSwapCapUsdt must be null or a positive u128');
  }
  if (c.trial !== null) {
    const { wallets, maxSwapUsdt } = c.trial;
    // The shape only: a mistyped address matches no wallet, and a unit test checks the checksums of the shipped list.
    wallets.forEach((w, i) => { if (!POLKADEX_ADDRESS_RE.test(w)) out.push(`trial.wallets[${i}] is not a Polkadex address`); });
    if (new Set(wallets).size !== wallets.length) out.push('trial.wallets has a duplicate');
    if (typeof maxSwapUsdt !== 'bigint' || maxSwapUsdt <= 0n || maxSwapUsdt > U128_MAX) out.push('trial.maxSwapUsdt must be a positive u128');
    if (c.bridge !== null) out.push('trial is on with a bridge; transfers do not check the wallet list');
  }
  if (c.faucetUrl !== null) checkFaucet(c.faucetUrl, c.isTestnet, out);
  try { new URL(c.siteUrl); } catch { out.push('siteUrl is not a URL'); }
  for (const key of ['notesUrl', 'publishUrl'] as const) {
    const v = c.release[key];
    if (v === null) continue;
    try { if (new URL(v).protocol !== 'https:') out.push(`release.${key} must be https://`); } catch { out.push(`release.${key} is not a URL`); }
  }
  return out;
}

/** Values that must not be null before this network can run swaps (P1 list, LLD 3.2). */
export function requiredNulls(c: PolkadexNetworkConfig): string[] {
  const nulls: string[] = [];
  if (c.genesisHash === null) nulls.push('genesisHash');
  if (c.minSpecVersion === null) nulls.push('minSpecVersion');
  if (c.assets.USDT === null) nulls.push('assets.USDT');
  if (c.pool.lpTokenId === null) nulls.push('pool.lpTokenId');
  if (c.status.publicKeys === null) nulls.push('status.publicKeys');
  if (!c.isTestnet) {
    if (c.rpc.crossCheck.length === 0 && c.limits.singleSourceSwapCapUsdt === null) nulls.push('rpc.crossCheck or limits.singleSourceSwapCapUsdt');
  }
  return nulls;
}

/**
 * Startup gate: may the app run new operations on this network at all?
 * Mainnet fails closed while any required value is null. Testnet tolerates
 * the status keys being null (the status gate then keeps new operations off
 * until M7 issues testnet keys), but nothing else.
 */
export function validateNetwork(c: PolkadexNetworkConfig): { ok: boolean; problems: string[] } {
  const problems = validateConfig(c);
  const nulls = requiredNulls(c).filter((n) => !(c.isTestnet && n === 'status.publicKeys'));
  for (const n of nulls) problems.push(`required value is null: ${n}`);
  return { ok: problems.length === 0, problems };
}

/**
 * Why this config may not be shown as the look-only mainnet preview (docs/RELEASE.md section 11a). The preview opens
 * while mainnet values are still null, so it is refused as soon as the config could start any operation: it can never
 * stand in for the launch, which validateNetwork alone decides.
 */
export function previewProblems(c: PolkadexNetworkConfig): string[] {
  const problems = validateConfig(c);
  if (c.isTestnet) problems.push('the look-only preview is for mainnet');
  const f = c.features;
  // Every flag that can lead to an approval. A new flag fails the type check until it is listed here or named as harmless.
  type Harmless = 'metadataHashWallets' | 'walletConnect' | 'historyIndexer' | 'testnetBanner' | 'hbSdkWorker' | 'lightClientOption';
  const on: Record<Exclude<keyof FeatureFlags, Harmless>, boolean> = { swap: f.swap, pool: f.pool, moveIn: f.moveIn, moveOut: f.moveOut, routeBuy: f.routeBuy, routeSell: f.routeSell,
    sellAsOneApproval: f.sellAsOneApproval, selfDeliver: f.selfDeliver, feeInUsdt: f.feeInUsdt.enabled };
  for (const [name, enabled] of Object.entries(on)) if (enabled) problems.push(`features.${name} is on; the look-only preview needs it off`);
  if (c.bridge !== null) problems.push('a bridge is configured; the look-only preview needs none');
  return problems;
}
