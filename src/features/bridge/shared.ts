// What the first-load code needs to know about Move data without loading the
// Move controller (and with it the Ethereum code, FR-W2). Import-free of
// anything Ethereum: the storage keys, the "is there anything to recover"
// question, the saved records themselves (so Activity can export them before
// the controller arrives) and the delivery-window test.
import type { PolkadexNetworkConfig } from '../../config/networks.ts';
import type { MoveRecord } from './controller.ts';
import type { Blake2b512 } from '../../core/encoding/ss58.ts';
import { reasonOf, type NewUnreadableRow } from '../../core/storage/unreadable.ts';
import { parseMovesKeeping, validMoveWindow } from './history.ts';
import { JOURNEY_MAX, readJourney } from './journey.ts';

export const movesKey = (netId: string): string => `polkapool:v2:${netId}:moves`;
export const legacyMovesKey = (netId: string): string => `polkapool:v1:${netId}:move`;
export const journeyKey = (netId: string): string => `polkapool:v1:${netId}:journey`;

/**
 * True when this browser holds a saved move, an older move record or a saved
 * swap-then-move journey for the network. The app then loads the Move
 * controller at start, so a transfer in flight is still tracked after a reload
 * even if the person never opens the Move screen. A storage that cannot be
 * read says false: the controller meets the same error when it is loaded.
 */
export function hasStoredMoves(storage: { getItem(key: string): string | null } | null, netId: string): boolean {
  if (!storage) return false;
  try {
    return [movesKey(netId), legacyMovesKey(netId), journeyKey(netId)].some((k) => !!storage.getItem(k));
  } catch {
    return false;
  }
}

/**
 * The saved moves exactly as the Move controller reads them when it starts:
 * the current key, else the older single-record key, through the same parser.
 * The Activity page exports these while the controller chunk is still loading
 * or failed to load (review H1), so a backup never silently leaves moves out.
 * `unreadable` holds each refused row exactly as stored, with its key, for the
 * caller to set aside before anything writes the store (review N1 fix check).
 * Throws when the storage cannot be read; the caller decides what to say.
 */
export function readStoredMoves(storage: { getItem(key: string): string | null } | null, net: Readonly<PolkadexNetworkConfig>): { records: MoveRecord[]; rejected: number; unreadable: NewUnreadableRow[] } {
  const current = storage?.getItem(movesKey(net.id));
  const key = current != null ? movesKey(net.id) : legacyMovesKey(net.id);
  const raw = current ?? storage?.getItem(key);
  if (!raw) return { records: [], rejected: 0, unreadable: [] };
  const p = parseMovesKeeping(raw, net, true);
  return { records: p.records, rejected: p.rejected, unreadable: p.unreadable.map((u) => ({ key, ...u })) };
}

/** The saved swap-then-move journey as a row to set aside when this build cannot read it; null when there is none or it reads. */
export function unreadableJourney(storage: { getItem(key: string): string | null } | null, net: Readonly<PolkadexNetworkConfig>, hash: Blake2b512): NewUnreadableRow | null {
  const key = journeyKey(net.id), raw = storage?.getItem(key);
  if (!raw || readJourney(raw, net, hash)) return null;
  return { key, raw, reason: reasonOf(raw, net.genesisHash, JOURNEY_MAX) };
}

/**
 * Guidance from the saved duration and device clock only, never proof of expiry or a refund.
 * A saved window of 0 is no timeout (Hyperbridge, runtime 394 testnet): such a transfer never expires.
 */
export const deliveryWindowElapsed = (r: MoveRecord, now: number): boolean => r.state === 'delivery' && validMoveWindow(r.timeoutSeconds)
  && r.timeoutSeconds > 0 && Number.isSafeInteger(now) && now - r.created >= r.timeoutSeconds * 1000;
