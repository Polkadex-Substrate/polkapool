// Connection, failover, genesis check, runtime watch: all with fakes. The
// timers are "native-like": they throw "Illegal invocation" when called with
// a foreign `this`, exactly as browsers do (explorer native-unbound lesson).

import { describe, expect, test } from 'vitest';
import { connectOnce, connectPolkadex, ConnectError, browserDeps, type ApiLike, type ClientDeps } from '../../src/chain/client.ts';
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
  fire(event: 'disconnected'): void;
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
    registry: { signedExtensions: [] },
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

describe('connectOnce: failover and genesis check (FR-G1)', () => {
  test('disconnects an API that becomes ready after its attempt has expired', async () => {
    const late = fakeApi('wss://slow');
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
    expect(computeCapabilities(surface(), TESTNET, 'ok')).toEqual({ specVersion: 393, swap: { ok: true }, pool: { ok: true }, hftSend: { ok: true }, batchAll: { ok: true }, assetFeeExtension: 'ok' });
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

describe('startup metadata bound (live requests keep the library timeout)', () => {
  test('only versioned metadata calls are cut short, only until release, and their timers are cleared', async () => {
    const { boundStartupMetadata } = await import('../../src/chain/client.ts');
    const pending: Array<{ method: string; params: unknown[]; resolve: (v: unknown) => void }> = [];
    const provider = {
      send(method: string, params: unknown[]): Promise<unknown> {
        return new Promise((resolve) => { pending.push({ method, params, resolve }); });
      },
    };
    const originalSend = provider.send;
    const timers: Array<{ fn: () => void; ms: number; cleared: boolean }> = [];
    const release = boundStartupMetadata(provider, 10_000, {
      setTimeout: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
      clearTimeout: (h) => { (h as { cleared: boolean }).cleared = true; },
    });
    const versioned = provider.send('state_call', ['Metadata_metadata_at_version', '0x10000000']).then(() => 'ok', (e: Error) => e.message);
    const submitted = provider.send('author_submitAndWatchExtrinsic', ['0x00']);
    const otherCall = provider.send('state_call', ['AssetConversionApi_quote_price_exact_tokens_for_tokens', '0x']);
    expect(timers.map((t) => t.ms)).toEqual([10_000]);
    timers[0]!.fn();
    expect(await versioned).toMatch(/did not answer within 10000 ms/);
    const answered = provider.send('state_call', ['Metadata_metadata_versions', '0x']);
    pending.at(-1)!.resolve('0x04');
    expect(await answered).toBe('0x04');
    expect(timers[1]!.cleared).toBe(true);
    release();
    expect(provider.send).toBe(originalSend);
    void provider.send('state_call', ['Metadata_metadata_at_version', '0x10000000']);
    expect(timers).toHaveLength(2);
    void submitted; void otherCall;
  });
  test('a provider without send is left alone', async () => {
    const { boundStartupMetadata } = await import('../../src/chain/client.ts');
    expect(() => boundStartupMetadata({}, 10)()).not.toThrow();
  });
});
