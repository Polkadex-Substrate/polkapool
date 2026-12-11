// Polkadex connection with endpoint failover, genesis check and runtime watch
// (LLD 3.3). The api factory and timers are injected so tests drive every
// path with fakes; the default factory loads @polkadot/api lazily, installs
// the explorer's metadata-driven extension fix BEFORE the first api exists,
// and turns off the library's own reconnect (this loop owns rotation).
//
// Native-function rule (explorer 2026-10-22): injected natives are called
// unbound. `deps.setTimeout(...)` would run with this = deps and throw
// "Illegal invocation" in browsers, so they are destructured first.

import { allExtensions } from '@polkadot/types/extrinsic/signedExtensions';
import type { PolkadexNetworkConfig } from '../config/networks.ts';
import { backoffMs, endpointOrder } from './failover.ts';
import { computeCapabilities, surfaceOf, type Capabilities } from './capabilities.ts';
import { checkAssetFeeExtension, installPolkadotFixes, unsignableExtensions } from './txExtensions.ts';

export type ConnState = 'connecting' | 'connected' | 'reconnecting' | 'wrong-network' | 'offline';

/** The slice of ApiPromise this module touches. */
export interface ApiLike {
  genesisHash: { toHex(): string };
  runtimeVersion: { specVersion: { toString(): string } };
  registry: unknown;
  tx: object;
  query: object;
  call: object;
  rpc: { state: { subscribeRuntimeVersion(cb: (v: { specVersion: { toString(): string } }) => void): Promise<() => void> } };
  on(event: 'disconnected' | 'error' | 'decorated', cb: () => void): unknown;
  disconnect(): Promise<void>;
}

export interface ClientDeps {
  createApi(url: string): Promise<ApiLike>;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  random(): number;
  connectTimeoutMs?: number;
  log?(line: string): void;
}

export interface ConnectAttempt { url: string; result: 'ok' | 'timeout' | 'error' | 'wrong-network'; detail?: string }

export class ConnectError extends Error {
  readonly attempts: ConnectAttempt[];
  constructor(attempts: ConnectAttempt[]) {
    super(`no Polkadex endpoint usable: ${attempts.map((a) => `${a.url}=${a.result}${a.detail ? ` (${a.detail})` : ''}`).join(', ')}`);
    this.name = 'ConnectError';
    this.attempts = attempts;
  }
}

export interface PolkadexClient {
  readonly network: PolkadexNetworkConfig;
  api(): ApiLike;
  endpoint(): string;
  state(): ConnState;
  capabilities(): Capabilities;
  onState(cb: (s: ConnState) => void): () => void;
  onRuntimeChange(cb: (specVersion: number, caps: Capabilities) => void): () => void;
  close(): Promise<void>;
}

// The socket must open within 8 s. Then startup (the SDK, the chain's identity
// and the runtime metadata) ends when the node has sent no answer for 30 s, as
// before, or at the 3 minute cap. The metadata is one message of about 0.8 MB,
// and a browser hands a message over only once all of it has arrived, so while
// a metadata request is out the 30 s wait is paused and only the cap applies.
// 3 minutes carry that message at 4.5 KB a second, or 1.5 MB at 8.5 KB a
// second (issue #189).
export const DEFAULT_SOCKET_TIMEOUT_MS = 8000;
export const STARTUP_QUIET_MS = 30_000;
export const STARTUP_CAP_MS = 180_000;
// Recovery notice only: never cancels a metadata request or an in-flight send.
export const RUNTIME_UPDATE_TIMEOUT_MS = 30_000;
// The library's own per-request timeout. It is the cap while startup runs, so
// it cannot cut the metadata answer, and 60 s once startup has ended. A shorter
// one would also cut author_submitAndWatchExtrinsic, and a slow submit would
// then look like a rejection although the transaction may have been broadcast.
const LIBRARY_REQUEST_TIMEOUT_MS = 60_000;

/** The slice of WsProvider.send that startupDeadline watches. */
export interface SendingProvider {
  send?(method: string, params: unknown[], isCacheable?: boolean, subscription?: unknown): Promise<unknown>;
}

/**
 * Settles with `pending`, the api being built over `provider`, or fails with a
 * ProviderTimeout once the node has sent no answer for `quietMs` or once
 * `capMs` have passed. Every answer, an error answer too, restarts the quiet
 * wait. While a metadata request is out (the versioned runtime call or
 * state_getMetadata) the quiet wait is paused, because that answer arrives in
 * one piece. Once settled, provider.send is restored and the timers cleared.
 */
export function startupDeadline<T>(
  pending: Promise<T>, provider: SendingProvider, quietMs: number, capMs: number, timers: OpenTimers = NATIVE_TIMERS,
): Promise<T> {
  const { setTimeout: later, clearTimeout: cancel } = timers;
  const original = provider.send;
  return new Promise<T>((resolve, reject) => {
    let open = true, metadataOut = 0, quiet: unknown = null;
    const end = (settle: () => void): void => {
      if (!open) return;
      open = false;
      cancel(cap);
      if (quiet !== null) cancel(quiet);
      if (original !== undefined && provider.send === watched) provider.send = original;
      settle();
    };
    const expire = (why: string) => (): void => end(() => {
      const e = new Error(why);
      e.name = PROVIDER_TIMEOUT;
      reject(e);
    });
    const restart = (): void => {
      if (!open) return;
      if (quiet !== null) cancel(quiet);
      quiet = metadataOut > 0 ? null : later(expire(`no answer from the node for ${quietMs} ms`), quietMs);
    };
    function watched(method: string, params: unknown[], isCacheable?: boolean, subscription?: unknown): Promise<unknown> {
      const p = original!.call(provider, method, params, isCacheable, subscription);
      const metadata = method === 'state_getMetadata' || (method === 'state_call' && params[0] === 'Metadata_metadata_at_version');
      if (metadata) { metadataOut += 1; restart(); }
      const answered = (): void => { if (metadata) metadataOut -= 1; restart(); };
      p.then(answered, answered);
      return p;
    }
    const cap = later(expire(`API startup did not finish within ${capMs} ms`), capMs);
    if (typeof original === 'function') provider.send = watched;
    restart();
    pending.then((api) => end(() => resolve(api)), (e: unknown) => end(() => reject(e)));
  });
}

/**
 * The library's per-request timeout as a value it reads at each 5 s sweep,
 * where it only compares and prints it: the cap until live() is called, then
 * 60 s. The library takes no other way to change it after construction.
 */
function requestTimeout(): { valueOf(): number; live(): void } {
  let ms = STARTUP_CAP_MS;
  return { valueOf: () => ms, live: () => { ms = LIBRARY_REQUEST_TIMEOUT_MS; } };
}

function withTimeout<T>(p: Promise<T>, ms: number, deps: Pick<ClientDeps, 'setTimeout' | 'clearTimeout'>): Promise<T | 'timeout'> {
  const { setTimeout: later, clearTimeout: cancel } = deps;
  return new Promise((resolve, reject) => {
    const h = later(() => resolve('timeout'), ms);
    p.then((v) => { cancel(h); resolve(v); }, (e: unknown) => { cancel(h); reject(e); });
  });
}

/** Tries endpoints in order; returns the first whose genesis matches the config. */
export async function connectOnce(
  net: PolkadexNetworkConfig, deps: ClientDeps, order: readonly string[],
): Promise<{ api: ApiLike; url: string; attempts: ConnectAttempt[] }> {
  if (net.genesisHash === null) throw new ConnectError([{ url: '-', result: 'error', detail: 'genesisHash not configured' }]);
  const attempts: ConnectAttempt[] = [];
  const ms = deps.connectTimeoutMs ?? STARTUP_CAP_MS;
  for (const url of order) {
    deps.log?.(`[polkapool] connecting ${url}`);
    let api: ApiLike | 'timeout';
    let expired = false;
    try {
      const pending = deps.createApi(url);
      // The deadline can win while metadata is still loading. Never leave
      // that late connection alive after failover has moved to another node.
      void pending.then((late) => { if (expired) void late.disconnect().catch(() => {}); }, () => {});
      api = await withTimeout(pending, ms, deps);
    } catch (e) {
      if (e instanceof Error && e.name === PROVIDER_TIMEOUT) attempts.push({ url, result: 'timeout', detail: e.message });
      else attempts.push({ url, result: 'error', detail: e instanceof Error ? e.message : String(e) });
      continue;
    }
    if (api === 'timeout') { expired = true; attempts.push({ url, result: 'timeout', detail: `API startup did not finish within ${ms} ms` }); continue; }
    const genesis = api.genesisHash.toHex().toLowerCase();
    if (genesis !== net.genesisHash.toLowerCase()) {
      attempts.push({ url, result: 'wrong-network', detail: genesis });
      try { await api.disconnect(); } catch { /* already gone */ }
      continue;
    }
    attempts.push({ url, result: 'ok' });
    return { api, url, attempts };
  }
  const error = new ConnectError(attempts);
  deps.log?.(`[polkapool] ${error.message}`);
  throw error;
}

function capsFor(api: ApiLike, net: PolkadexNetworkConfig): Capabilities {
  const fee = checkAssetFeeExtension(api.registry);
  return computeCapabilities(surfaceOf(api), net, fee.status, unsignableExtensions(api.registry, Object.keys(allExtensions), allExtensions));
}

export async function connectPolkadex(
  net: PolkadexNetworkConfig, deps: ClientDeps, opts: { preferredRpc?: string } = {},
): Promise<PolkadexClient> {
  const { setTimeout: later, clearTimeout: cancel, random } = deps;
  const stateListeners = new Set<(s: ConnState) => void>();
  const runtimeListeners = new Set<(v: number, c: Capabilities) => void>();
  let state: ConnState = 'connecting';
  let closed = false;
  let unsubRuntime: (() => void) | null = null;
  let runtimeWatchVersion = 0;

  const setState = (s: ConnState): void => {
    if (s === state) return;
    state = s;
    for (const cb of stateListeners) cb(s);
  };

  const first = await connectOnce(net, deps, endpointOrder(net.rpc.endpoints, net.rpc.userSelectable, opts.preferredRpc));
  let api = first.api;
  let url = first.url;
  let caps = capsFor(api, net);
  let lastSpec = caps.specVersion;
  let pendingSpec: number | null = null;
  let runtimeTimer: unknown = null, runtimeTimerVersion = 0;
  const clearRuntimeTimer = (): void => {
    // Invalidate even an already queued callback, including repeated upgrades.
    runtimeTimerVersion++;
    if (runtimeTimer !== null) { cancel(runtimeTimer); runtimeTimer = null; }
  };

  const watchRuntime = async (): Promise<void> => {
    const current = api, watchVersion = ++runtimeWatchVersion;
    unsubRuntime = await current.rpc.state.subscribeRuntimeVersion((v) => {
      if (current !== api || closed || watchVersion !== runtimeWatchVersion) return;
      const spec = Number(v.specVersion.toString());
      if (spec === lastSpec) return;
      clearRuntimeTimer();
      lastSpec = spec;
      // The version notification can precede the async metadata download.
      // Pause approvals until the SDK has installed that version's registry.
      pendingSpec = Number(current.runtimeVersion.specVersion.toString()) === spec ? null : spec;
      caps = pendingSpec === null ? capsFor(current, net)
        : { ...caps, specVersion: spec, signing: { ok: false, reason: 'runtime.checking' } };
      if (pendingSpec !== null) {
        const timerVersion = runtimeTimerVersion;
        runtimeTimer = later(() => {
          if (timerVersion !== runtimeTimerVersion) return;
          clearRuntimeTimer();
          caps = { ...caps, signing: { ok: false, reason: 'runtime.updateDelayed' } };
          for (const cb of runtimeListeners) cb(spec, caps);
        }, RUNTIME_UPDATE_TIMEOUT_MS);
      }
      for (const cb of runtimeListeners) cb(spec, caps);
    });
  };

  let attempt = 0, retryPending = false;
  const reconnect = (): void => {
    if (closed || retryPending) return;
    retryPending = true;
    // After a failed attempt the state stays 'offline' or 'wrong-network'
    // while retries continue; 'reconnecting' is the first moment after a drop.
    if (state === 'connected') setState('reconnecting');
    const delay = backoffMs(attempt, random);
    attempt += 1;
    later(() => {
      if (closed) return;
      connectOnce(net, deps, endpointOrder(net.rpc.endpoints, net.rpc.userSelectable, opts.preferredRpc, url))
        .then(async (r) => {
          if (closed) { await r.api.disconnect(); return; }
          api = r.api;
          url = r.url;
          attempt = 0;
          clearRuntimeTimer();
          pendingSpec = null;
          caps = capsFor(api, net);
          const changed = caps.specVersion !== lastSpec;
          lastSpec = caps.specVersion;
          wire();
          try { await watchRuntime(); }
          catch (e) { await r.api.disconnect().catch(() => {}); throw e; }
          if (closed) { unsubRuntime?.(); unsubRuntime = null; return; }
          retryPending = false;
          setState('connected');
          if (changed) for (const cb of runtimeListeners) cb(lastSpec, caps);
        })
        .catch((e: unknown) => {
          retryPending = false;
          if (closed) return;
          const wrong = e instanceof ConnectError && e.attempts.length > 0 && e.attempts.every((a) => a.result === 'wrong-network');
          setState(wrong ? 'wrong-network' : 'offline');
          reconnect();
        });
    }, delay);
  };

  const wire = (): void => {
    const current = api;
    current.on('decorated', () => {
      if (current !== api || closed) return;
      const spec = Number(current.runtimeVersion.specVersion.toString());
      if (pendingSpec !== null ? spec !== pendingSpec : spec === lastSpec) return;
      clearRuntimeTimer();
      pendingSpec = null;
      lastSpec = spec;
      caps = capsFor(current, net);
      for (const cb of runtimeListeners) cb(spec, caps);
    });
    current.on('disconnected', () => {
      if (current !== api || closed) return;
      runtimeWatchVersion++;
      clearRuntimeTimer();
      if (unsubRuntime) { try { unsubRuntime(); } catch { /* ignore */ } unsubRuntime = null; }
      reconnect();
    });
  };

  wire();
  try { await watchRuntime(); }
  catch (e) {
    // There is no client handle yet for the caller to close. Suppress reconnect
    // during disposal; the caller owns retrying a failed initial connection.
    closed = true;
    clearRuntimeTimer();
    await api.disconnect().catch(() => {});
    throw e;
  }
  setState('connected');
  deps.log?.(`[polkapool] connected ${url} spec ${caps.specVersion}`);

  return {
    network: net,
    api: () => api,
    endpoint: () => url,
    state: () => state,
    capabilities: () => caps,
    onState(cb) { stateListeners.add(cb); return () => { stateListeners.delete(cb); }; },
    onRuntimeChange(cb) { runtimeListeners.add(cb); return () => { runtimeListeners.delete(cb); }; },
    async close() {
      closed = true;
      clearRuntimeTimer();
      if (unsubRuntime) { try { unsubRuntime(); } catch { /* ignore */ } }
      await api.disconnect();
    },
  };
}

/** Browser defaults: natives wrapped so they are never called with a foreign `this`. */
export function browserDeps(log?: (line: string) => void): ClientDeps {
  return {
    createApi: defaultCreateApi,
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof globalThis.setTimeout>),
    random: () => Math.random(),
    ...(log ? { log } : {}),
  };
}

/** Error name thrown by openProvider when the socket does not open in time. */
export const PROVIDER_TIMEOUT = 'ProviderTimeout';

/** The slice of WsProvider that openProvider touches. */
export interface ProviderLike {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  readonly isReady: Promise<unknown>;
  on(type: 'error' | 'disconnected', cb: () => void): () => void;
}

export interface OpenTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const NATIVE_TIMERS: OpenTimers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof globalThis.setTimeout>),
};

/**
 * Dials a provider that was built with autoConnect off. With autoConnect off
 * the library never dials by itself and its isReady promise never rejects, so
 * waiting on isReady alone hangs for ever: connect() must be called, and a
 * socket error, a close or the timeout must end the wait. On any failure the
 * provider is disconnected so no socket or timer is left behind.
 */
export async function openProvider(
  provider: ProviderLike, ms: number, timers: OpenTimers = NATIVE_TIMERS,
): Promise<void> {
  const { setTimeout: later, clearTimeout: cancel } = timers;
  const cleanups: Array<() => void> = [];
  try {
    await new Promise<void>((resolve, reject) => {
      const h = later(() => {
        const e = new Error(`no websocket open within ${ms} ms`);
        e.name = PROVIDER_TIMEOUT;
        reject(e);
      }, ms);
      cleanups.push(() => cancel(h));
      cleanups.push(provider.on('error', () => reject(new Error('websocket error'))));
      cleanups.push(provider.on('disconnected', () => reject(new Error('websocket closed before it opened'))));
      provider.isReady.then(() => resolve(), reject);
      provider.connect().catch(reject);
    });
  } catch (e) {
    for (const c of cleanups) { try { c(); } catch { /* ignore */ } }
    try { await provider.disconnect(); } catch { /* ignore */ }
    throw e;
  }
  for (const c of cleanups) { try { c(); } catch { /* ignore */ } }
}

export interface CreateApiOptions {
  timeoutMs?: number;
  /** Test seam: builds the api over a provider that is already open. */
  finish?: (provider: ProviderLike) => Promise<ApiLike>;
}

/** Loads @polkadot/api on demand (its own chunk), fixes first, no library auto-reconnect. */
export async function defaultCreateApi(url: string, opts: CreateApiOptions = {}): Promise<ApiLike> {
  // One destructured `await import()` per module: that is the form Rollup
  // tree-shakes, so the unused re-exports of @polkadot/api (its Keyring, with
  // the well-known development phrase) stay out of the bundle (guard
  // no-test-signer).
  const { ApiPromise, WsProvider } = await import('@polkadot/api');
  const { TypeRegistry, GenericExtrinsic } = await import('@polkadot/types');
  installPolkadotFixes({ TypeRegistry, GenericExtrinsic });
  // autoConnect 0: this module's failover loop owns rotation, so the library
  // must not dial or redial on its own. openProvider dials explicitly.
  const timeout = requestTimeout();
  // The cast hands the timeout object to a parameter typed as a number.
  const provider = new WsProvider(url, 0, {}, timeout as unknown as number);
  try {
    await openProvider(provider, opts.timeoutMs ?? DEFAULT_SOCKET_TIMEOUT_MS);
    // The cast only bridges a library typing quirk under exactOptionalPropertyTypes.
    const pending = opts.finish ? opts.finish(provider)
      : ApiPromise.create({ provider: provider as never, noInitWarn: true, throwOnConnect: true });
    // A silent node must also close the provider so retries do not accumulate
    // live sockets, and an api that is ready after the deadline is closed too.
    const api = await startupDeadline(pending, provider as unknown as SendingProvider, opts.timeoutMs ?? STARTUP_QUIET_MS, STARTUP_CAP_MS)
      .catch((e: unknown) => { void pending.then((late) => late.disconnect()).catch(() => {}); throw e; });
    return api as unknown as ApiLike;
  } catch (e) {
    try { await provider.disconnect(); } catch { /* ignore */ }
    throw e;
  } finally {
    timeout.live();
  }
}
