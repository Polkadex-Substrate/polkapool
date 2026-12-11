// Connection, failover, genesis check, runtime watch: all with fakes. The
// timers are "native-like": they throw "Illegal invocation" when called with
// a foreign `this`, exactly as browsers do (explorer native-unbound lesson).

import { describe, expect, test, vi } from 'vitest';
import { connectOnce, connectPolkadex, ConnectError, browserDeps, openProvider, PROVIDER_TIMEOUT, type ApiLike, type ClientDeps, type ProviderLike, type SendingProvider } from '../../src/chain/client.ts';
import { TESTNET, type PolkadexNetworkConfig } from '../../src/config/networks.ts';
import { backoffMs, endpointOrder, BACKOFF_STEPS_MS } from '../../src/chain/failover.ts';
import { computeCapabilities, surfaceOf } from '../../src/chain/capabilities.ts';

const GENESIS = TESTNET.genesisHash as string;

function nativeLike<A extends unknown[], R>(name: string, impl: (...a: A) => R): (...a: A) => R {
  return function (this: unknown, ...args: A): R {
    if (this !== undefined && this !== globalThis) throw new TypeError(`Failed to execute '${name}' on 'Window': Illegal invocation`);
    return impl(...args);
  };
}

interface FakeApi extends ApiLike {
  url: string;
  fire(event: 'disconnected' | 'decorated'): void;
  upgrade(spec: number, sections?: { tx?: string[] }): void;
  disconnected: boolean;
}

function fakeApi(url: string, o: { genesis?: string; spec?: number; tx?: string[] } = {}): FakeApi {
  const listeners: Record<string, Array<() => void>> = {};
  let runtimeCb: ((v: { specVersion: { toString(): string } }) => void) | null = null;
  const api: FakeApi = {
    url,
    disconnected: false,
    genesisHash: { toHex: () => o.genesis ?? GENESIS },
    runtimeVersion: { specVersion: { toString: () => String(o.spec ?? 393) } },
    registry: { signedExtensions: [], metadata: { extrinsic: { transactionExtensions: [] } } },
    tx: Object.fromEntries((o.tx ?? ['assetConversion', 'utility', 'hyperFungibleToken']).map((k) => [k, {}])),
    query: { assets: {}, poolAssets: {}, ismp: {} },
    call: { assetConversionApi: {} },
    rpc: { state: { subscribeRuntimeVersion: async (cb) => { runtimeCb = cb; return () => { runtimeCb = null; }; } } },
    on(event, cb) { (listeners[event] ??= []).push(cb); return undefined; },
    async disconnect() { api.disconnected = true; },
    fire(event) { for (const cb of listeners[event] ?? []) cb(); },
    upgrade(spec, sections) {
      api.runtimeVersion = { specVersion: { toString: () => String(spec) } };
      if (sections?.tx) api.tx = Object.fromEntries(sections.tx.map((k) => [k, {}]));
      runtimeCb?.({ specVersion: { toString: () => String(spec) } });
    },
  };
  return api;
}

function world(behaviour: Record<string, 'ok' | 'wrong' | 'error' | 'hang'>, overrides: Partial<ClientDeps> = {}) {
  const timers: Array<{ fn: () => void; ms: number; cancelled: boolean }> = [];
  const created: FakeApi[] = [];
  const deps: ClientDeps = {
    createApi: async (url) => {
      const b = behaviour[url] ?? 'error';
      if (b === 'error') throw new Error(`connect refused ${url}`);
      if (b === 'hang') return new Promise<ApiLike>(() => {});
      const api = fakeApi(url, b === 'wrong' ? { genesis: '0x' + 'ab'.repeat(32) } : {});
      created.push(api);
      return api;
    },
    setTimeout: nativeLike('setTimeout', (fn: () => void, ms: number) => { const t = { fn, ms, cancelled: false }; timers.push(t); return t; }),
    clearTimeout: nativeLike('clearTimeout', (h: unknown) => { (h as { cancelled: boolean }).cancelled = true; }),
    random: nativeLike('random', () => 0.5),
    ...overrides,
  };
  const runTimers = async () => {
    const due = timers.splice(0).filter((t) => !t.cancelled);
    for (const t of due) t.fn();
    await new Promise((r) => setTimeout(r, 0));
  };
  return { deps, timers, created, runTimers };
}

const net = (endpoints: string[], userSelectable: string[] = endpoints): PolkadexNetworkConfig => ({ ...TESTNET, rpc: { endpoints, crossCheck: [], userSelectable } });
test.each([false, true])('runtime subscription startup failure closes its API, even when cleanup rejects = %s', async (rejectCleanup) => {
  const w = world({ 'wss://a': 'ok' }), create = w.deps.createApi;
  w.deps.createApi = async (url) => {
    const api = await create(url) as FakeApi;
    api.rpc.state.subscribeRuntimeVersion = async () => { throw new Error('runtime subscription failed'); };
    vi.spyOn(api, 'disconnect').mockImplementation(async () => { api.disconnected = true; api.fire('disconnected'); if (rejectCleanup) throw new Error('closed'); });
    return api;
  };
  await expect(connectPolkadex(net(['wss://a']), w.deps)).rejects.toThrow('runtime subscription failed');
  expect(w.created[0]!.disconnected).toBe(true); expect(w.timers.filter((t) => !t.cancelled)).toHaveLength(0);
});
test.each([false, true])('runtime subscription failure on reconnect closes that attempt before retry, cleanup rejects = %s', async (rejectCleanup) => {
  const w = world({ 'wss://a': 'ok' }), create = w.deps.createApi;
  w.deps.createApi = async (url) => {
    const api = await create(url) as FakeApi;
    if (w.created.length === 2) {
      api.rpc.state.subscribeRuntimeVersion = async () => { throw new Error('runtime subscription failed'); };
      vi.spyOn(api, 'disconnect').mockImplementation(async () => { api.disconnected = true; api.fire('disconnected'); if (rejectCleanup) throw new Error('closed'); });
    }
    return api;
  };
  const client = await connectPolkadex(net(['wss://a']), w.deps); w.created[0]!.fire('disconnected'); await w.runTimers();
  expect(w.created[1]!.disconnected).toBe(true); expect(client.state()).toBe('offline');
  await w.runTimers(); expect(client.state()).toBe('connected'); expect(w.created).toHaveLength(3); await client.close();
});

test('repeated offline retries do not repeat identical connection state notifications', async () => {
  const behavior: Record<string, 'ok' | 'error'> = { 'wss://a': 'ok' }, w = world(behavior);
  const client = await connectPolkadex(net(['wss://a']), w.deps), listener = vi.fn(); client.onState(listener);
  behavior['wss://a'] = 'error'; w.created[0]!.fire('disconnected');
  await w.runTimers(); await w.runTimers(); expect(client.state()).toBe('offline');
  expect(listener.mock.calls.map(([v]) => v)).toEqual(['reconnecting', 'offline']); await client.close();
});

test.each(['ready', 'error', 'disconnected', 'connect', 'timeout'] as const)('provider startup handles %s without leaking listeners', async (mode) => {
  const callbacks = new Map<string, () => void>(), off = vi.fn(() => { throw new Error('already removed'); }), disconnect = vi.fn(async () => { throw new Error('already closed'); });
  const provider: ProviderLike = { isReady: mode === 'ready' ? Promise.resolve() : new Promise(() => {}), on: (event, cb) => { callbacks.set(event, cb); return off; }, disconnect,
    connect: async () => { if (mode === 'connect') throw new Error('dial failed'); if (mode === 'error' || mode === 'disconnected') callbacks.get(mode)!(); } };
  if (mode === 'ready') await expect(openProvider(provider, 1)).resolves.toBeUndefined();
  else await expect(openProvider(provider, 1)).rejects.toThrow();
  expect(off).toHaveBeenCalledTimes(2); expect(disconnect).toHaveBeenCalledTimes(mode === 'ready' ? 0 : 1);
});

describe('connectOnce: failover and genesis check (FR-G1)', () => {
  test('provider deadlines and non-Error failures retain actionable connection diagnostics', async () => {
    const log = vi.fn(); const timeout = new Error('socket deadline'); timeout.name = PROVIDER_TIMEOUT;
    for (const error of [timeout, 'offline']) {
      const w = world({}, { log, createApi: async () => { throw error; } });
      await expect(connectOnce(net(['wss://a']), w.deps, ['wss://a'])).rejects.toMatchObject({ attempts: [{ url: 'wss://a', result: error === timeout ? 'timeout' : 'error', detail: error === timeout ? 'socket deadline' : 'offline' }] });
    }
    expect(new ConnectError([{ url: 'a', result: 'error' }]).message).toBe('no Polkadex endpoint usable: a=error');
    expect(log).toHaveBeenCalled(); expect(browserDeps(log).log).toBe(log);
  });
  test('failed cleanup of a wrong-network API does not stop failover', async () => {
    const bad = fakeApi('bad', { genesis: 'bad' }); bad.disconnect = async () => { throw new Error('gone'); };
    const w = world({}); w.deps.createApi = async () => bad;
    await expect(connectOnce(net(['bad']), w.deps, ['bad'])).rejects.toBeInstanceOf(ConnectError);
  });
  test('disconnects an API that becomes ready after its attempt has expired', async () => {
    const late = fakeApi('wss://slow');
    vi.spyOn(late, 'disconnect').mockImplementation(async () => { late.disconnected = true; throw new Error('already disconnected'); });
    let finish!: (a: ApiLike) => void;
    const w = world({ 'wss://good': 'ok' });
    const create = w.deps.createApi;
    w.deps.createApi = (url) => url === 'wss://slow' ? new Promise((r) => { finish = r; }) : create(url);
    const attempt = connectOnce(net(['wss://slow', 'wss://good']), w.deps, ['wss://slow', 'wss://good']);
    await w.runTimers();
    expect((await attempt).url).toBe('wss://good');
    finish(late);
    await Promise.resolve();
    expect(late.disconnected).toBe(true);
  });
  test('first good endpoint wins; natives are called unbound', async () => {
    const w = world({ 'wss://a': 'ok', 'wss://b': 'ok' });
    const r = await connectOnce(net(['wss://a', 'wss://b']), w.deps, ['wss://a', 'wss://b']);
    expect(r.url).toBe('wss://a');
    expect(r.attempts).toEqual([{ url: 'wss://a', result: 'ok' }]);
  });
  test('wrong genesis is refused and disconnected; error and timeout move on', async () => {
    const w = world({ 'wss://wrong': 'wrong', 'wss://err': 'error', 'wss://hang': 'hang', 'wss://good': 'ok' });
    const order = ['wss://wrong', 'wss://err', 'wss://hang', 'wss://good'];
    const p = connectOnce(net(order), { ...w.deps, connectTimeoutMs: 8000 }, order);
    // the hanging endpoint resolves only through the timeout
    await new Promise((r) => setTimeout(r, 0));
    await w.runTimers();
    const r = await p;
    expect(r.url).toBe('wss://good');
    expect(r.attempts.map((a) => a.result)).toEqual(['wrong-network', 'error', 'timeout', 'ok']);
    expect(w.created[0]!.disconnected).toBe(true);
  });
  test('all bad: ConnectError lists every attempt; no genesis configured refuses outright', async () => {
    const w = world({ 'wss://a': 'wrong' });
    await expect(connectOnce(net(['wss://a']), w.deps, ['wss://a'])).rejects.toBeInstanceOf(ConnectError);
    await expect(connectOnce({ ...TESTNET, genesisHash: null }, w.deps, ['wss://a'])).rejects.toThrow(/genesisHash not configured/);
  });
});

describe('connectPolkadex: state, runtime watch, reconnect', () => {
  test('reconnection reports a runtime upgrade and subscriptions can be removed', async () => {
    const w = world({ 'wss://a': 'ok' }), c = await connectPolkadex(net(['wss://a']), w.deps);
    const listener = vi.fn(), removed = vi.fn(); c.onRuntimeChange(listener); c.onRuntimeChange(removed)(); c.onState(removed)();
    const next = fakeApi('wss://a', { spec: 394 }); w.deps.createApi = async () => next;
    w.created[0]!.fire('disconnected'); await w.runTimers(); expect(listener).toHaveBeenCalledWith(394, expect.objectContaining({ specVersion: 394 })); expect(removed).not.toHaveBeenCalled(); await c.close();
  });
  test('cleanup errors and an offline retry after close cannot restart a closed client', async () => {
    const api = fakeApi('wss://a'); api.rpc.state.subscribeRuntimeVersion = async () => () => { throw new Error('already gone'); };
    const w = world({}, { createApi: async () => api }); const c = await connectPolkadex(net(['wss://a']), w.deps);
    let reject!: (e: unknown) => void; w.deps.createApi = () => new Promise((_r, no) => { reject = no; });
    api.fire('disconnected'); await w.runTimers(); await c.close(); reject(new Error('offline')); await new Promise((r) => setTimeout(r, 0)); expect(c.state()).toBe('reconnecting');
    const c2 = await connectPolkadex(net(['wss://a']), { ...w.deps, createApi: async () => api }); await expect(c2.close()).resolves.toBeUndefined();
  });
  test('closing while the new runtime subscription loads cancels that subscription when it arrives', async () => {
    const w = world({ 'wss://a': 'ok' }), c = await connectPolkadex(net(['wss://a']), w.deps), next = fakeApi('wss://a');
    let finish!: (off: () => void) => void;
    next.rpc.state.subscribeRuntimeVersion = async () => new Promise((r) => { finish = r; });
    w.deps.createApi = async () => next;
    const states: string[] = []; c.onState((s) => states.push(s)); w.created[0]!.fire('disconnected'); await w.runTimers();
    await c.close(); const off = vi.fn(); finish(off); await new Promise((r) => setTimeout(r, 0));
    expect(off).toHaveBeenCalledOnce(); expect(states).toEqual(['reconnecting']);
  });
  test('closing during a reconnect disposes the late API and never announces a new connection', async () => {
    const w = world({ 'wss://a': 'ok' }), c = await connectPolkadex(net(['wss://a']), w.deps);
    let finish!: (a: ApiLike) => void;
    w.deps.createApi = () => new Promise((r) => { finish = r; });
    const states: string[] = []; c.onState((s) => states.push(s));
    w.created[0]!.fire('disconnected'); await w.runTimers(); await c.close();
    const late = fakeApi('wss://a'); finish(late); await new Promise((r) => setTimeout(r, 0));
    expect(late.disconnected).toBe(true); expect(states).toEqual(['reconnecting']);
  });
  test('duplicate disconnect events schedule only one reconnect', async () => {
    const w = world({ 'wss://a': 'ok' }), c = await connectPolkadex(net(['wss://a']), w.deps);
    w.created[0]!.fire('disconnected'); w.created[0]!.fire('disconnected');
    await w.runTimers(); expect(w.created).toHaveLength(2); await c.close();
  });
  test('connects, computes capabilities, recomputes them on a runtime upgrade', async () => {
    const w = world({ 'wss://a': 'ok' });
    const c = await connectPolkadex(net(['wss://a']), w.deps);
    expect(c.state()).toBe('connected');
    expect(c.endpoint()).toBe('wss://a');
    expect(c.capabilities()).toMatchObject({ specVersion: 393, swap: { ok: true }, pool: { ok: true }, hftSend: { ok: true }, batchAll: { ok: true }, assetFeeExtension: 'absent' });
    const seen: number[] = [];
    c.onRuntimeChange((v, caps) => { seen.push(v); expect(caps.hftSend.ok).toBe(false); });
    w.created[0]!.upgrade(394, { tx: ['assetConversion', 'utility'] });
    expect(seen).toEqual([394]);
    expect(c.capabilities().specVersion).toBe(394);
    w.created[0]!.upgrade(394); // same spec: no event
    expect(seen).toEqual([394]);
    await c.close();
    expect(w.created[0]!.disconnected).toBe(true);
  });
  test('a disconnect reconnects with backoff, rotating to the next endpoint first', async () => {
    const w = world({ 'wss://a': 'ok', 'wss://b': 'ok' });
    const c = await connectPolkadex(net(['wss://a', 'wss://b']), w.deps);
    const states: string[] = [];
    c.onState((s) => states.push(s));
    w.created[0]!.fire('disconnected');
    expect(c.state()).toBe('reconnecting');
    expect(w.timers.at(-1)!.ms).toBe(1000); // first backoff step, random 0.5 = no jitter
    await w.runTimers();
    await new Promise((r) => setTimeout(r, 0));
    expect(c.endpoint()).toBe('wss://b');
    expect(states).toEqual(['reconnecting', 'connected']);
    // an old api's late event is ignored
    w.created[0]!.fire('disconnected');
    expect(c.state()).toBe('connected');
  });
  test('when every endpoint is down it goes offline and keeps retrying with growing delays', async () => {
    const behaviour: Record<string, 'ok' | 'error'> = { 'wss://a': 'ok' };
    const w = world(behaviour);
    const c = await connectPolkadex(net(['wss://a']), w.deps);
    behaviour['wss://a'] = 'error';
    w.created[0]!.fire('disconnected');
    await w.runTimers();
    await new Promise((r) => setTimeout(r, 0));
    expect(c.state()).toBe('offline');
    expect(w.timers.at(-1)!.ms).toBe(2000);
    behaviour['wss://a'] = 'ok';
    await w.runTimers();
    await new Promise((r) => setTimeout(r, 0));
    expect(c.state()).toBe('connected');
  });
  test('a reconnect that only finds the wrong network says so', async () => {
    const behaviour: Record<string, 'ok' | 'wrong'> = { 'wss://a': 'ok' };
    const w = world(behaviour);
    const c = await connectPolkadex(net(['wss://a']), w.deps);
    behaviour['wss://a'] = 'wrong';
    w.created[0]!.fire('disconnected');
    await w.runTimers();
    await new Promise((r) => setTimeout(r, 0));
    expect(c.state()).toBe('wrong-network');
    await c.close();
    await w.runTimers(); // closed: no more attempts
  });
  test('a user-selected endpoint is tried first only when it is allow-listed', async () => {
    const w = world({ 'wss://a': 'ok', 'wss://b': 'ok' });
    const c = await connectPolkadex(net(['wss://a', 'wss://b']), w.deps, { preferredRpc: 'wss://b' });
    expect(c.endpoint()).toBe('wss://b');
    const c2 = await connectPolkadex(net(['wss://a', 'wss://b']), w.deps, { preferredRpc: 'wss://evil' });
    expect(c2.endpoint()).toBe('wss://a');
  });
  test('the timers really are checked: calling them as methods throws', () => {
    const w = world({});
    expect(() => (w.deps as unknown as { setTimeout: (f: () => void, n: number) => void }).setTimeout(() => {}, 1)).toThrow(/Illegal invocation/);
  });
  test('browserDeps wraps natives so they never run with a foreign this', () => {
    const d = browserDeps();
    const h = d.setTimeout(() => {}, 100000);
    d.clearTimeout(h);
    expect(typeof d.random()).toBe('number');
    expect(typeof d.createApi).toBe('function');
  });
});

describe('failover order and backoff', () => {
  test('backoff 1, 2, 4, 8, 15 s with +-20% jitter', () => {
    expect(BACKOFF_STEPS_MS).toEqual([1000, 2000, 4000, 8000, 15000]);
    expect(backoffMs(0, () => 0.5)).toBe(1000);
    expect(backoffMs(0, () => 0)).toBe(800);
    expect(backoffMs(0, () => 1)).toBe(1200);
    expect(backoffMs(99, () => 0.5)).toBe(15000);
    expect(backoffMs(-1, () => 2)).toBe(1200);
  });
  test('endpoint order: preferred if allow-listed, rotation after the failed one', () => {
    expect(endpointOrder(['a', 'b', 'c'], ['a', 'b'], 'b')).toEqual(['b', 'a', 'c']);
    expect(endpointOrder(['a', 'b', 'c'], ['a', 'b'], 'x')).toEqual(['a', 'b', 'c']);
    expect(endpointOrder(['a', 'b', 'c'], [], undefined, 'a')).toEqual(['b', 'c', 'a']);
    expect(endpointOrder(['a'], [], undefined, 'a')).toEqual(['a']);
  });
});

describe('capabilities (FR-G3)', () => {
  const surface = (o: Partial<{ spec: number; tx: string[]; query: string[]; apis: string[] }> = {}) => ({
    specVersion: o.spec ?? 393,
    txSections: new Set(o.tx ?? ['assetConversion', 'utility', 'hyperFungibleToken']),
    querySections: new Set(o.query ?? ['assets', 'poolAssets', 'ismp']),
    runtimeApis: new Set(o.apis ?? ['assetConversionApi']),
  });
  test('all present on 393', () => {
    expect(computeCapabilities(surface(), TESTNET, 'ok')).toEqual({ specVersion: 393, signing: { ok: true }, swap: { ok: true }, pool: { ok: true }, hftSend: { ok: true }, batchAll: { ok: true }, assetFeeExtension: 'ok' });
  });
  test('each missing piece disables only its feature', () => {
    expect(computeCapabilities(surface({ spec: 392 }), TESTNET, 'ok').swap).toEqual({ ok: false, reason: 'cap.runtimeTooOld' });
    expect(computeCapabilities(surface({ apis: [] }), TESTNET, 'ok').swap).toEqual({ ok: false, reason: 'cap.swapMissing' });
    const noPool = computeCapabilities(surface({ query: ['assets', 'ismp'] }), TESTNET, 'ok');
    expect(noPool.swap.ok).toBe(true);
    expect(noPool.pool).toEqual({ ok: false, reason: 'cap.poolMissing' });
    const noMove = computeCapabilities(surface({ tx: ['assetConversion', 'utility'] }), TESTNET, 'ok');
    expect(noMove.swap.ok).toBe(true);
    expect(noMove.hftSend).toEqual({ ok: false, reason: 'cap.moveMissing' });
    expect(computeCapabilities(surface({ tx: ['assetConversion'] }), TESTNET, 'ok').batchAll.ok).toBe(false);
    expect(computeCapabilities(surface(), { ...TESTNET, minSpecVersion: null }, 'ok').swap).toEqual({ ok: false, reason: 'cap.notConfigured' });
    expect(computeCapabilities(surface(), { ...TESTNET, assets: { PDEX: TESTNET.assets.PDEX, USDT: null } }, 'ok').swap).toEqual({ ok: false, reason: 'cap.notConfigured' });
  });
  test('surfaceOf reads the api sections', () => {
    const s = surfaceOf({ runtimeVersion: { specVersion: { toString: () => '393' } }, tx: { a: 1 }, query: { b: 1 }, call: { c: 1 } });
    expect(s.specVersion).toBe(393);
    expect([...s.txSections, ...s.querySections, ...s.runtimeApis]).toEqual(['a', 'b', 'c']);
  });
});

describe('startup deadline (issue #189): 30 s without an answer, or the cap; the metadata answer is waited for', () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));
  async function rig(withSend = true) {
    const { startupDeadline } = await import('../../src/chain/client.ts');
    const timers: Array<{ fn: () => void; ms: number; cleared: boolean }> = [];
    const sent: Array<{ method: string; answer(ok: boolean): void }> = [];
    const send = (method: string): Promise<unknown> => new Promise((resolve, reject) => {
      sent.push({ method, answer: (ok) => (ok ? resolve('0x') : reject(new Error('node error'))) });
    });
    const provider: SendingProvider = withSend ? { send } : {};
    let ready!: (api: string) => void, broken!: (e: Error) => void;
    const api = new Promise<string>((resolve, reject) => { ready = resolve; broken = reject; });
    const result = startupDeadline(api, provider, 30_000, 180_000, {
      setTimeout: nativeLike('setTimeout', (fn: () => void, ms: number) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; }),
      clearTimeout: nativeLike('clearTimeout', (h: unknown) => { (h as { cleared: boolean }).cleared = true; }),
    }).then((v) => ({ v }), (e: Error) => ({ e }));
    const live = (ms: number) => timers.filter((t) => !t.cleared && t.ms === ms);
    return { provider, send, sent, timers, live, ready, broken, result };
  }

  test('each answer, an error answer too, restarts the 30 s wait, a request alone does not, and silence ends startup with a timeout', async () => {
    const r = await rig();
    expect(r.live(180_000)).toHaveLength(1);
    const first = r.live(30_000);
    expect(first).toHaveLength(1);
    void r.provider.send!('chain_getBlockHash', [0]);
    expect(r.live(30_000)[0]).toBe(first[0]);
    r.sent[0]!.answer(true);
    await flush();
    expect(first[0]!.cleared).toBe(true);
    const second = r.live(30_000);
    expect(second).toHaveLength(1);
    r.provider.send!('system_chain', []).catch(() => {});
    r.sent[1]!.answer(false);
    await flush();
    expect(second[0]!.cleared).toBe(true);
    r.live(30_000)[0]!.fn();
    const out = await r.result as { e: Error };
    expect(out.e.name).toBe(PROVIDER_TIMEOUT);
    expect(out.e.message).toMatch(/no answer from the node for 30000 ms/);
    expect(r.timers.filter((t) => !t.cleared)).toEqual([]);
    expect(r.provider.send).toBe(r.send);
  });

  test('while a metadata request is out the 30 s wait is paused, it resumes once every one is answered, and the cap ends startup', async () => {
    const r = await rig();
    void r.provider.send!('state_call', ['Metadata_metadata_at_version', '0x10000000']);
    expect(r.live(30_000)).toEqual([]);
    void r.provider.send!('state_getMetadata', []);
    r.sent[0]!.answer(true);
    await flush();
    expect(r.live(30_000)).toEqual([]);
    r.sent[1]!.answer(true);
    await flush();
    expect(r.live(30_000)).toHaveLength(1);
    void r.provider.send!('state_call', ['Metadata_metadata_versions', '0x']);
    expect(r.live(30_000)).toHaveLength(1);
    void r.provider.send!('state_getMetadata', []);
    expect(r.live(30_000)).toEqual([]);
    r.live(180_000)[0]!.fn();
    const out = await r.result as { e: Error };
    expect(out.e.name).toBe(PROVIDER_TIMEOUT);
    expect(out.e.message).toMatch(/did not finish within 180000 ms/);
    expect(r.timers.filter((t) => !t.cleared)).toEqual([]);
    expect(r.provider.send).toBe(r.send);
  });

  test.each([true, false])('when the api is ready = %s, startup settles with it, clears its timers, restores send and ignores what comes later', async (ok) => {
    const r = await rig();
    void r.provider.send!('chain_getBlockHash', [0]);
    const pending = r.timers.filter((t) => !t.cleared);
    if (ok) r.ready('api'); else r.broken(new Error('init failed'));
    const out = await r.result;
    expect(out).toEqual(ok ? { v: 'api' } : { e: new Error('init failed') });
    expect(r.timers.filter((t) => !t.cleared)).toEqual([]);
    expect(r.provider.send).toBe(r.send);
    r.sent[0]!.answer(true);
    await flush();
    for (const t of pending) t.fn();
    expect(r.timers.filter((t) => !t.cleared)).toEqual([]);
    expect(await r.result).toEqual(out);
  });

  test('a provider without send is left alone, and a send someone else installed stays in place', async () => {
    const bare = await rig(false);
    bare.ready('api');
    expect(await bare.result).toEqual({ v: 'api' });
    expect('send' in bare.provider).toBe(false);
    const r = await rig();
    const replacement = async (): Promise<unknown> => 'b';
    r.provider.send = replacement;
    r.ready('api');
    await r.result;
    expect(r.provider.send).toBe(replacement);
  });
});


describe('runtime signing readiness before any wallet request (M16)', () => {
  const registry = (name: string, explicit: number, implicit: number) => ({
    signedExtensions: [name],
    metadata: { extrinsic: { transactionExtensions: [{ identifier: name, type: explicit, implicit }] } },
    lookup: { getSiType: (id: number) => ({ def: id === 0 ? { isTuple: true, asTuple: [] } : { isPrimitive: true } }) },
  });
  test.each([
    ['unknown explicit field', registry('NewApproval', 1, 0)],
    ['unknown signed field', registry('NewApproval', 0, 1)],
    ['known extension shape changed', registry('CheckNonce', 0, 0)],
    ['unreadable metadata', {}],
  ])('%s keeps reads connected but refuses approvals', async (_name, r) => {
    const api = fakeApi('wss://a'); api.registry = r;
    const w = world({}, { createApi: async () => api });
    const client = await connectPolkadex(net(['wss://a']), w.deps);
    expect(client.state()).toBe('connected');
    expect(client.capabilities()).toMatchObject({ signing: { ok: false, reason: 'runtime.approvalsUnavailable' }, swap: { ok: true } });
    expect(api.disconnected).toBe(false);
    await client.close();
  });
  test('harmless zero-sized extensions are supported, then an upgrade blocks and a later upgrade recovers', async () => {
    const api = fakeApi('wss://a'); api.registry = registry('NewApproval', 0, 0);
    const w = world({}, { createApi: async () => api });
    const client = await connectPolkadex(net(['wss://a']), w.deps);
    expect(client.capabilities()).toMatchObject({ signing: { ok: true } });
    const seen = vi.fn(); client.onRuntimeChange(seen);
    api.registry = registry('NewApproval', 1, 0); api.upgrade(394);
    expect(seen).toHaveBeenLastCalledWith(394, expect.objectContaining({ signing: { ok: false, reason: 'runtime.approvalsUnavailable' } }));
    api.registry = registry('NewApproval', 0, 0); api.upgrade(395);
    expect(seen).toHaveBeenLastCalledWith(395, expect.objectContaining({ signing: { ok: true } }));
    await client.close();
  });
  test('reconnecting recomputes readiness even at the same spec version', async () => {
    const api = fakeApi('wss://a'); api.registry = {};
    const w = world({}, { createApi: async () => api });
    const client = await connectPolkadex(net(['wss://a']), w.deps);
    const next = fakeApi('wss://a'); next.registry = registry('NewApproval', 0, 0);
    w.deps.createApi = async () => next;
    api.fire('disconnected'); await w.runTimers();
    expect(client.capabilities()).toMatchObject({ signing: { ok: true } });
    await client.close();
  });
});


test('runtime metadata loading pauses approvals, ignores late events, and resumes only after decoration', async () => {
  const api = fakeApi('wss://a');
  let version!: (v: { specVersion: { toString(): string } }) => void;
  api.rpc.state.subscribeRuntimeVersion = async (cb) => { version = cb; return () => {}; };
  const w = world({}, { createApi: async () => api });
  const client = await connectPolkadex(net(['wss://a']), w.deps);
  const changes = vi.fn(); client.onRuntimeChange(changes);
  version({ specVersion: { toString: () => '394' } });
  expect(client.capabilities()).toMatchObject({ specVersion: 394, signing: { ok: false, reason: 'runtime.checking' } });
  api.fire('decorated'); // still the old metadata, cannot reopen approvals
  expect(client.capabilities()).toMatchObject({ signing: { ok: false } });
  api.runtimeVersion = { specVersion: { toString: () => '394' } }; api.fire('decorated');
  expect(client.capabilities()).toMatchObject({ specVersion: 394, signing: { ok: true } });
  expect(changes).toHaveBeenCalledTimes(2);
  api.fire('decorated'); version({ specVersion: { toString: () => '394' } });
  expect(changes).toHaveBeenCalledTimes(2);
  await client.close();
  api.runtimeVersion = { specVersion: { toString: () => '395' } }; api.fire('decorated'); version(api.runtimeVersion);
  expect(changes).toHaveBeenCalledTimes(2);
});

test('metadata installed before its runtime notification is checked once and an old connection cannot overwrite it', async () => {
  const api = fakeApi('wss://a');
  let oldVersion!: (v: { specVersion: { toString(): string } }) => void;
  api.rpc.state.subscribeRuntimeVersion = async (cb) => { oldVersion = cb; return () => {}; };
  const w = world({}, { createApi: async () => api });
  const client = await connectPolkadex(net(['wss://a']), w.deps);
  const changes = vi.fn(); client.onRuntimeChange(changes);
  api.runtimeVersion = { specVersion: { toString: () => '394' } }; api.fire('decorated');
  expect(changes).toHaveBeenCalledOnce();
  oldVersion(api.runtimeVersion); expect(changes).toHaveBeenCalledOnce();
  const next = fakeApi('wss://a', { spec: 394 }); w.deps.createApi = async () => next;
  api.fire('disconnected'); await w.runTimers();
  api.runtimeVersion = { specVersion: { toString: () => '395' } }; api.fire('decorated'); oldVersion(api.runtimeVersion);
  expect(client.capabilities().specVersion).toBe(394); expect(changes).toHaveBeenCalledOnce();
  await client.close();
});


describe('runtime update recovery deadline (M17)', () => {
  async function pending() {
    const api = fakeApi('wss://a');
    let notify!: (v: { specVersion: { toString(): string } }) => void;
    api.rpc.state.subscribeRuntimeVersion = async (cb) => { notify = cb; return () => {}; };
    const w = world({}, { createApi: async () => api });
    const client = await connectPolkadex(net(['wss://a']), w.deps);
    const announce = (spec: number) => notify({ specVersion: { toString: () => String(spec) } });
    const installed = (spec: number) => { api.runtimeVersion = { specVersion: { toString: () => String(spec) } }; api.fire('decorated'); };
    const changes = vi.fn(); client.onRuntimeChange(changes);
    announce(394);
    const timer = w.timers.find((t) => !t.cancelled);
    expect(timer, 'a pending runtime update needs a bounded recovery notice').toBeDefined();
    return { api, w, client, announce, installed, changes, timer: timer! };
  }
  test('after 30 seconds approvals remain paused with recovery, while the socket stays open', async () => {
    const p = await pending();
    expect(p.timer.ms).toBe(30_000);
    expect(p.client.capabilities().signing).toEqual({ ok: false, reason: 'runtime.checking' });
    p.announce(394); // duplicate notifications must not extend the deadline
    expect(p.w.timers.filter((t) => !t.cancelled)).toHaveLength(1);
    p.timer.fn();
    expect(p.client.capabilities().signing).toEqual({ ok: false, reason: 'runtime.updateDelayed' });
    expect(p.changes).toHaveBeenLastCalledWith(394, expect.objectContaining({ signing: { ok: false, reason: 'runtime.updateDelayed' } }));
    expect(p.client.state()).toBe('connected'); expect(p.api.disconnected).toBe(false);
    p.timer.fn(); expect(p.changes).toHaveBeenCalledTimes(2);
    p.installed(394); expect(p.client.capabilities().signing).toEqual({ ok: true });
    await p.client.close();
  });
  test('metadata arriving after the deadline is still checked and can be unsupported', async () => {
    const p = await pending(); p.timer.fn(); p.api.registry = {}; p.installed(394);
    expect(p.client.capabilities().signing).toEqual({ ok: false, reason: 'runtime.approvalsUnavailable' });
    await p.client.close();
  });
  test.each(['ready', 'disconnect', 'close'] as const)('%s cancels the deadline and ignores its queued callback', async (how) => {
    const p = await pending();
    if (how === 'ready') p.installed(394);
    else if (how === 'disconnect') p.api.fire('disconnected');
    else await p.client.close();
    expect(p.timer.cancelled).toBe(true);
    const before = p.client.capabilities(), count = p.changes.mock.calls.length;
    p.timer.fn(); expect(p.client.capabilities()).toBe(before); expect(p.changes).toHaveBeenCalledTimes(count);
    await p.client.close();
  });
  test('a newer announced upgrade gets its own deadline and stale callbacks cannot replace it', async () => {
    const p = await pending(); p.announce(395);
    expect(p.timer.cancelled).toBe(true);
    const current = p.w.timers.find((t) => !t.cancelled)!;
    p.timer.fn(); expect(p.client.capabilities()).toMatchObject({ specVersion: 395, signing: { ok: false, reason: 'runtime.checking' } });
    p.installed(394); expect(p.client.capabilities().signing.ok).toBe(false);
    current.fn(); expect(p.client.capabilities().signing).toEqual({ ok: false, reason: 'runtime.updateDelayed' });
    p.installed(395); expect(p.client.capabilities().signing.ok).toBe(true);
    await p.client.close();
  });
  test('a queued version notification after disconnect cannot restart the expired connection checks', async () => {
    const p = await pending(); p.api.fire('disconnected');
    const caps = p.client.capabilities(), count = p.changes.mock.calls.length;
    p.announce(395);
    expect(p.client.capabilities()).toBe(caps); expect(p.changes).toHaveBeenCalledTimes(count);
    expect(p.w.timers.filter((t) => !t.cancelled && t.ms === 30_000)).toHaveLength(0);
    await p.client.close();
  });
  test('reconnecting replaces the old deadline and recovers with the new endpoint metadata', async () => {
    const p = await pending(), next = fakeApi('wss://a', { spec: 394 });
    p.w.deps.createApi = async () => next;
    p.api.fire('disconnected'); await p.w.runTimers();
    p.timer.fn();
    expect(p.client.capabilities()).toMatchObject({ specVersion: 394, signing: { ok: true } });
    await p.client.close();
  });
});


test('a failed initial runtime subscription cancels a recovery deadline armed by its first notification', async () => {
  const api = fakeApi('wss://a'), w = world({}, { createApi: async () => api });
  api.rpc.state.subscribeRuntimeVersion = async (cb) => {
    cb({ specVersion: { toString: () => '394' } });
    throw new Error('subscription failed');
  };
  await expect(connectPolkadex(net(['wss://a']), w.deps)).rejects.toThrow('subscription failed');
  expect(w.timers.every((t) => t.cancelled)).toBe(true);
  w.timers.forEach((t) => t.fn());
  expect(api.disconnected).toBe(true);
});
