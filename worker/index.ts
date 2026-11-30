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

const FAUCET_API = 'https://polkadex-testnet.polkadex.ee/faucet/v1';

async function faucetStatus() {
  try {
    const response = await fetch(FAUCET_API + '/status', {redirect: 'error', signal: AbortSignal.timeout(8000)});
    if (!response.ok) return faucetReply(503);
    const { drip, limits, tusdt_asset } = await response.json();
    const summary = {pdex: drip.pdex, tusdt: drip.tusdt, assetId: tusdt_asset,
      perAddress: limits.per_address_24h, perIp: limits.per_ip_24h, total: limits.per_day};
    if (!Object.values(summary).every(value => Number.isFinite(value) && value > 0)) return faucetReply(503);
    return faucetReply(200, summary);
  } catch { return faucetReply(503); }
}

async function faucet(request: Request, env: Env, url: URL) {
  if (url.origin !== 'https://swap-testnet.polkadex.ee') return notFound(request);
  if (request.method === 'GET') return faucetStatus();
  if (request.method !== 'POST') return faucetReply(405);
  if (request.headers.get('origin') !== url.origin) return faucetReply(403);
  const address = request.headers.get('X-Faucet-Address') ?? '';
  if (!/^es[1-9A-HJ-NP-Za-km-z]{47}$/.test(address)) return faucetReply(400);
  const ip = request.headers.get('CF-Connecting-IP');
  const header = env.FAUCET_AUTH_HEADER;
  if (!ip || !env.FAUCET_LIMIT || !env.FAUCET_API_KEY || !header || !/^(authorization|x-(api|faucet)-key)$/i.test(header)) return faucetReply(503);
  try {
    const limit = await env.FAUCET_LIMIT.limit({key: ip});
    if (!limit.success) return faucetReply(429, null, '60');
  } catch { return faucetReply(503); }

  try {
    const upstream = await fetch(FAUCET_API + '/drip', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { 'Content-Type': 'application/json', [header]: env.FAUCET_API_KEY, 'X-Forwarded-For': ip, 'X-Real-IP': ip },
      body: JSON.stringify({address}),
    });
    if (upstream.status === 429) return faucetReply(429, null, upstream.headers.get('retry-after'));
    if (upstream.status === 401 || upstream.status === 403) return faucetReply(503);
    if (upstream.status === 400) return faucetReply(400);
    if (!upstream.ok) return faucetReply(502);
    const data = await upstream.json();
    if (data.error || data.ok === false || data.success === false) return faucetReply(502);
    const hash = data.tx_hash ?? data.txHash ?? data.tx;
    const validHash = typeof hash === 'string' && /^0x[0-9a-f]{64}$/i.test(hash);
    if (!validHash && data.ok !== true && data.success !== true) return faucetReply(502);
    return faucetReply(200, {hash: validHash ? hash : null});
  } catch { return faucetReply(502); }
}

export default {
  fetch(request: Request, env: Env): Response | Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/faucet') return faucet(request, env, url);
    return url.pathname === '/status.json' ? status(request, env) : notFound(request);
  },
};
