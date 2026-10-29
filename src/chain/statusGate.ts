// The one place that decides "may a new operation start" for the app. It
// wraps the pure rule in core/status (fail closed unless a verified,
// unexpired status says yes) and adds ONE development-only exception, so the
// app can be exercised on a testnet before the status keys exist (M7).
//
// The exception exists only when ALL of these hold:
//   - this is a development build (import.meta.env.DEV; `vite build` sets it
//     to false, so the whole branch below is removed from production output);
//   - the network is the testnet;
//   - the status could not be verified because no keys are configured
//     ('noKeys'). A bad signature, expiry, rollback, an unreachable file or a
//     verified halt never bypass.
// scripts/guards/no-dev-bypass.sh proves the marker string below is absent
// from a production build, and that this module is in the build.

import type { PolkadexNetworkConfig } from '../config/networks.ts';
import { mayStart, type Feature, type StatusState } from '../core/status/statusFile.ts';

/** Present in a build only while the bypass code is compiled in. */
export const DEV_BYPASS_MARKER = 'POLKADEX_SWAP_DEV_STATUS_BYPASS';

/** Present in every build that contains this gate (lets the guard prove it looked). */
export const STATUS_GATE_ID = 'status-gate-v1';

/** The pure condition for the exception, without the build-mode check. */
export function devBypassAllowed(net: Pick<PolkadexNetworkConfig, 'isTestnet'>, st: StatusState): boolean {
  return net.isTestnet && st.kind === 'unverified' && st.reason === 'noKeys';
}

let warned = false;

export function statusGate(
  op: Feature, st: StatusState, nowS: number, net: Pick<PolkadexNetworkConfig, 'isTestnet'>,
): boolean {
  if (mayStart(op, st, nowS)) return true;
  if (import.meta.env.DEV && devBypassAllowed(net, st)) {
    if (!warned) {
      warned = true;
      console.warn(`${DEV_BYPASS_MARKER}: development build on testnet, status check bypassed (no status keys yet)`);
    }
    return true;
  }
  return false;
}

/**
 * The status the app holds right now. M7 fetches, verifies and caches the
 * signed file; until the keys exist it is unverified, so the gate fails
 * closed (with the development-only exception above).
 */
export function currentStatusState(net: Pick<PolkadexNetworkConfig, 'status'>): StatusState {
  return { kind: 'unverified', reason: net.status.publicKeys === null ? 'noKeys' : 'notYetRead' };
}
