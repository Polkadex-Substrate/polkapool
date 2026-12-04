// Everything the app needs from the browser and the network, as one object
// of factories (plain .ts so the copy guard's JSX text check does not read
// TypeScript generics as text). Tests pass fakes; the browser gets these.

import type { PolkadexNetworkConfig } from '../config/networks.ts';
import type { Blake2b512 } from '../core/encoding/ss58.ts';
import type { ChainSession } from '../chain/swapSession.ts';
import { SessionLoadError } from '../chain/sessionLoadError.ts';
import { browserStorage } from '../features/activity/store.ts';
import { migrateLegacyKeys } from '../core/storage/migrateKeys.ts';
import type { InjectedWindowLike } from '../wallets/injected.ts';
import type { StorageLike as ActivityStorage } from '../core/activity/activity.ts';
import type { StorageLike as WalletStorage } from '../wallets/session.ts';
import type { StatusClientDeps } from '../chain/statusClient.ts';
import { fetchReleaseInfo } from '../chain/releaseInfo.ts';
import type { ReleaseLoader } from '../core/release/manifest.ts';
import type { WalletEventTarget } from '../wallets/walletController.ts';

export interface AppServiceFactories {
  loadStatus?: StatusClientDeps['load'];
  statusVerifier?: StatusClientDeps['verifier'];
  /** The status floor store. Absent, the app opens the browser's IndexedDB (DECISIONS 266). */
  statusFloor?: StatusClientDeps['floorStore'];
  /** Reads ./release-manifest.json for the Status page; absent in tests means "not available". */
  loadRelease?: ReleaseLoader;
  connect(net: Readonly<PolkadexNetworkConfig>): Promise<ChainSession>;
  loadHash(): Promise<Blake2b512>;
  win: InjectedWindowLike | null;
  /** Cross-tab wallet changes arrive here as storage events (window); absent in tests that do not need it. */
  events?: WalletEventTarget | null;
  /** Builds the EIP-6963 request event; tests without DOM events pass their own. */
  makeEvent?(type: string): unknown;
  storage: (ActivityStorage & WalletStorage) | null;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(h: unknown): void;
  now(): number;
  /** Monotonic clock for durations: unaffected by wall-clock jumps. */
  mono?(): number;
  random(): number;
  randomId(): string;
}

/** Browser factories: the real chain, the injected wallets, localStorage, crypto randomness. */
export function browserFactories(): AppServiceFactories {
  const storage = browserStorage();
  migrateLegacyKeys(storage as (ActivityStorage & WalletStorage) | null); // pre-rename keys (2026-10-29), once per load, before anything reads
  return {
    async connect(net) {
      // The session (reads, quotes, the submit path, the bridge chain) is only
      // useful with a client, so it loads beside it, not in the first load
      // (DECISIONS 137). Started together; one destructured import() each.
      const sessionModule = import('../chain/swapSession.ts');
      sessionModule.catch(() => {}); // judged below, once the client is up; never an unhandled rejection
      const { connectPolkadex, browserDeps } = await import('../chain/client.ts');
      const client = await connectPolkadex(net as PolkadexNetworkConfig, browserDeps((l) => console.log(l)))
        .catch((error: unknown) => { console.error('[polkapool] connection startup failed', error); throw error; });
      let loaded: Awaited<typeof sessionModule>;
      try { loaded = await sessionModule; } catch (error) {
        console.error('[polkapool] session chunk failed to load', error);
        await client.close().catch(() => {}); // no socket left open behind a failed load
        throw new SessionLoadError(error);
      }
      const { createChainSession, browserSessionDeps } = loaded;
      return createChainSession(client, browserSessionDeps());
    },
    async loadHash() {
      const m = await import('@polkadot/util-crypto');
      await m.cryptoWaitReady();
      return (d: Uint8Array) => m.blake2AsU8a(d, 512);
    },
    loadRelease: (signal) => fetchReleaseInfo(signal),
    win: typeof window === 'undefined' ? null : (window as unknown as InjectedWindowLike),
    events: typeof window === 'undefined' ? null : (window as unknown as WalletEventTarget),
    storage: storage as (ActivityStorage & WalletStorage) | null,
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof globalThis.setTimeout>),
    now: () => Date.now(),
    mono: () => performance.now(),
    random: () => Math.random(),
    randomId: () => {
      const b = new Uint8Array(16);
      globalThis.crypto.getRandomValues(b);
      return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    },
  };
}
