// Status file public keys (LLD 3.14, PRD FR-K3): three per network, held by
// three different people, at least two must sign. Only PUBLIC keys live here.
// The secret halves are made on each holder's own machine by
// scripts/release/status-keygen.mjs and never enter this repo.
//
// FILL AFTER CEREMONY: each holder runs the keygen script and reads out the
// one line it prints (0x + 64 hex). Paste the three lines below, in any order,
// and commit (docs/RELEASE.md, "Key ceremony"). While a network's slots are
// empty its publicKeys stay null: production builds keep new operations off
// (fail closed), and the status scripts refuse to sign or combine for it.
// A half-filled set is a config error, never a silent 1-of-1.

import type { NetworkId } from '../core/status/statusFile.ts';

export type StatusKeySlots = readonly [string, string, string];
export type StatusKeys = readonly [`0x${string}`, `0x${string}`, `0x${string}`];

export const STATUS_KEY_SLOTS: Readonly<Record<NetworkId, StatusKeySlots>> = Object.freeze({
  'polkadex-testnet': Object.freeze(['0xa35a43fdd07c7eff908f3f8d87270f7f6f9a063c543195021b685cad099fe6fd', '0x8df6ae5e591d002f7452949de763c2f401d5bb9c1b84b12ede5d337925ffd726', '0xd478946aeee17159849ce05ed7bb1821a943765a290ba492fc3ee10e01e25e55'] as const),
  polkadex: Object.freeze(['', '', ''] as const),
});

export const FILL_AFTER_CEREMONY = 'fill after ceremony: paste the three public keys printed by scripts/release/status-keygen.mjs into src/config/statusKeys.ts (docs/RELEASE.md, Key ceremony)';

/**
 * null while every slot is empty (keys not issued yet). Otherwise the slots
 * as given; validateConfig rejects anything that is not three distinct
 * 32-byte hex keys, so a half-filled set fails loudly.
 */
export function statusKeysFrom(slots: StatusKeySlots): StatusKeys | null {
  if (slots.every((s) => s.trim() === '')) return null;
  return slots.map((s) => s.trim()) as unknown as StatusKeys;
}

/** The problem with a network's slots, in words, or null when they are usable. */
export function statusKeysProblem(network: NetworkId, slots: StatusKeySlots = STATUS_KEY_SLOTS[network]): string | null {
  const keys = statusKeysFrom(slots);
  if (keys === null) return `status public keys for ${network} are empty; ${FILL_AFTER_CEREMONY}`;
  const bad = keys.findIndex((k) => !/^0x[0-9a-fA-F]{64}$/.test(k));
  if (bad >= 0) return `status public key ${bad + 1} for ${network} is not 0x followed by 64 hex characters; ${FILL_AFTER_CEREMONY}`;
  if (new Set(keys.map((k) => k.toLowerCase())).size !== 3) return `status public keys for ${network} must be three different keys`;
  return null;
}
