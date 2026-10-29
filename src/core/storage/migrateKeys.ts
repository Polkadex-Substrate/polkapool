// One-time move of this browser's saved data from the keys used before the
// 2026-10-29 rename (prefix "pdex-swap") to the Polkapool keys (prefix
// "polkapool"), so a tester's Activity history and wallet choice survive.
// Import-free: storage is passed in, every call is wrapped (Safari private
// mode and a full quota throw), and a failure leaves the old key untouched.
//
// Per key: nothing under the old name -> nothing to do. New name already
// holds a value -> the new value wins and the old key is deleted. Otherwise
// the value is copied, read back, and only then is the old key deleted.
//
// This is the only place the old prefix may still be written; the rename
// guard test allows it here and nowhere else.

export interface MigratableStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const OLD = 'pdex-swap';
const NEW = 'polkapool';
const NETWORKS = ['polkadex', 'polkadex-testnet'] as const;
const PER_NETWORK = ['activity', 'reference'] as const;
const WALLET = ['address', 'lastUsed', 'source', 'disconnected'] as const;

/** Every [old, new] key pair this app ever wrote. */
export function legacyKeyPairs(): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const net of NETWORKS) for (const kind of PER_NETWORK) out.push([`${OLD}:v1:${net}:${kind}`, `${NEW}:v1:${net}:${kind}`]);
  for (const k of WALLET) out.push([`${OLD}:wallet:${k}`, `${NEW}:wallet:${k}`]);
  return out;
}

/** Returns how many keys were moved. Never throws. */
export function migrateLegacyKeys(storage: MigratableStorage | null): number {
  if (!storage) return 0;
  let moved = 0;
  for (const [oldKey, newKey] of legacyKeyPairs()) {
    try {
      const v = storage.getItem(oldKey);
      if (v === null) continue;
      if (storage.getItem(newKey) === null) {
        storage.setItem(newKey, v);
        if (storage.getItem(newKey) !== v) continue;
        moved++;
      }
      storage.removeItem(oldKey);
    } catch {
      /* leave the old key; the next visit tries again */
    }
  }
  return moved;
}
