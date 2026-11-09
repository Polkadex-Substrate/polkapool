// Which features this runtime supports (PRD FR-G3, LLD 3.3). Recomputed on
// every runtime change. Pure: takes plain sets, so tests need no chain.

import type { PolkadexNetworkConfig } from '../config/networks.ts';

export type Cap = { ok: true } | { ok: false; reason: string };
export type AssetFeeStatus = 'ok' | 'absent' | 'mismatch' | 'underivable' | 'error';

export interface Capabilities {
  specVersion: number;
  /** Whether this app can encode approvals for the current runtime. Reads stay available. */
  signing: Cap;
  swap: Cap;
  pool: Cap;
  hftSend: Cap;
  batchAll: Cap;
  assetFeeExtension: AssetFeeStatus;
}

export interface RuntimeSurface {
  specVersion: number;
  txSections: ReadonlySet<string>; // camelCase pallet names with calls (api.tx)
  querySections: ReadonlySet<string>; // camelCase pallet names with storage (api.query)
  runtimeApis: ReadonlySet<string>; // camelCase runtime API names (api.call)
}

const OK: Cap = { ok: true };
const no = (reason: string): Cap => ({ ok: false, reason });

export function computeCapabilities(s: RuntimeSurface, net: PolkadexNetworkConfig, assetFee: AssetFeeStatus, unsupported: readonly string[] = []): Capabilities {
  const tooOld = net.minSpecVersion !== null && s.specVersion < net.minSpecVersion;
  const swapMissing = !s.txSections.has('assetConversion') || !s.runtimeApis.has('assetConversionApi') || !s.querySections.has('assets');
  const swap: Cap = net.minSpecVersion === null ? no('cap.notConfigured')
    : tooOld ? no('cap.runtimeTooOld')
      : swapMissing ? no('cap.swapMissing')
        : net.assets.USDT === null ? no('cap.notConfigured') : OK;
  const pool: Cap = !swap.ok ? swap : !s.querySections.has('poolAssets') ? no('cap.poolMissing') : OK;
  const hftSend: Cap = s.txSections.has('hyperFungibleToken') && s.querySections.has('ismp') ? OK : no('cap.moveMissing');
  const batchAll: Cap = s.txSections.has('utility') ? OK : no('cap.batchMissing');
  return { specVersion: s.specVersion, signing: unsupported.length ? no('runtime.approvalsUnavailable') : OK, swap, pool, hftSend, batchAll, assetFeeExtension: assetFee };
}

/** Reads the surface off a polkadot.js ApiPromise (duck-typed). */
export function surfaceOf(api: {
  runtimeVersion: { specVersion: { toString(): string } };
  tx: object; query: object; call: object;
}): RuntimeSurface {
  return {
    specVersion: Number(api.runtimeVersion.specVersion.toString()),
    txSections: new Set(Object.keys(api.tx)),
    querySections: new Set(Object.keys(api.query)),
    runtimeApis: new Set(Object.keys(api.call)),
  };
}
