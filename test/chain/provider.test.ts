// The real WsProvider against local sockets. With autoConnect off the library
// never dials and its isReady promise never settles, so connect() has to be
// called by us: these tests use real sockets (a ws server, a closed port, a
// server that accepts and never answers) to prove the dial, the timeout, the
// clean disconnect and the failover that depends on them.

import { afterEach, describe, expect, test } from 'vitest';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { WebSocketServer } from 'ws';
import { WsProvider } from '@polkadot/api';
import {
  PROVIDER_TIMEOUT, connectOnce, defaultCreateApi, openProvider,
  type ApiLike, type ClientDeps,
} from '../../src/chain/client.ts';
import { TESTNET, type PolkadexNetworkConfig } from '../../src/config/networks.ts';

const GENESIS = TESTNET.genesisHash as string;
const closers: Array<() => void | Promise<void>> = [];
afterEach(async () => { while (closers.length) await closers.pop()!(); });

async function wsServer(): Promise<{ url: string; connections: () => number }> {
  let connections = 0;
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  server.on('connection', () => { connections += 1; });
  await new Promise<void>((r) => server.on('listening', r));
  closers.push(() => server.close());
  const port = (server.address() as AddressInfo).port;
  return { url: `ws://127.0.0.1:${port}`, connections: () => connections };
}

/** Accepts TCP and never answers the websocket upgrade. */
async function silentServer(): Promise<{ url: string; accepted: () => number }> {
  let accepted = 0;
  const sockets: Socket[] = [];
  const server: Server = createServer((s) => {
    accepted += 1;
    sockets.push(s);
    s.on('error', () => {});
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  closers.push(() => { for (const s of sockets) s.destroy(); server.close(); });
  const port = (server.address() as AddressInfo).port;
  return { url: `ws://127.0.0.1:${port}`, accepted: () => accepted };
}

async function deadUrl(): Promise<string> {
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>((r) => server.close(() => r()));
  return `ws://127.0.0.1:${port}`;
}

const fakeApiOver = (url: string): ApiLike => ({
  genesisHash: { toHex: () => GENESIS },
  runtimeVersion: { specVersion: { toString: () => '393' } },
  registry: {}, tx: {}, query: {}, call: {},
  rpc: { state: { subscribeRuntimeVersion: async () => () => {} } },
  on: () => undefined,
  disconnect: async () => { void url; },
});

describe('openProvider dials a provider whose autoConnect is off', () => {
  test('connects to a live websocket server (the old code never dialled)', async () => {
    const s = await wsServer();
    const provider = new WsProvider(s.url, 0);
    closers.push(() => provider.disconnect());
    await openProvider(provider, 3000);
    expect(provider.isConnected).toBe(true);
    expect(s.connections()).toBe(1);
  });

  test('a refused port rejects fast with a plain error, not a hang and not a timeout', async () => {
    const provider = new WsProvider(await deadUrl(), 0);
    const e = await openProvider(provider, 5000).then(() => null, (x: unknown) => x as Error);
    expect(e).toBeInstanceOf(Error);
    expect(e!.name).not.toBe(PROVIDER_TIMEOUT);
    expect(provider.isConnected).toBe(false);
  });

  test('a server that never answers times out, and the provider is disconnected', async () => {
    const s = await silentServer();
    const provider = new WsProvider(s.url, 0);
    let disconnects = 0;
    const realDisconnect = provider.disconnect.bind(provider);
    provider.disconnect = async () => { disconnects += 1; await realDisconnect(); };
    const t0 = Date.now();
    const e = await openProvider(provider, 250).then(() => null, (x: unknown) => x as Error);
    expect(e?.name).toBe(PROVIDER_TIMEOUT);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(s.accepted()).toBe(1);
    expect(disconnects).toBe(1);
  });

  test('timers are called unbound (native-like) and cleared on success', async () => {
    const s = await wsServer();
    const provider = new WsProvider(s.url, 0);
    closers.push(() => provider.disconnect());
    const live = new Set<unknown>();
    const timers = {
      setTimeout(this: unknown, fn: () => void, ms: number) {
        if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
        const h = globalThis.setTimeout(fn, ms); live.add(h); return h;
      },
      clearTimeout(this: unknown, h: unknown) {
        if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
        live.delete(h); globalThis.clearTimeout(h as ReturnType<typeof globalThis.setTimeout>);
      },
    };
    await openProvider(provider, 3000, timers);
    expect(live.size).toBe(0);
  });
});

describe('failover over real sockets', () => {
  test('a silent first endpoint times out and the next endpoint is used', async () => {
    const silent = await silentServer();
    const good = await wsServer();
    const opened: WsProvider[] = [];
    const deps: ClientDeps = {
      createApi: async (url) => {
        const p = new WsProvider(url, 0);
        opened.push(p);
        await openProvider(p, 250);
        return fakeApiOver(url);
      },
      setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
      clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof globalThis.setTimeout>),
      random: () => 0.5,
      connectTimeoutMs: 5000,
    };
    const net: PolkadexNetworkConfig = TESTNET;
    const r = await connectOnce(net, deps, [silent.url, good.url]);
    closers.push(() => Promise.all(opened.map((p) => p.disconnect())).then(() => undefined));
    expect(r.url).toBe(good.url);
    expect(r.attempts.map((a) => a.result)).toEqual(['timeout', 'ok']);
    // (Node's built-in WebSocket may redial once on an abort; browsers do not.)
    expect(silent.accepted()).toBeGreaterThanOrEqual(1);
    expect(opened[0]!.isConnected).toBe(false);
    expect(good.connections()).toBe(1);
  });

  test('a refused first endpoint is an error attempt and failover continues', async () => {
    const dead = await deadUrl();
    const good = await wsServer();
    const opened: WsProvider[] = [];
    const deps: ClientDeps = {
      createApi: async (url) => {
        const p = new WsProvider(url, 0);
        opened.push(p);
        await openProvider(p, 2000);
        return fakeApiOver(url);
      },
      setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
      clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof globalThis.setTimeout>),
      random: () => 0.5,
    };
    const r = await connectOnce(TESTNET, deps, [dead, good.url]);
    closers.push(() => Promise.all(opened.map((p) => p.disconnect())).then(() => undefined));
    expect(r.attempts.map((a) => a.result)).toEqual(['error', 'ok']);
    expect(r.url).toBe(good.url);
  });
});

describe('defaultCreateApi', () => {
  test('dials the endpoint before building the api (fails on the old code: isReady never settled)', async () => {
    const s = await wsServer();
    const seen: boolean[] = [];
    const api = await defaultCreateApi(s.url, {
      timeoutMs: 3000,
      finish: async (p) => { seen.push((p as unknown as WsProvider).isConnected); return fakeApiOver(s.url); },
    });
    expect(seen).toEqual([true]);
    expect(api.genesisHash.toHex()).toBe(GENESIS);
    expect(s.connections()).toBe(1);
  });

  test('a silent endpoint rejects with the timeout error instead of hanging', async () => {
    const s = await silentServer();
    const e = await defaultCreateApi(s.url, { timeoutMs: 250, finish: async () => fakeApiOver(s.url) }).then(() => null, (x: unknown) => x as Error);
    expect(e?.name).toBe(PROVIDER_TIMEOUT);
    expect(s.accepted()).toBe(1);
  });
});
