// The testnet faucet is called from the browser, straight at the faucet host
// (DECISIONS 278, issue 158). The decisions (status shape, drip answer) are
// pure functions; the glue is tested with only fetch faked. Nothing but the
// address is ever sent: no key, no cookie, no referrer, no extra header.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { DRIP_TIMEOUT_MS, STATUS_TIMEOUT_MS, dripOutcome, parseStatus, readFaucetStatus, requestDrip } from '../../src/features/faucet/faucetApi.ts';
import { TESTNET } from '../../src/config/networks.ts';

const base = TESTNET.faucetUrl!;
const address = 'eskp2V5rTkRXGpBBV35ue1Dzbtu8QG2riA3FsfycBLfbwxd89';
const hash = '0x' + 'ab'.repeat(32);
const live = { faucet: 'esx', pdex: 2000.0, tusdt: 2000.0, tusdt_asset: 777001, drip: { pdex: 10, tusdt: 100 },
  limits: { per_address_24h: 1, per_ip_24h: 20, per_day: 200 }, drips_last_24h: 0, low: false };
const stats = { pdex: 10, tusdt: 100, assetId: 777001, perAddress: 1, perIp: 20, total: 200 };
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('parseStatus: the status shape the Worker checked', () => {
  test('the live answer gives the six numbers', () => {
    expect(parseStatus(JSON.stringify(live))).toEqual(stats);
  });
  test.each([
    ['no body', null], ['not JSON', '<html>challenge</html>'], ['null', 'null'], ['a number', '7'], ['an array', '[]'],
    ['no drip', JSON.stringify({ ...live, drip: undefined })], ['drip is a string', JSON.stringify({ ...live, drip: 'x' })],
    ['no limits', JSON.stringify({ ...live, limits: null })],
    ['a zero amount', JSON.stringify({ ...live, drip: { pdex: 0, tusdt: 100 } })],
    ['a negative limit', JSON.stringify({ ...live, limits: { ...live.limits, per_day: -1 } })],
    ['a number as text', JSON.stringify({ ...live, tusdt_asset: '777001' })],
    ['no asset', JSON.stringify({ ...live, tusdt_asset: undefined })],
  ])('%s is no status', (_name, text) => {
    expect(parseStatus(text)).toBeNull();
  });
});

describe('dripOutcome: the answer of POST {base}/drip', () => {
  test.each([
    [{ ok: true, tx_hash: hash }, hash], [{ txHash: hash }, hash], [{ tx: hash.toUpperCase().replace('0X', '0x') }, hash.toUpperCase().replace('0X', '0x')],
    [{ ok: true }, null], [{ success: true, tx_hash: 'pending' }, null],
    // The live testnet faucet's answer (issue #158, 10 Dec 2026): the extrinsic hash, the block hash and the amounts.
    [{ extrinsic: hash, block: `0x${'cd'.repeat(32)}`, pdex: 10, tusdt: 100 }, hash],
  ])('a 200 with a receipt is sent: %j', (body, expected) => {
    expect(dripOutcome(200, null, JSON.stringify(body))).toEqual({ kind: 'sent', hash: expected });
  });
  test.each([
    ['not JSON', 'ok'], ['no body', null], ['null', 'null'], ['an error', JSON.stringify({ error: 'empty', tx_hash: hash })],
    ['ok false', JSON.stringify({ ok: false, tx_hash: hash })], ['success false', JSON.stringify({ success: false, tx_hash: hash })],
    ['no receipt', JSON.stringify({ queued: 1 })], ['a bad hash', JSON.stringify({ tx_hash: '0x12' })],
  ])('a 200 that is %s cannot be confirmed', (_name, text) => {
    expect(dripOutcome(200, null, text)).toEqual({ kind: 'uncertain' });
  });
  test('429 is the limit, with the seconds to wait when the server names them', () => {
    expect(dripOutcome(429, '60', null)).toEqual({ kind: 'limited', seconds: '60' });
    expect(dripOutcome(429, null, null)).toEqual({ kind: 'limited', seconds: null });
    expect(dripOutcome(429, 'Wed, 21 Oct 2026 07:28:00 GMT', null)).toEqual({ kind: 'limited', seconds: null });
    expect(dripOutcome(429, '123456789', null)).toEqual({ kind: 'limited', seconds: null });
  });
  test('400 is a refused address', () => {
    expect(dripOutcome(400, null, JSON.stringify({ error: 'bad address' }))).toEqual({ kind: 'invalid' });
  });
  test.each([401, 403, 404, 500, 502, 503, 504, 0])('any other status (%i) cannot be confirmed', (status) => {
    expect(dripOutcome(status, null, JSON.stringify({ ok: true, tx_hash: hash }))).toEqual({ kind: 'uncertain' });
  });
});

describe('the requests themselves', () => {
  test('status: one GET of {base}/status, cross-origin, no credentials, no cache, no referrer, no headers', async () => {
    const send = vi.fn(async (_url: string, _init: RequestInit) => Response.json(live));
    vi.stubGlobal('fetch', send);
    expect(await readFaucetStatus(base)).toEqual(stats);
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0]!;
    expect(url).toBe('https://faucet-testnet.polkadex.ee/faucet/v1/status');
    expect(init).toEqual({ method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', signal: expect.any(AbortSignal) });
  });
  test('drip: one POST of {base}/drip whose only content is the address as JSON', async () => {
    const send = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ ok: true, tx_hash: hash }));
    vi.stubGlobal('fetch', send);
    expect(await requestDrip(base, address)).toEqual({ kind: 'sent', hash });
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0]!;
    expect(url).toBe('https://faucet-testnet.polkadex.ee/faucet/v1/drip');
    expect(init).toEqual({ method: 'POST', mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address }), signal: expect.any(AbortSignal) });
    expect(JSON.parse(String(init.body))).toEqual({ address });
  });
  test('drip: the Retry-After of a 429 reaches the outcome', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 429, headers: { 'Retry-After': '30' } })));
    expect(await requestDrip(base, address)).toEqual({ kind: 'limited', seconds: '30' });
  });
  test('status: an HTTP error, a network or CORS failure and a body that cannot be read are all no status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(live, { status: 503 })));
    expect(await readFaucetStatus(base)).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    expect(await readFaucetStatus(base)).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200, ok: true, headers: new Headers(), text: async () => { throw new Error('reset'); } })));
    expect(await readFaucetStatus(base)).toBeNull();
  });
  test('drip: a network or CORS failure, and a 200 whose body cannot be read, cannot be confirmed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    expect(await requestDrip(base, address)).toEqual({ kind: 'uncertain' });
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200, ok: true, headers: new Headers(), text: async () => { throw new Error('reset'); } })));
    expect(await requestDrip(base, address)).toEqual({ kind: 'uncertain' });
  });
  // A request that never answers is aborted at its limit: 8 s for the status, 30 s for the drip.
  const hanging = (seen: AbortSignal[]) => vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
    seen.push(init.signal!);
    init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  }));
  test.each([
    ['status', STATUS_TIMEOUT_MS, 8000, () => readFaucetStatus(base), null],
    ['drip', DRIP_TIMEOUT_MS, 30000, () => requestDrip(base, address), { kind: 'uncertain' }],
  ] as const)('%s: a request with no answer is aborted after its limit', async (_name, limit, ms, call, expected) => {
    expect(limit).toBe(ms);
    vi.useFakeTimers();
    const seen: AbortSignal[] = [];
    vi.stubGlobal('fetch', hanging(seen));
    const result = call();
    await vi.advanceTimersByTimeAsync(ms - 1);
    expect(seen[0]!.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(seen[0]!.aborted).toBe(true);
    expect(await result).toEqual(expected);
  });
  test('a body that never ends is aborted by the same limit', async () => {
    vi.useFakeTimers();
    let signal!: AbortSignal;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      signal = init.signal!;
      return { status: 200, ok: true, headers: new Headers(), text: () => new Promise<string>((_r, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))) };
    }));
    const result = requestDrip(base, address);
    await vi.advanceTimersByTimeAsync(DRIP_TIMEOUT_MS);
    expect(await result).toEqual({ kind: 'uncertain' });
  });
  test('an answered request leaves no timer behind', async () => {
    vi.useFakeTimers();
    let signal!: AbortSignal;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => { signal = init.signal!; return Response.json(live); }));
    expect(await readFaucetStatus(base)).toEqual(stats);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(signal.aborted).toBe(false);
  });
});
