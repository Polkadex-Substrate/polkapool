// The Worker entry named by wrangler.jsonc "main". It exports only the fetch
// handler: Cloudflare reads every export of the entry module as an entrypoint.
// It handles two things only (it calls no other host):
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

export default {
  fetch(request: Request, env: Env): Response | Promise<Response> {
    const url = new URL(request.url);
    return url.pathname === '/status.json' ? status(request, env) : notFound(request);
  },
};
