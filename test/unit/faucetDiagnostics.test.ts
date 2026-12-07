import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import worker from '../../worker/index.ts';
import { readFileSync } from 'node:fs';

// Every non-success path of the faucet handler writes one structured line
// (Workers Logs) with a fixed reason code. The browser responses do not change
// (test/unit/faucetWorker.test.ts); these tests read the logs only.
const host = 'https://swap-testnet.polkadex.ee';
const address = 'eskp2V5rTkRXGpBBV35ue1Dzbtu8QG2riA3FsfycBLfbwxd89';
const ip = '192.0.2.77';
const key = 'sk-live-0123456789-VALUE';
const hash = '0x' + 'ab'.repeat(32);
const post = (overrides: Record<string, string> = {}, method = 'POST', origin = host) => new Request(origin + '/api/faucet', {
  method, headers: {origin, 'CF-Connecting-IP': ip, 'X-Faucet-Address': address, ...overrides},
});
const get = (headers: Record<string, string> = {}) => new Request(host + '/api/faucet', {method: 'GET', headers});
const api = 'https://faucet-testnet.polkadex.ee/faucet/v1';
const env = () => ({ FAUCET_API: api, FAUCET_API_KEY: key, FAUCET_AUTH_HEADER: 'X-API-Key', FAUCET_LIMIT: { limit: vi.fn(async () => ({success: true})) } });
const html = (body: string, status = 200) => new Response(body, {status, headers: {'content-type': 'text/html; charset=utf-8'}});
const json = (value: unknown, status = 200) => Response.json(value, {status});
const goodStatus = {tusdt_asset: 777001, drip: {pdex: 10, tusdt: 100}, limits: {per_address_24h: 1, per_ip_24h: 20, per_day: 200}};

let warn: ReturnType<typeof vi.spyOn>, log: ReturnType<typeof vi.spyOn>;
beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); log = vi.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const raw = () => [...warn.mock.calls, ...log.mock.calls].map(call => call.map(String).join(' '));
const entries = (): Array<Record<string, unknown>> => raw().filter(line => line.startsWith('faucet ')).map(line => JSON.parse(line.slice('faucet '.length)));
const only = () => { const all = entries(); expect(all).toHaveLength(1); return all[0]!; };
const answer = (value: Response | Error | string) => vi.stubGlobal('fetch', vi.fn(async () => { if (typeof value === 'string') throw value; if (value instanceof Error) throw value; return value; }));

const wranglerConfig = () => JSON.parse(readFileSync('wrangler.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, ''));
// What wrangler resolves for an environment: observability is inheritable, so an environment without its own key takes the top-level one.
const resolvedLogs = (config: any, env: string) => {
  const own = config.env[env].observability ?? config.observability ?? {};
  return {invocation: own.enabled === true && own.logs?.invocation_logs !== false, console: own.logs?.enabled === true};
};

test('testnet turns Workers observability logs on (it still keeps invocation logs)', () => {
  const config = wranglerConfig();
  expect(config.env.testnet.observability).toMatchObject({enabled: true});
  expect(resolvedLogs(config, 'testnet').invocation).toBe(true);
  expect(config.observability).toBeUndefined();
});

test('mainnet keeps only the Worker console lines: invocation logs off, console logs on, and nothing can turn invocation logs on', () => {
  const config = wranglerConfig();
  expect(config.env.mainnet.observability).toEqual({enabled: true, logs: {enabled: true, invocation_logs: false}});
  expect(resolvedLogs(config, 'mainnet')).toEqual({invocation: false, console: true});
  // a top-level setting would be inherited by an environment that lacks its own, so there must be none
  expect(config.observability).toBeUndefined();
  // the resolver is not fooled: each of these would put invocation logs on for mainnet
  for (const bad of [
    {env: {mainnet: {}}, observability: {enabled: true}},
    {env: {mainnet: {observability: {enabled: true}}}},
    {env: {mainnet: {observability: {enabled: true, logs: {enabled: true}}}}},
    {env: {mainnet: {observability: {enabled: true, logs: {enabled: true, invocation_logs: true}}}}},
  ]) expect(resolvedLogs(bad, 'mainnet').invocation).toBe(true);
});

test('status: an HTTP error names the code, the content type and, for a non-JSON body, 80 collapsed characters', async () => {
  answer(html('<html>\n  <head><title>Just a moment...</title></head>\n\n  <body>' + 'x'.repeat(200) + '</body></html>', 403));
  expect((await worker.fetch(get(), {FAUCET_API: api})).status).toBe(503);
  const line = only();
  expect(line).toMatchObject({reason: 'status_http_403', contentType: 'text/html; charset=utf-8'});
  expect(line.body).toBe(('<html> <head><title>Just a moment...</title></head> <body>' + 'x'.repeat(200)).slice(0, 80));
  expect(String(line.body)).toHaveLength(80);
});

test('status: an HTTP error with a JSON body logs no body, and a missing content type is named none', async () => {
  answer(json({detail: 'down'}, 500));
  await worker.fetch(get(), {FAUCET_API: api});
  const line = only();
  expect(line).toMatchObject({reason: 'status_http_500', contentType: 'application/json'});
  expect(line.body).toBeUndefined();
  warn.mockClear(); log.mockClear();
  answer(new Response(null, {status: 502}));
  await worker.fetch(get(), {FAUCET_API: api});
  expect(only()).toMatchObject({reason: 'status_http_502', contentType: 'none'});
});

test('status: a 200 that is not JSON (a challenge page) is status_not_json with the content type and start of the body', async () => {
  answer(html('  <!DOCTYPE html>\n<title>Attention Required</title>  '));
  expect((await worker.fetch(get(), {FAUCET_API: api})).status).toBe(503);
  expect(only()).toMatchObject({reason: 'status_not_json', contentType: 'text/html; charset=utf-8', body: '<!DOCTYPE html> <title>Attention Required</title>'});
});

test('status: JSON of the wrong shape or with unusable numbers is status_bad_shape', async () => {
  for (const bad of [{}, {...goodStatus, tusdt_asset: 0}, {...goodStatus, drip: null}]) {
    warn.mockClear(); log.mockClear();
    answer(json(bad));
    expect((await worker.fetch(get(), {FAUCET_API: api})).status).toBe(503);
    expect(only()).toMatchObject({reason: 'status_bad_shape', contentType: 'application/json'});
  }
});

test('status: a timeout, a refused redirect or network failure, and a non-Error rejection each have their own reason', async () => {
  answer(new DOMException('The operation timed out', 'TimeoutError'));
  await worker.fetch(get(), {FAUCET_API: api});
  expect(only()).toMatchObject({reason: 'status_timeout'});
  warn.mockClear(); log.mockClear();
  answer(new TypeError('unexpected redirect'));
  await worker.fetch(get(), {FAUCET_API: api});
  expect(only()).toMatchObject({reason: 'status_fetch_error', error: 'TypeError'});
  warn.mockClear(); log.mockClear();
  answer('boom');
  await worker.fetch(get(), {FAUCET_API: api});
  expect(only()).toMatchObject({reason: 'status_fetch_error', error: 'unknown'});
});

test('status: success and the existing browser answers write no failure line', async () => {
  answer(json(goodStatus));
  const r = await worker.fetch(get(), {FAUCET_API: api});
  expect(r.status).toBe(200);
  expect(entries()).toEqual([]);
});

test('drip: each missing or invalid binding is named, by name only', async () => {
  answer(json({ok: true}));
  const b = env();
  for (const [bindings, missing, invalid] of [
    [{}, ['FAUCET_LIMIT', 'FAUCET_API_KEY', 'FAUCET_AUTH_HEADER', 'FAUCET_API'], []],
    [{...b, FAUCET_API_KEY: undefined}, ['FAUCET_API_KEY'], []],
    [{...b, FAUCET_LIMIT: undefined}, ['FAUCET_LIMIT'], []],
    [{...b, FAUCET_AUTH_HEADER: ''}, ['FAUCET_AUTH_HEADER'], []],
    [{...b, FAUCET_AUTH_HEADER: 'Host'}, [], ['FAUCET_AUTH_HEADER']],
  ] as const) {
    warn.mockClear(); log.mockClear();
    expect((await worker.fetch(post(), bindings as never)).status).toBe(503);
    expect(only()).toMatchObject({reason: 'drip_not_configured', missing, invalid});
  }
});

test('drip: a request without a client IP, a bad origin, a bad address and a bad method are logged', async () => {
  answer(json({ok: true}));
  const b = env();
  for (const [req, reason] of [
    [post({'CF-Connecting-IP': ''}), 'drip_no_client_ip'],
    [post({origin: 'https://swap.polkadex.ee'}), 'drip_bad_origin'],
    [post({'X-Faucet-Address': '0x123'}), 'drip_bad_address'],
    [post({}, 'DELETE'), 'faucet_method_not_allowed'],
  ] as const) {
    warn.mockClear(); log.mockClear();
    await worker.fetch(req, b);
    expect(only()).toMatchObject({reason});
  }
  warn.mockClear(); log.mockClear();
  await worker.fetch(post({'X-Faucet-Address': '0x123456789'}), b);
  expect(only()).toMatchObject({reason: 'drip_bad_address', address: '0x1234'});
});

test('drip: a denied or failing rate limiter is logged', async () => {
  answer(json({ok: true}));
  const b = env();
  b.FAUCET_LIMIT.limit.mockResolvedValueOnce({success: false});
  expect((await worker.fetch(post(), b)).status).toBe(429);
  expect(only()).toMatchObject({reason: 'drip_rate_limited'});
  warn.mockClear(); log.mockClear();
  b.FAUCET_LIMIT.limit.mockRejectedValueOnce(new Error('down'));
  expect((await worker.fetch(post(), b)).status).toBe(503);
  expect(only()).toMatchObject({reason: 'drip_limiter_error', error: 'Error'});
});

test('drip: every upstream status has its own code, with the content type, the body start (non-JSON) and the first 6 address characters', async () => {
  for (const [status, code] of [[401, 401], [403, 403], [400, 400], [429, 429], [500, 500], [503, 503]] as const) {
    warn.mockClear(); log.mockClear();
    answer(html('<html>\n Denied  by\tbot rules</html>', status));
    await worker.fetch(post(), env());
    expect(only()).toMatchObject({reason: 'drip_upstream_' + code, contentType: 'text/html; charset=utf-8', body: '<html> Denied by bot rules</html>', address: address.slice(0, 6)});
  }
  warn.mockClear(); log.mockClear();
  answer(json({error: 'quota'}, 429));
  await worker.fetch(post(), env());
  const line = only();
  expect(line).toMatchObject({reason: 'drip_upstream_429', contentType: 'application/json'});
  expect(line.body).toBeUndefined();
});

test('drip: a body that is not JSON, or reports a failure, or holds no receipt is drip_bad_body', async () => {
  for (const response of [new Response('invalid'), json({error: 'failed'}), json({ok: false}), json({success: false}), json({})]) {
    warn.mockClear(); log.mockClear();
    answer(response);
    expect((await worker.fetch(post(), env())).status).toBe(502);
    expect(only()).toMatchObject({reason: 'drip_bad_body', address: address.slice(0, 6)});
  }
  warn.mockClear(); log.mockClear();
  answer(new Response('invalid'));
  await worker.fetch(post(), env());
  expect(only()).toMatchObject({contentType: 'text/plain;charset=UTF-8', body: 'invalid'});
});

test('drip: a timeout and a network failure are logged apart, and a payout that succeeds logs no failure', async () => {
  answer(new DOMException('aborted', 'TimeoutError'));
  await worker.fetch(post(), env());
  expect(only()).toMatchObject({reason: 'drip_timeout'});
  warn.mockClear(); log.mockClear();
  answer(new TypeError('fetch failed'));
  await worker.fetch(post(), env());
  expect(only()).toMatchObject({reason: 'drip_fetch_error', error: 'TypeError'});
  warn.mockClear(); log.mockClear();
  answer(json({ok: true, tx_hash: hash}));
  expect((await worker.fetch(post(), env())).status).toBe(200);
  expect(entries()).toEqual([]);
});

test('no log line ever holds the key, the header value, the visitor IP or the full address, even when the upstream echoes them', async () => {
  const echo = `<html>key ${key} ip ${ip} address ${address} header X-API-Key</html>`;
  const visit = () => get({'CF-Connecting-IP': ip, 'X-Faucet-Address': address});
  const scenarios: Array<[() => Request, Response | Error, object?]> = [
    [visit, html(echo, 403)], [visit, html(echo)], [visit, json({...goodStatus, tusdt_asset: 0})], [visit, new TypeError(echo)],
    [post, html(echo, 401)], [post, html(echo, 500)], [post, html(echo)], [post, new TypeError(echo)],
    [() => post({'X-Faucet-Address': address + 'x'}), json({})],
    [post, json({})], [() => post({}, 'DELETE'), json({})], [() => post({origin: 'https://swap.polkadex.ee'}), json({})],
  ];
  for (const [make, response, bindings] of scenarios) {
    answer(response);
    await worker.fetch(make(), (bindings ?? env()) as never);
  }
  const lost = {...env(), FAUCET_API_KEY: undefined};
  await worker.fetch(post(), lost as never);
  const limited = env(); limited.FAUCET_LIMIT.limit.mockResolvedValueOnce({success: false});
  await worker.fetch(post(), limited);
  const dead = env(); dead.FAUCET_LIMIT.limit.mockRejectedValueOnce(new Error(`${key} ${ip}`));
  await worker.fetch(post(), dead);
  const lines = raw();
  expect(entries().length).toBeGreaterThanOrEqual(12);
  for (const line of lines) for (const secret of [key, ip, address, 'X-API-Key']) expect(line).not.toContain(secret);
});

// A secret that straddles the 80-character cut must not leave a prefix, and a
// case-changed echo must be scrubbed too: scrub the whole text, then cut.
const leaks = (prefixes: string[]) => raw().filter(line => prefixes.some(prefix => line.toLowerCase().includes(prefix.toLowerCase())));
const bodies = (build: (secret: string) => string, secret: string, prefix: string) => {
  const text = build(secret);
  expect(text.indexOf(secret)).toBeLessThan(80);
  expect(text.indexOf(secret) + secret.length).toBeGreaterThan(80);
  expect(text.slice(0, 80)).toContain(prefix);
  return text;
};

test('scrub before cut: a key straddling the 80-character boundary leaves no prefix, on status and drip', async () => {
  const text = bodies(secret => '<html>' + 'x'.repeat(60) + secret + ' tail</html>', key, key.slice(0, 10));
  answer(html(text, 403));
  await worker.fetch(get(), env());
  answer(html(text, 500));
  await worker.fetch(post(), env());
  answer(html(text));
  await worker.fetch(post(), env());
  expect(entries()).toHaveLength(3);
  expect(leaks([key.slice(0, 10), 'sk-live'])).toEqual([]);
});

test('scrub before cut: the IP and the address straddling the boundary leave no prefix', async () => {
  const withIp = bodies(secret => '<html>' + 'x'.repeat(68) + secret + '</html>', ip, ip.slice(0, 6));
  const withAddress = bodies(secret => '<html>' + 'x'.repeat(60) + secret + '</html>', address, address.slice(0, 10));
  for (const text of [withIp, withAddress]) {
    answer(html(text, 403));
    await worker.fetch(get({'CF-Connecting-IP': ip, 'X-Faucet-Address': address}), env());
    answer(html(text, 502));
    await worker.fetch(post(), env());
  }
  expect(entries()).toHaveLength(4);
  expect(leaks([ip.slice(0, 6), address.slice(0, 10)]).filter(line => !line.includes('"address":"eskp2V"'))).toEqual([]);
  for (const line of raw()) { expect(line).not.toContain(ip.slice(0, 6)); expect(line).not.toContain(address.slice(0, 10)); }
});

test('scrub before cut: a key echoed in a different case is scrubbed, whole and in part', async () => {
  const text = '<html>' + 'x'.repeat(10) + key.toUpperCase() + ' ' + key.toLowerCase() + ' ' + 'X-API-KEY' + '</html>';
  answer(html(text, 403));
  await worker.fetch(get(), env());
  answer(html(text, 401));
  await worker.fetch(post(), env());
  answer(html(text));
  await worker.fetch(post(), env());
  expect(entries()).toHaveLength(3);
  for (const line of raw()) for (const secret of [key, 'X-API-Key']) expect(line.toLowerCase()).not.toContain(secret.toLowerCase());
});

// A body stream that fails mid-read must never change the browser answer.
const brokenBody = (status: number, headers: Record<string, string> = {}) => {
  const stream = new ReadableStream({pull(controller) { controller.error(new TypeError('body stream failed')); }});
  return new Response(stream, {status, headers});
};

test('drip: a body that cannot be read leaves the answer exactly as the upstream status maps it', async () => {
  for (const [status, expected, retry] of [[429, 429, '45'], [401, 503, null], [403, 503, null], [400, 400, null], [500, 502, null], [200, 502, null]] as const) {
    warn.mockClear(); log.mockClear();
    answer(brokenBody(status, retry ? {'retry-after': retry} : {}));
    const reply = await worker.fetch(post(), env());
    expect(reply.status).toBe(expected);
    expect(reply.headers.get('retry-after')).toBe(retry);
    expect(await reply.json()).toBeNull();
    if (status !== 200) expect(only()).toMatchObject({reason: 'drip_upstream_' + status});
  }
});
