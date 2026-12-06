// The Worker entry named by wrangler.jsonc "main". It exports only the fetch
// handler: Cloudflare reads every export of the entry module as an entrypoint.
// It handles the testnet faucet relay, releases and missing assets:
// - /status.json, first (wrangler.jsonc assets.run_worker_first): the signed
//   status file, read from the STATUS KV namespace of this environment. It is
//   never a file of the release, so a code deploy or `wrangler rollback`
//   cannot change it, and publishing it (scripts/release/status-publish.sh)
//   never deploys code (audit REL-7, docs/RELEASE.md section 7). The app
//   verifies the signatures; this code only passes the stored bytes on.
// - any request that matches no deployed file (worker/notFound.ts).
import { NOT_FOUND_HEADERS, notFound } from './notFound.ts';

interface Env {
  FAUCET_API?: string;
  STATUS?: { get(key: string): Promise<string | null> };
  FAUCET_API_KEY?: string;
  FAUCET_AUTH_HEADER?: string;
  FAUCET_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

const STATUS_HEADERS: Array<[string, string]> = [
  ...NOT_FOUND_HEADERS.map(([k, v]): [string, string] => [k, k === 'Content-Type' ? 'application/json' : v]),
  ['Access-Control-Allow-Origin', '*'],
];

async function status(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: [...STATUS_HEADERS, ['Allow', 'GET, HEAD']] });
  let body: string | null;
  try { body = (await env.STATUS?.get('status.json')) ?? null; } catch { return new Response(null, { status: 503, headers: STATUS_HEADERS }); }
  if (body === null) {
    const missing = notFound(request);
    missing.headers.set('Access-Control-Allow-Origin', '*');
    return missing;
  }
  return new Response(request.method === 'HEAD' ? null : body, { status: 200, headers: STATUS_HEADERS });
}

function faucetReply(status: number, value: unknown = null, retry: string | null = null) {
  const headers = new Headers({'cache-control': 'no-store', 'x-content-type-options': 'nosniff'});
  if (retry) headers.set('retry-after', retry);
  return Response.json(value, {status, headers});
}

// The upstream base is the FAUCET_API var of the testnet Worker (wrangler.jsonc,
// env.testnet.vars; mainnet has none). It is checked where it is used: https,
// a host under .polkadex.ee, exactly /faucet/v1, no credentials, port, query
// or fragment. Anything else is treated as not configured.
function faucetApi(env: Env): string | null {
  const value = env.FAUCET_API;
  if (!value) return null;
  try {
    const url = new URL(value);
    const ok = url.protocol === 'https:' && url.hostname.endsWith('.polkadex.ee') && url.port === '' && value === url.origin + '/faucet/v1';
    return ok ? value : null;
  } catch { return null; }
}

// One structured line per failure for Workers Logs (docs/TESTNET-FAUCET.md).
// The reason is a fixed code. Nothing secret is ever written: the key, the
// header value and the visitor IP are never passed in, and every value that
// came from outside is scrubbed of them and of the full address first.
function faucetLog(reason: string, fields: Record<string, unknown> = {}, secrets: Array<string | undefined> = []) {
  let line = JSON.stringify({reason, ...fields});
  line = scrub(line, secrets);
  console.warn('faucet ' + line);
}

// Case-insensitive removal of every secret from a text.
function scrub(text: string, secrets: Array<string | undefined>) {
  for (const secret of secrets) if (secret) text = text.replace(new RegExp(secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '[redacted]');
  return text;
}

const errorName = (error: unknown) => error instanceof Error ? error.name : 'unknown';
const isTimeout = (error: unknown) => error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');

// Content type, and for a body that is not JSON (a challenge or error page)
// its first 80 characters. The whole text is scrubbed of the secrets first
// (so none can straddle the cut), then whitespace is collapsed, then it is cut.
function upstreamFacts(response: Response, text: string, secrets: Array<string | undefined>) {
  const contentType = response.headers.get('content-type') ?? 'none';
  return /json/i.test(contentType) ? {contentType} : {contentType, body: scrub(text, secrets).replace(/\s+/g, ' ').trim().slice(0, 80)};
}

async function faucetStatus(env: Env, secrets: Array<string | undefined>) {
  const api = faucetApi(env);
  if (!api) {
    faucetLog('status_not_configured', env.FAUCET_API ? {missing: [], invalid: ['FAUCET_API']} : {missing: ['FAUCET_API'], invalid: []});
    return faucetReply(503);
  }
  try {
    const response = await fetch(api + '/status', {redirect: 'error', signal: AbortSignal.timeout(8000)});
    const text = await response.text();
    const facts = upstreamFacts(response, text, secrets);
    if (!response.ok) { faucetLog('status_http_' + response.status, facts, secrets); return faucetReply(503); }
    let data;
    try { data = JSON.parse(text); } catch { faucetLog('status_not_json', facts, secrets); return faucetReply(503); }
    try {
      const { drip, limits, tusdt_asset } = data;
      const summary = {pdex: drip.pdex, tusdt: drip.tusdt, assetId: tusdt_asset,
        perAddress: limits.per_address_24h, perIp: limits.per_ip_24h, total: limits.per_day};
      if (!Object.values(summary).every(value => Number.isFinite(value) && value > 0)) throw new Error('shape');
      return faucetReply(200, summary);
    } catch { faucetLog('status_bad_shape', {contentType: facts.contentType}); return faucetReply(503); }
  } catch (error) {
    faucetLog(isTimeout(error) ? 'status_timeout' : 'status_fetch_error', isTimeout(error) ? {} : {error: errorName(error)});
    return faucetReply(503);
  }
}

async function faucet(request: Request, env: Env, url: URL) {
  if (url.origin !== 'https://swap-testnet.polkadex.ee') return notFound(request);
  const address = request.headers.get('X-Faucet-Address') ?? '';
  const ip = request.headers.get('CF-Connecting-IP');
  const header = env.FAUCET_AUTH_HEADER;
  const secrets = [env.FAUCET_API_KEY, header, ip ?? undefined, address];
  if (request.method === 'GET') return faucetStatus(env, secrets);
  if (request.method !== 'POST') { faucetLog('faucet_method_not_allowed'); return faucetReply(405); }
  if (request.headers.get('origin') !== url.origin) { faucetLog('drip_bad_origin'); return faucetReply(403); }
  const who = {address: address.slice(0, 6)};
  if (!/^es[1-9A-HJ-NP-Za-km-z]{47}$/.test(address)) { faucetLog('drip_bad_address', who); return faucetReply(400); }
  if (!ip) { faucetLog('drip_no_client_ip', who); return faucetReply(503); }
  const api = faucetApi(env);
  const missing = (['FAUCET_LIMIT', 'FAUCET_API_KEY', 'FAUCET_AUTH_HEADER', 'FAUCET_API'] as const).filter(name => !env[name]);
  const invalid = [...(header && !/^(authorization|x-(api|faucet)-key)$/i.test(header) ? ['FAUCET_AUTH_HEADER'] : []), ...(env.FAUCET_API && !api ? ['FAUCET_API'] : [])];
  if (missing.length || invalid.length || !header || !env.FAUCET_LIMIT || !env.FAUCET_API_KEY || !api) { faucetLog('drip_not_configured', {missing, invalid}); return faucetReply(503); }
  try {
    const limit = await env.FAUCET_LIMIT.limit({key: ip});
    if (!limit.success) { faucetLog('drip_rate_limited', who); return faucetReply(429, null, '60'); }
  } catch (error) { faucetLog('drip_limiter_error', {error: errorName(error)}); return faucetReply(503); }

  try {
    const upstream = await fetch(api + '/drip', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { 'Content-Type': 'application/json', [header]: env.FAUCET_API_KEY, 'X-Forwarded-For': ip, 'X-Real-IP': ip },
      body: JSON.stringify({address}),
    });
    // The body is read for the log only: a failed read never changes the answer.
    let text = '', readError: unknown;
    try { text = await upstream.text(); } catch (error) { readError = error; }
    const facts = {...who, ...upstreamFacts(upstream, text, secrets)};
    if (!upstream.ok) {
      faucetLog('drip_upstream_' + upstream.status, facts, secrets);
      if (upstream.status === 429) return faucetReply(429, null, upstream.headers.get('retry-after'));
      if (upstream.status === 401 || upstream.status === 403) return faucetReply(503);
      if (upstream.status === 400) return faucetReply(400);
      return faucetReply(502);
    }
    if (readError) throw readError;
    let data;
    try { data = JSON.parse(text); } catch { data = null; }
    const hash = data?.tx_hash ?? data?.txHash ?? data?.tx;
    const validHash = typeof hash === 'string' && /^0x[0-9a-f]{64}$/i.test(hash);
    if (!data || data.error || data.ok === false || data.success === false || (!validHash && data.ok !== true && data.success !== true)) {
      faucetLog('drip_bad_body', facts, secrets);
      return faucetReply(502);
    }
    return faucetReply(200, {hash: validHash ? hash : null});
  } catch (error) {
    faucetLog(isTimeout(error) ? 'drip_timeout' : 'drip_fetch_error', isTimeout(error) ? who : {...who, error: errorName(error)}, secrets);
    return faucetReply(502);
  }
}

export default {
  fetch(request: Request, env: Env): Response | Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/faucet') return faucet(request, env, url);
    return url.pathname === '/status.json' ? status(request, env) : notFound(request);
  },
};
