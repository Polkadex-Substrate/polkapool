// Cross-check plumbing (LLD 3.5a): the raw JSON-RPC client over a fake
// socket, the two endpoint readers, and one cross-check round with an honest
// endpoint, a lying one, a slow one and one on another network.

import { describe, expect, test } from 'vitest';
import { rawRpc, type SocketLike } from '../../src/chain/rawRpc.ts';
import { apiReader, rawReader, runCrossCheck, type EndpointReader } from '../../src/chain/crossCheck.ts';
import { encodeGetReservesArgs } from '../../src/core/encoding/runtimeApi.ts';
import { bytesToHex, concatBytes, encodeU128 } from '../../src/core/encoding/scale.ts';

const GENESIS = '0xc8e4ae0edf9fb6ce7432ea680038880d10ed34723e86f3982b1c6be911e35880';
const R: [bigint, bigint] = [2_227_222_222_222_222n, 399_110_075n];
const TUSDT = { WithId: '777001' } as const;
const reservesHex = (r: [bigint, bigint] | null): string => (r ? bytesToHex(concatBytes(Uint8Array.of(1), encodeU128(r[0]), encodeU128(r[1]))) : '0x00');

/** Timers that never fire on their own; `fire()` runs the pending ones (a timeout). */
function manualTimers() {
  const pending = new Map<number, () => void>();
  let id = 0;
  return {
    setTimeout: (fn: () => void) => { pending.set(++id, fn); return id; },
    clearTimeout: (h: unknown) => { pending.delete(h as number); },
    fire: () => { const fns = [...pending.values()]; pending.clear(); fns.forEach((f) => f()); },
    count: () => pending.size,
  };
}

type Handler = (method: string, params: unknown[]) => unknown;

function fakeSocket(handler: Handler, o: { failOpen?: boolean; neverOpen?: boolean; throwOnSend?: boolean; closeAfterOpen?: boolean } = {}) {
  const sent: string[] = [];
  const listeners: Record<string, Array<(ev: { data?: unknown }) => void>> = {};
  const fire = (type: string, ev: { data?: unknown } = {}) => (listeners[type] ?? []).forEach((cb) => cb(ev));
  const sock: SocketLike & { closed: boolean } = {
    readyState: 0,
    closed: false,
    addEventListener: (type, cb) => { (listeners[type] ??= []).push(cb); },
    send(data) {
      if (o.throwOnSend) throw new Error('socket gone');
      sent.push(data);
      const msg = JSON.parse(data) as { id: number; method: string; params: unknown[] };
      queueMicrotask(() => {
        let result: unknown;
        try { result = handler(msg.method, msg.params); } catch (e) { fire('message', { data: JSON.stringify({ id: msg.id, error: { message: (e as Error).message } }) }); return; }
        if (result === 'NO_ANSWER') return;
        fire('message', { data: 'not json' });
        fire('message', { data: JSON.stringify({ id: 'x' }) });
        fire('message', { data: JSON.stringify({ id: 9999, result: 1 }) });
        fire('message', { data: JSON.stringify({ id: msg.id, result }) });
      });
    },
    close() { this.closed = true; },
  };
  queueMicrotask(() => {
    if (o.neverOpen) return;
    if (o.failOpen) fire('error'); else fire('open');
    if (o.closeAfterOpen) fire('close');
  });
  return { sock, sent };
}

const chainHandler = (o: { finalized?: number; hashAt?: (n: number) => string; reserves?: [bigint, bigint] | null; genesis?: string } = {}): Handler => (method, params) => {
  switch (method) {
    case 'chain_getBlockHash': return params[0] === 0 ? (o.genesis ?? GENESIS) : (o.hashAt ?? ((n: number) => `0x${n.toString(16).padStart(64, '0')}`))(params[0] as number);
    case 'chain_getFinalizedHead': return '0xfin';
    case 'chain_getHeader': return { number: `0x${(o.finalized ?? 100).toString(16)}` };
    case 'state_call': return reservesHex(o.reserves === undefined ? R : o.reserves);
    default: throw new Error(`unexpected ${method}`);
  }
};

describe('raw JSON-RPC client', () => {
  test('calls, ignores noise, maps errors, closes', async () => {
    const t = manualTimers();
    const { sock, sent } = fakeSocket((m) => { if (m === 'bad') throw new Error('nope'); return 42; });
    const rpc = rawRpc('wss://x', { socket: () => sock, ...t });
    await expect(rpc.call('ok', [1])).resolves.toBe(42);
    await expect(rpc.call('bad')).rejects.toThrow('bad: nope');
    expect(JSON.parse(sent[0]!)).toMatchObject({ jsonrpc: '2.0', method: 'ok', params: [1] });
    rpc.close();
    expect(sock.closed).toBe(true);
    await expect(rpc.call('ok')).rejects.toThrow('client closed');
  });
  test('no answer within the time limit; open timeout; open error; close; send failure; factory throw', async () => {
    const t = manualTimers();
    const silent = rawRpc('wss://x', { socket: () => fakeSocket(() => 'NO_ANSWER').sock, ...t, timeoutMs: 5 });
    const p = silent.call('m');
    await new Promise((r) => setTimeout(r, 0));
    t.fire();
    await expect(p).rejects.toThrow('m: no answer within 5 ms');

    const t2 = manualTimers();
    const never = rawRpc('wss://x', { socket: () => fakeSocket(() => 1, { neverOpen: true }).sock, ...t2 });
    const p2 = never.call('m');
    t2.fire();
    await expect(p2).rejects.toThrow('no connection');

    await expect(rawRpc('wss://x', { socket: () => fakeSocket(() => 1, { failOpen: true }).sock, ...manualTimers() }).call('m')).rejects.toThrow('connection error');
    const closing = rawRpc('wss://x', { socket: () => fakeSocket(() => 'NO_ANSWER', { closeAfterOpen: true }).sock, ...manualTimers() });
    await expect(closing.call('m')).rejects.toThrow();
    await expect(rawRpc('wss://x', { socket: () => fakeSocket(() => 1, { throwOnSend: true }).sock, ...manualTimers() }).call('m')).rejects.toThrow('send failed');
    await expect(rawRpc('wss://x', { socket: () => { throw new Error('blocked by CSP'); }, ...manualTimers() }).call('m')).rejects.toThrow('could not open wss://x: blocked by CSP');
    const r = rawRpc('wss://x', { socket: () => { throw 'str'; }, ...manualTimers() });
    await expect(r.call('m')).rejects.toThrow('str');
    r.close();
  });
  test('pending calls fail when the socket closes', async () => {
    const t = manualTimers();
    const s = fakeSocket(() => 'NO_ANSWER');
    const rpc = rawRpc('wss://x', { socket: () => s.sock, ...t });
    const p = rpc.call('m');
    await new Promise((r) => setTimeout(r, 0));
    rpc.close();
    await expect(p).rejects.toThrow('client closed');
  });
});

describe('endpoint readers', () => {
  test('raw reader: genesis, finalized number, hash, reserves in pool order, no pool', async () => {
    const t = manualTimers();
    const calls: unknown[][] = [];
    const h = chainHandler({ finalized: 0x10 });
    const rpc = rawRpc('wss://v', { socket: () => fakeSocket((m, p) => { calls.push([m, p]); return h(m, p); }).sock, ...t });
    const r = rawReader(rpc, 'Native', TUSDT);
    expect(r.endpoint).toBe('wss://v');
    expect(await r.genesis()).toBe(GENESIS);
    expect(await r.finalizedNumber()).toBe(16);
    expect(await r.blockHash(16)).toMatch(/^0x0+10$/);
    expect(await r.reserves('0xh')).toEqual(R);
    expect(calls.find(([m]) => m === 'state_call')?.[1]).toEqual(['AssetConversionApi_get_reserves', encodeGetReservesArgs('Native', TUSDT), '0xh']);
    const none = rawReader(rawRpc('wss://v', { socket: () => fakeSocket(chainHandler({ reserves: null })).sock, ...t }), 'Native', TUSDT);
    expect(await none.reserves('0xh')).toBe('none');
    const bad = rawReader(rawRpc('wss://v', { socket: () => fakeSocket((m) => (m === 'chain_getHeader' ? { number: 'zz' } : '0xfin')).sock, ...t }), 'Native', TUSDT);
    await expect(bad.finalizedNumber()).rejects.toThrow('bad header number');
  });
  test('api reader over polkadot.js shapes', async () => {
    const c = (v: unknown) => ({ toString: () => String(v), toHex: () => String(v) });
    const some = (v: unknown) => ({ isNone: false, unwrap: () => v });
    const api = {
      genesisHash: { toHex: () => GENESIS },
      rpc: { chain: { getFinalizedHead: async () => '0xf', getHeader: async () => ({ number: c(12) }), getBlockHash: async (n: number) => c(`0xh${n}`) } },
      at: async () => ({ call: { assetConversionApi: { getReserves: async () => some([c(R[0]), c(R[1])]) } } }),
    };
    const r = apiReader(api, 'wss://ours', 'Native', TUSDT);
    expect(await r.genesis()).toBe(GENESIS);
    expect(await r.finalizedNumber()).toBe(12);
    expect(await r.blockHash(12)).toBe('0xh12');
    expect(await r.reserves('0xh12')).toEqual(R);
    const apiNone = { ...api, at: async () => ({ call: { assetConversionApi: { getReserves: async () => ({ isNone: true }) } } }) };
    expect(await apiReader(apiNone, 'e', 'Native', TUSDT).reserves('0x')).toBe('none');
  });
});

function reader(endpoint: string, o: { genesis?: string; finalized?: number | 'hang' | 'throw'; hash?: string | 'hang'; reserves?: [bigint, bigint] | 'none' | 'hang' } = {}): EndpointReader {
  const hang = new Promise<never>(() => {});
  return {
    endpoint,
    genesis: async () => o.genesis ?? GENESIS,
    finalizedNumber: () => (o.finalized === 'hang' ? hang : o.finalized === 'throw' ? Promise.reject(new Error('x')) : Promise.resolve(o.finalized ?? 100)),
    blockHash: (n) => (o.hash === 'hang' ? hang : Promise.resolve(o.hash ?? `0xH${n}`)),
    reserves: () => (o.reserves === 'hang' ? hang : Promise.resolve(o.reserves ?? R)),
  };
}

describe('one cross-check round', () => {
  const realTimers = { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>) };
  test('an honest independent endpoint behind ours: match at its finalized number', async () => {
    const run = await runCrossCheck(reader('ours', { finalized: 105 }), [reader('v1', { finalized: 101 })], GENESIS, realTimers, 50);
    expect(run).toMatchObject({ result: 'match', at: 101, agreeing: 1, reference: { number: 101, reserves: R }, excluded: [] });
  });
  test('a lying endpoint (one base unit) is a mismatch', async () => {
    const run = await runCrossCheck(reader('ours'), [reader('liar', { reserves: [R[0], R[1] - 1n] })], GENESIS, realTimers, 50);
    expect(run.result).toBe('mismatch');
  });
  test('no independent endpoint configured: single-source, reference from ours', async () => {
    const run = await runCrossCheck(reader('ours', { finalized: 7 }), [], GENESIS, realTimers, 50);
    expect(run).toMatchObject({ result: 'unavailable', at: 7, reference: { number: 7, reserves: R } });
  });
  test('slow and wrong-network endpoints are excluded, never agreement', async () => {
    const run = await runCrossCheck(reader('ours'), [
      reader('slow', { finalized: 'hang' }), reader('other', { genesis: '0xdead' }), reader('hashless', { hash: 'hang' }),
      reader('noreserves', { reserves: 'hang' }), reader('broken', { finalized: 'throw' }),
      { ...reader('nogenesis'), genesis: () => new Promise<string>(() => {}) },
    ], GENESIS, realTimers, 20);
    expect(run.result).toBe('unavailable');
    expect(run.excluded.map((e) => `${e.endpoint}:${e.why}`).sort()).toEqual(['broken:noAnswer', 'hashless:noAnswer', 'noreserves:noAnswer', 'nogenesis:noAnswer', 'other:wrongNetwork', 'slow:noAnswer'].sort());
  });
  test('ours not answering: unavailable with no reference', async () => {
    const run = await runCrossCheck(reader('ours', { finalized: 'throw' }), [reader('v1')], GENESIS, realTimers, 20);
    expect(run).toMatchObject({ result: 'unavailable', reference: null, at: null });
  });
  test('hash comparison ignores hex case', async () => {
    const run = await runCrossCheck(reader('ours', { hash: '0xABC' }), [reader('v1', { hash: '0xabc' })], GENESIS, realTimers, 50);
    expect(run.result).toBe('match');
  });
});
