// What the first-load code needs to know about Move data without loading the
// Move controller (and with it the Ethereum code, FR-W2). Import-free of
// anything Ethereum: the storage keys, the "is there anything to recover"
// question, and the delivery-window test.
import type { MoveRecord } from './controller.ts';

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

export const moveExpired = (r: MoveRecord, now: number, timeoutSeconds: number): boolean => r.state === 'delivery' && now - r.created > timeoutSeconds * 1000;
