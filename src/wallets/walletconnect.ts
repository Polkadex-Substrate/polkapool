// WalletConnect for phone Ethereum wallets (PRD FR-W3, J7 Buy on a phone),
// behind the walletConnect flag, default off.
//
// Spike S7 decision (docs/DECISIONS.md, M4 section): not shipped in this
// build. The constraints are no hosted modal, no third-party scripts, images
// or wallet lists, and the relay as the only extra connect-src origin. The
// official provider package could not be checked against them here: it is a
// large new dependency tree (the dependency policy needs every version pinned
// and a reviewed diff of the installed tree), and recent versions of its core
// also contact a verification service and an events endpoint besides the
// relay, which would widen connect-src. Proving it needs a real project id,
// the published domain on that project's allowlist and a phone wallet, none of
// which exist offline. So the interface is fixed here, the flag is refused by
// config validation, and J7 uses its fallback (the split path in Help) until
// S7 passes on the real origin.

import type { Eip1193 } from '../bridge/evm.ts';

/** What the Move screen needs from a phone-wallet connection, whatever implements it. */
export interface PhoneWalletConnector {
  /** Starts pairing; resolves with the pairing link the own deep-link buttons open. */
  pair(): Promise<{ uri: string }>;
  /** Resolves once the phone wallet approved, with a provider for the reviewed calls. */
  approved(): Promise<Eip1193>;
  /** Ends the session on both sides. */
  disconnect(): Promise<void>;
}

export type WalletConnectAvailability =
  | { available: true; load(): Promise<PhoneWalletConnector> }
  | { available: false; reason: 'flagOff' | 'notInThisBuild' };

/** Whether this build can offer WalletConnect. In this build the answer is always no. */
export function walletConnectAvailability(flagOn: boolean): WalletConnectAvailability {
  return flagOn ? { available: false, reason: 'notInThisBuild' } : { available: false, reason: 'flagOff' };
}
