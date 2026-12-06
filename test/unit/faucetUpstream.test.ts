import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import worker from '../../worker/index.ts';
import { readFileSync } from 'node:fs';

// The faucet upstream base URL is a non-secret var of the testnet Worker
// (wrangler.jsonc env.testnet.vars.FAUCET_API), validated where it is used.
const host = 'https://swap-testnet.polkadex.ee';
const address = 'eskp2V5rTkRXGpBBV35ue1Dzbtu8QG2riA3FsfycBLfbwxd89';
const good = 'https://faucet-testnet.polkadex.ee/faucet/v1';
const hash = '0x' + 'ab'.repeat(32);
const statusBody = {tusdt_asset: 777001, drip: {pdex: 10, tusdt: 100}, limits: {per_address_24h: 1, per_ip_24h: 20, per_day: 200}};
const bindings = (extra: Record<string, unknown> = {}) => ({FAUCET_API: good, FAUCET_API_KEY: 'fixture', FAUCET_AUTH_HEADER: 'X-Faucet-Key', FAUCET_LIMIT: {limit: vi.fn(async () => ({success: true}))}, ...extra});
const get = () => new Request(host + '/api/faucet', {method: 'GET'});
const post = (origin = host) => new Request(origin + '/api/faucet', {method: 'POST', headers: {origin, 'CF-Connecting-IP': '192.0.2.1', 'X-Faucet-Address': address}});
const lines = (warn: ReturnType<typeof vi.spyOn>): Array<Record<string, unknown>> => (warn.mock.calls as unknown[][]).map(c => String(c[0])).filter((l: string) => l.startsWith('faucet ')).map((l: string) => JSON.parse(l.slice(7)));
let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

test('status and drip both call the configured base, not a built-in host', async () => {
  const send = vi.fn(async (u: string) => u.endsWith('/status') ? Response.json(statusBody) : Response.json({ok: true, tx_hash: hash}));
  vi.stubGlobal('fetch', send);
  const base = 'https://faucet-other.polkadex.ee/faucet/v1';
  expect((await worker.fetch(get(), bindings({FAUCET_API: base}))).status).toBe(200);
  expect((await worker.fetch(post(), bindings({FAUCET_API: base}))).status).toBe(200);
  expect(send.mock.calls.map(c => c[0])).toEqual([base + '/status', base + '/drip']);
});

test.each([
  ['missing', undefined], ['empty', ''], ['http', 'http://faucet-testnet.polkadex.ee/faucet/v1'],
  ['foreign host', 'https://faucet.example.com/faucet/v1'], ['suffix trick', 'https://polkadex.ee.evil.com/faucet/v1'],
  ['bare apex', 'https://polkadex.ee/faucet/v1'], ['lookalike', 'https://evilpolkadex.ee/faucet/v1'],
  ['credentials', ['https://', 'user', ':', 'pw', '@faucet-testnet.polkadex.ee/faucet/v1'].join('')], ['query', 'https://faucet-testnet.polkadex.ee/faucet/v1?a=1'],
  ['fragment', 'https://faucet-testnet.polkadex.ee/faucet/v1#x'], ['other path', 'https://faucet-testnet.polkadex.ee/other'],
  ['trailing slash', 'https://faucet-testnet.polkadex.ee/faucet/v1/'], ['custom port', 'https://faucet-testnet.polkadex.ee:8443/faucet/v1'],
  ['not a url', 'faucet'],
])('an unusable FAUCET_API (%s) fails closed with the var name only and sends nothing', async (_name, value) => {
  const send = vi.fn(); vi.stubGlobal('fetch', send);
  const b = bindings({FAUCET_API: value});
  const status = await worker.fetch(get(), b);
  expect(status.status).toBe(503);
  expect(lines(warn).at(-1)).toMatchObject({reason: 'status_not_configured'});
  warn.mockClear();
  expect((await worker.fetch(post(), b)).status).toBe(503);
  const entry = lines(warn).at(-1);
  expect(entry).toMatchObject({reason: 'drip_not_configured'});
  expect(JSON.stringify(entry)).toContain('FAUCET_API');
  if (value) expect(JSON.stringify(lines(warn))).not.toContain(value);
  expect(b.FAUCET_LIMIT.limit).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

test('mainnet has no faucet: the route answers 404 and nothing is fetched', async () => {
  const send = vi.fn(); vi.stubGlobal('fetch', send);
  for (const method of ['GET', 'POST']) {
    const r = await worker.fetch(new Request('https://swap.polkadex.ee/api/faucet', {method, headers: {origin: 'https://swap.polkadex.ee'}}), bindings());
    expect(r.status).toBe(404);
  }
  expect(send).not.toHaveBeenCalled();
});

const config = () => JSON.parse(readFileSync('wrangler.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, ''));
test('wrangler.jsonc: the testnet var is the proxied faucet host and mainnet has none', () => {
  expect(config().env.testnet.vars).toEqual({FAUCET_API: good});
  expect(config().env.mainnet.vars).toBeUndefined();
  expect(config().vars).toBeUndefined();
  expect(readFileSync('worker/index.ts', 'utf8')).not.toMatch(/polkadex\.ee\/faucet/);
});
