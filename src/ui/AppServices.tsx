// App-wide services: the chain session (with retry until the first
// connection), the wallet controller, the Activity store and the status gate.
// Everything that touches the network or the browser comes in through
// `AppServiceFactories`, so tests mount the real screens with fakes.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { PolkadexNetworkConfig } from '../config/networks.ts';
import type { Blake2b512 } from '../core/encoding/ss58.ts';
import type { Capabilities } from '../chain/capabilities.ts';
import type { ConnState } from '../chain/client.ts';
import type { ChainSession } from '../chain/swapSession.ts';
import { SessionLoadError } from '../chain/sessionLoadError.ts';
import { StatusClient, fetchStatusFile } from '../chain/statusClient.ts';
import { indexedDbFloor } from '../chain/statusFloor.ts';
import { backoffMs } from '../chain/failover.ts';
import { ActivityStore } from '../features/activity/store.ts';
import { WalletController } from '../wallets/walletController.ts';
import { SwapController } from '../features/swap/controller.ts';
import { PoolController } from '../features/pool/controller.ts';
import type { StorageLike as ActivityStorage } from '../core/activity/activity.ts';
import type { StorageLike as WalletStorage } from '../wallets/session.ts';
import type { AppServiceFactories } from './factories.ts';
import { t } from '../copy/en.ts';
import type { MoveController } from '../features/bridge/controller.ts';
import { loaders, type MoveModules } from '../features/bridge/loaders.ts';
import { hasStoredMoves } from '../features/bridge/shared.ts';
import { connectionErrorView, type ConnectionErrorView } from '../core/status/connectionError.ts';
import { countryStop } from '../core/status/statusFile.ts';

export type { AppServiceFactories };


export interface AppServicesValue {
  net: Readonly<PolkadexNetworkConfig>;
  configOk: boolean;
  /** False on a shared path gateway (T16): the app shows prices but opens no wallet. */
  approvalsAllowed: boolean;
  appCommit: string;
  conn: ConnState;
  capabilities: Capabilities | null;
  /** The last failed connection: plain copy key plus the technical detail. */
  connectionError: ConnectionErrorView | null;
  session: ChainSession | null;
  /** The chain session chunk could not be fetched; `retryConnection()` tries again, and Reload page fetches the current chunk names. */
  sessionLoadFailed: boolean;
  /** Dial again now (after `sessionLoadFailed`). */
  retryConnection(): void;
  /** The wallet-crypto chunk could not be fetched: no wallet, swap, pool or move controller can exist. `retryHash()` tries again. */
  hashLoadFailed: boolean;
  retryHash(): void;
  hash: Blake2b512 | null;
  wallet: WalletController | null;
  /** One swap controller per connection, kept across page changes so a swap in flight stays on screen. */
  swap: SwapController | null;
  /** One pool controller per connection, kept across page changes like the swap's. */
  pool: PoolController | null;
  /**
   * The Move controller; null until its chunk is loaded (FR-W2: no Ethereum
   * code on the Swap screen). It loads at start when this browser holds a saved
   * move or journey, and when the Move screen or the Activity page asks.
   */
  move: MoveController | null;
  /** Ask for the Move controller to be loaded; safe to call again, and again after `moveLoadFailed`. */
  loadMove(): void;
  /** The Move controller's chunk could not be fetched; `loadMove()` tries again. */
  moveLoadFailed: boolean;
  /** The Move switches (flags, status file, path gateway), readable without the controller. */
  moveGate: { allows(direction: 'in' | 'out'): boolean; allowsRoute(direction: 'in' | 'out'): boolean };
  status?: StatusClient;
  activity: ActivityStore;
  factories: AppServiceFactories;
  statusAllows(): boolean;
}

const Ctx = createContext<AppServicesValue | null>(null);

export function useAppServices(): AppServicesValue | null {
  return useContext(Ctx);
}

/** Memory storage for when the browser gives none (the app still works; nothing is kept). */
function memoryStorage(): ActivityStorage & WalletStorage {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: (k) => { m.delete(k); } };
}

export function AppServicesProvider(props: {
  net: Readonly<PolkadexNetworkConfig>; configOk: boolean; lookOnly?: boolean; approvalsAllowed: boolean; appCommit: string; factories: AppServiceFactories; children: ReactNode;
}) {
  const { net, configOk, lookOnly = false, approvalsAllowed, appCommit, factories } = props;
  const activity = useMemo(() => new ActivityStore(factories.storage, net.id, factories.now), [factories, net.id]);
  const status = useMemo(() => new StatusClient({
    net, storage: factories.storage, now: factories.now,
    load: factories.loadStatus ?? fetchStatusFile,
    verifier: factories.statusVerifier ?? (async () => (await import('../chain/statusVerify.ts')).statusVerifier()),
    floorStore: factories.statusFloor ?? indexedDbFloor(() => globalThis.indexedDB),
    setTimeout: factories.setTimeout, clearTimeout: factories.clearTimeout,
  }), [net, factories]);
  const statusState = useSyncExternalStore(status.subscribe, status.getSnapshot, status.getSnapshot);
  useEffect(() => { status.start(); return () => status.stop(); }, [status]);
  const [session, setSession] = useState<ChainSession | null>(null);
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [conn, setConn] = useState<ConnState>('connecting');
  const [connectionError, setConnectionError] = useState<ConnectionErrorView | null>(null);
  const [sessionLoadFailed, setSessionLoadFailed] = useState(false);
  const [dial, setDial] = useState(0);
  const retryConnection = useCallback(() => { setSessionLoadFailed(false); setConn('connecting'); setDial((n) => n + 1); }, []);
  const [hash, setHash] = useState<Blake2b512 | null>(null);
  const [hashLoadFailed, setHashLoadFailed] = useState(false);
  const [hashAttempt, setHashAttempt] = useState(0);
  const retryHash = useCallback(() => { setHashLoadFailed(false); setHashAttempt((n) => n + 1); }, []);
  const [wallet, setWallet] = useState<WalletController | null>(null);

  // Retry network failures with backoff until the first connection (UX rule 4.5).
  // A session import failure needs a manual retry or reload instead.
  useEffect(() => {
    if (!configOk && !lookOnly) return undefined;
    let cancelled = false;
    let live: ChainSession | null = null;
    let offState: (() => void) | null = null;
    let offRuntime: (() => void) | null = null;
    let attempt = 0;
    let retry: unknown = null;
    const tryOnce = (): void => {
      if (cancelled) return;
      retry = null;
      factories.connect(net).then((s) => {
        if (cancelled) { void s.close().catch(() => {}); return; }
        live = s;
        setConnectionError(null);
        setSessionLoadFailed(false);
        const refresh = () => setCapabilities(s.capabilities());
        offState = s.onState((c) => { setConn(c); refresh(); });
        offRuntime = s.onRuntimeChange(refresh);
        refresh();
        setConn(s.state());
        setSession(s);
      }, (e: unknown) => {
        if (cancelled) return;
        if (e instanceof SessionLoadError) {
          // A chunk the browser has cached as failed fails the same way on every
          // redial, so no backoff loop: say so and offer Try again and Reload page.
          setConnectionError({ key: 'status.error.sessionLoad', detail: e.message });
          setSessionLoadFailed(true);
          setConn('offline');
          return;
        }
        const view = connectionErrorView(e);
        setConnectionError(view.detail ? view : { ...view, detail: t('conn.failureUnknown') });
        const wrong = !!e && typeof e === 'object' && 'attempts' in e && Array.isArray((e as { attempts: unknown[] }).attempts)
          && (e as { attempts: Array<{ result: string }> }).attempts.length > 0
          && (e as { attempts: Array<{ result: string }> }).attempts.every((a) => a.result === 'wrong-network');
        setConn(wrong ? 'wrong-network' : 'offline');
        retry = factories.setTimeout(tryOnce, backoffMs(attempt++, factories.random));
      });
    };
    tryOnce();
    return () => {
      cancelled = true;
      if (retry !== null) factories.clearTimeout(retry);
      if (offState) offState();
      if (offRuntime) offRuntime();
      if (live) void live.close().catch(() => {});
    };
  }, [net, configOk, lookOnly, factories, dial]);

  useEffect(() => {
    let cancelled = false;
    // A chunk the browser has cached as failed fails the same way each time: no automatic retry, Try again is the person's.
    factories.loadHash().then((h) => { if (!cancelled) { setHash(() => h); setHashLoadFailed(false); } }, () => { if (!cancelled) setHashLoadFailed(true); });
    return () => { cancelled = true; };
  }, [factories, hashAttempt]);

  useEffect(() => {
    if (!hash) return undefined;
    const w = new WalletController({
      win: factories.win, storage: factories.storage ?? memoryStorage(), hash, genesisHash: net.genesisHash,
      setTimeout: factories.setTimeout, clearTimeout: factories.clearTimeout, events: factories.events ?? null,
    });
    w.start();
    setWallet(w);
    // Unmount or remount (StrictMode): the old controller stops, so its
    // pending reconnect never opens a second extension prompt.
    return () => { w.stop(); };
  }, [hash, factories, net.genesisHash]);

  // Stable identity: the swap controller is built from these and must not be
  // rebuilt (losing the form) when only the connection state changes.
  const statusAllows = useCallback(
    () => status.allows('swap'),
    [status],
  );
  const swap = useMemo(() => (session && hash ? new SwapController({
    session, net, configOk, lookOnly, approvalsAllowed, statusAllows, activity, storage: factories.storage,
    hasRecentStatus: status.hasRecentStatus, countryStop: () => countryStop(status.getSnapshot()),
    refreshStatus: () => status.ensure('swap'), onStatusChange: status.subscribe,
    setTimeout: factories.setTimeout, clearTimeout: factories.clearTimeout, now: factories.now, ...(factories.mono ? { mono: factories.mono } : {}), randomId: factories.randomId, appCommit, hash,
  }) : null), [session, hash, net, configOk, lookOnly, approvalsAllowed, statusAllows, activity, factories, appCommit]);
  useEffect(() => {
    if (!swap) return undefined;
    swap.start();
    return () => swap.stop();
  }, [swap]);
  // New deposits ask the status file ('poolAdd'); withdrawals never do (PRD Appendix A).
  const statusAllowsAdd = useCallback(
    () => status.allows('poolAdd'),
    [status],
  );
  const pool = useMemo(() => (session && hash ? new PoolController({
    session, net, configOk, lookOnly, approvalsAllowed, statusAllowsAdd, activity,
    hasRecentStatus: status.hasRecentStatus, countryStop: () => countryStop(status.getSnapshot()),
    refreshStatus: () => status.ensure('poolAdd'), onStatusChange: status.subscribe,
    setTimeout: factories.setTimeout, clearTimeout: factories.clearTimeout, now: factories.now, ...(factories.mono ? { mono: factories.mono } : {}), randomId: factories.randomId, appCommit, hash,
    startActive: false, // the Pool page shows it while mounted
  }) : null), [session, hash, net, configOk, lookOnly, approvalsAllowed, statusAllowsAdd, activity, factories, appCommit]);
  useEffect(() => {
    if (!pool) return undefined;
    pool.start();
    return () => pool.stop();
  }, [pool]);
  // The switches a move needs, answered here so the Swap screen can enable its route buttons
  // before (and without) loading the controller.
  const moveGate = useMemo(() => {
    const allows = (direction: 'in' | 'out') => {
      const feature = direction === 'in' ? 'moveIn' : 'moveOut';
      return configOk && approvalsAllowed && net.features[feature] && status.allows(feature);
    };
    // Each guided journey needs its direction, the route and a local swap.
    // Read all three at action time so that a pause reaches a mounted
    // controller without replacing its tracker or closing direct transfers.
    const allowsRoute = (direction: 'in' | 'out') => {
      const route = direction === 'in' ? 'routeBuy' : 'routeSell';
      if (!allows(direction) || !net.features[route] || !net.features.swap || !session?.bridge?.ready()) return false;
      const current = session.capabilities();
      return current.signing.ok && current.swap.ok && status.allows(route) && status.allows('swap');
    };
    return { allows, allowsRoute };
  }, [configOk, approvalsAllowed, net, status, session]);
  const [moveMods, setMoveMods] = useState<MoveModules | null>(null);
  const [moveWanted, setMoveWanted] = useState(false);
  const [moveAttempt, setMoveAttempt] = useState(0);
  const [moveLoadFailed, setMoveLoadFailed] = useState(false);
  const loadMove = useCallback(() => { setMoveWanted(true); setMoveAttempt((n) => n + 1); }, []);
  useEffect(() => { if (hasStoredMoves(factories.storage, net.id)) setMoveWanted(true); }, [factories, net.id]);
  useEffect(() => {
    if (!moveWanted || moveMods) return undefined;
    let live = true;
    setMoveLoadFailed(false);
    loaders.controller().then((m) => { if (live) setMoveMods(m); }, () => { if (live) setMoveLoadFailed(true); });
    return () => { live = false; };
  }, [moveWanted, moveMods, moveAttempt]);
  const move = useMemo(() => moveMods && session?.bridge && hash && net.bridge ? new moveMods.MoveController({
    net, session, hash, storage: factories.storage,
    evm: new moveMods.EvmBridge(net.bridge, moveMods.publicRpc(net.bridge.rpcUrl, {
      retries: 1, wait: (ms) => new Promise((resolve) => factories.setTimeout(resolve, Math.min(ms, 3000))),
    })),
    now: factories.now, randomId: factories.randomId, setTimeout: factories.setTimeout, clearTimeout: factories.clearTimeout,
    hasRecentStatus: status.hasRecentStatus,
    refreshStatus: (direction) => status.ensure(direction === 'in' ? 'moveIn' : 'moveOut'),
    allowed: (direction) => moveGate.allows(direction),
    routeAllowed: (direction) => moveGate.allowsRoute(direction),
  }) : null, [moveMods, session, hash, net, factories, status, moveGate]);
  useEffect(() => { if (!move) return; move.start(); return () => move.stop(); }, [move]);
  useEffect(() => {
    if (!move || !swap) return;
    const sync = () => move.observeSwap(swap.getSnapshot());
    sync(); return swap.subscribe(sync);
  }, [move, swap]);
  useEffect(() => {
    if (!move || !wallet) return;
    const sync = () => { const a = wallet.getSnapshot().selected; move.setAccount(a ? { address: a.address, source: a.source, signer: a.signer } : null); };
    sync(); return wallet.subscribe(sync);
  }, [move, wallet]);
  // The connected account follows the wallet; the controller closes an open review when it changes.
  useEffect(() => {
    if (!swap || !wallet) return undefined;
    const sync = (): void => {
      const sel = wallet.getSnapshot().selected;
      const a = sel ? { address: sel.address, source: sel.source, signer: sel.signer } : null;
      swap.setAccount(a);
      pool?.setAccount(a);
    };
    sync();
    return wallet.subscribe(sync);
  }, [swap, pool, wallet]);

  const value = useMemo<AppServicesValue>(() => ({
    net, configOk, approvalsAllowed, appCommit, conn, capabilities, connectionError, session, sessionLoadFailed, retryConnection, hashLoadFailed, retryHash, hash, wallet, swap, pool, move, loadMove, moveLoadFailed, moveGate, activity, factories, statusAllows, status,
  }), [net, configOk, approvalsAllowed, appCommit, conn, capabilities, connectionError, session, sessionLoadFailed, retryConnection, hashLoadFailed, retryHash, hash, wallet, swap, pool, move, loadMove, moveLoadFailed, moveGate, activity, factories, statusAllows, status, statusState]);

  return <Ctx.Provider value={value}>{props.children}</Ctx.Provider>;
}
