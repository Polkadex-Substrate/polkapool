// The Worker entry named by wrangler.jsonc "main". It exports only the fetch
// handler: Cloudflare reads every export of the entry module as an entrypoint.
// It handles three things:
// - /status.json, first (wrangler.jsonc assets.run_worker_first): the signed
//   status file, read from the STATUS KV namespace of this environment. It is
//   never a file of the release, so a code deploy or `wrangler rollback`
//   cannot change it, and publishing it (scripts/release/status-publish.sh)
//   never deploys code (audit REL-7, docs/RELEASE.md section 7). The app
//   verifies the signatures; this code only passes the stored bytes on.
// - /api/feedback, first: a problem report from the app's "Report a problem"
//   page, checked here and forwarded as plain text to the Slack incoming
//   webhook in the Worker secret FEEDBACK_SLACK_WEBHOOK (DECISIONS 280,
//   docs/FEEDBACK.md). It is the only call this Worker makes to another host.
// - any request that matches no deployed file (worker/notFound.ts).
import { NOT_FOUND_HEADERS, notFound } from './notFound.ts';

interface Env {
  STATUS?: { get(key: string): Promise<string | null> };
  /** Secret (wrangler secret put): the Slack incoming webhook, https://hooks.slack.com/... */
  FEEDBACK_SLACK_WEBHOOK?: string;
  /** Rate limit binding (wrangler.jsonc ratelimits), keyed by the client: an IPv4 address, or an IPv6 /64. */
  FEEDBACK_LIMIT?: RateLimit;
  /** Rate limit binding (wrangler.jsonc ratelimits) for every client of this network together, one key. */
  FEEDBACK_GLOBAL_LIMIT?: RateLimit;
}
interface RateLimit { limit(options: { key: string }): Promise<{ success: boolean }> }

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

// ---- Problem reports (DECISIONS 280, docs/FEEDBACK.md) ----------------------
// The two sites and the network each one serves. A report is accepted only on
// one of them, only with an Origin header naming that same site, and only for
// that site's network.
const SITES: Readonly<Record<string, string>> = { 'https://swap-testnet.polkadex.ee': 'polkadex-testnet', 'https://swap.polkadex.ee': 'polkadex' };
const MAX_BODY_BYTES = 8192;
const SLACK_TIMEOUT_MS = 5000;
/** Both FEEDBACK_LIMIT and FEEDBACK_GLOBAL_LIMIT count over 60 seconds (wrangler.jsonc). */
const RETRY_AFTER_SECONDS = '60';
const FEEDBACK_HEADERS: Array<[string, string]> = NOT_FOUND_HEADERS.filter(([k]) => k !== 'Content-Type').map(([k, v]): [string, string] => [k, v]);
// The same rules as the form (src/features/feedback/feedback.ts); test/unit/feedback.test.ts checks that both agree.
const EMAIL = /^[^\s@<>]+@[^\s@<>.]+(\.[^\s@<>.]+)+$/;
const TELEGRAM = /^@?[A-Za-z0-9_]{5,32}$/;
/** Control characters other than tab and new line: each becomes a space. */
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g;
/**
 * Removed from every field a person can type into: C1 controls, zero-width
 * characters (the Worker adds its own U+200B only after this, to break a
 * mention), bidi embedding, override and isolate controls, and the line and
 * paragraph separators. None of them shows; each can make a line look like
 * something it is not.
 */
const HIDDEN = /[\u0080-\u009f\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\u2028\u2029\ufeff]/g;
/** At most this many lines of the message reach Slack. */
const MAX_LINES = 30;
const FIELDS: Readonly<Record<string, (value: unknown, network: string) => boolean>> = {
  message: (v) => typeof v === 'string' && v.trim().length >= 10 && v.trim().length <= 2000,
  contact: (v) => typeof v === 'string' && (v.trim() === '' || (v.trim().length <= 100 && (EMAIL.test(v.trim()) || TELEGRAM.test(v.trim())))),
  website: (v) => typeof v === 'string',
  version: (v) => typeof v === 'string' && /^[0-9A-Za-z.+-]{1,32}$/.test(v),
  commit: (v) => typeof v === 'string' && /^[0-9A-Za-z._-]{1,40}$/.test(v),
  network: (v, network) => v === network,
  route: (v) => typeof v === 'string' && /^\/[a-z0-9-]{0,32}$/.test(v),
  supportCode: (v) => v === null || (typeof v === 'string' && /^0x[0-9a-fA-F]{8}$/.test(v)),
  userAgent: (v) => typeof v === 'string' && /^[\x20-\x7e]{0,300}$/.test(v),
  time: (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v),
  address: (v) => v === null || (typeof v === 'string' && /^[1-9A-HJ-NP-Za-km-z]{46,50}$/.test(v)),
};
interface Report {
  message: string; contact: string; website: string; version: string; commit: string; network: string;
  route: string; supportCode: string | null; userAgent: string; time: string; address: string | null;
}

const errorName = (error: unknown) => error instanceof Error ? error.name : 'unknown';
const reply = (status: number, extra: Array<[string, string]> = []) => new Response(null, { status, headers: [...FEEDBACK_HEADERS, ...extra] });

// One line per refusal or failure, for Workers Logs: "feedback" and a fixed
// reason code, with at most a field name, an HTTP status or an error name.
// Nothing a person wrote, no address, no IP, no user agent and never the
// webhook is passed in here.
function feedbackLog(reason: string, fields: Record<string, unknown> = {}): void {
  console.warn('feedback ' + JSON.stringify({ reason, ...fields }));
}

const OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const IPV4 = `(?:${OCTET}\\.){3}${OCTET}`;
/** The rate limit key of a client: an IPv4 address as it is (also when written as ::ffff:a.b.c.d), an IPv6 address as its /64; null when it is neither. */
function clientKey(ip: string): string | null {
  const v4 = new RegExp(`^(?:::ffff:)?(${IPV4})$`, 'i').exec(ip);
  if (v4) return v4[1]!;
  // An IPv4 tail (2001:db8::192.0.2.1) stands for the last two groups, which the key does not use.
  const tail = /^(.*:)([\d.]*\.[\d.]*)$/.exec(ip);
  if (tail && !new RegExp(`^${IPV4}$`).test(tail[2]!)) return null;
  const body = tail ? tail[1]! + '0:0' : ip;
  const halves = body.split('::');
  if (halves.length > 2) return null;
  const groups = halves.map((h) => (h === '' ? [] : h.split(':')));
  if (!groups.flat().every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return null;
  const count = groups.flat().length;
  if (halves.length === 1 ? count !== 8 : count > 7) return null;
  const full = halves.length === 1 ? groups[0]! : [...groups[0]!, ...Array<string>(8 - count).fill('0'), ...groups[1]!];
  return full.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':') + '::/64';
}

/**
 * The webhook secret when it is exactly an https://hooks.slack.com/ URL as the
 * URL parser writes it (no space, no credentials, no port, no other host), else null.
 */
function slackHook(value: string): string | null {
  return value.startsWith('https://hooks.slack.com/') && new URL(value).href === value ? value : null;
}

/** The body as text when it is at most MAX_BODY_BYTES of UTF-8; 'large' when it is longer; null when it is not UTF-8. */
async function readBody(request: Request): Promise<string | 'large' | null> {
  const declared = request.headers.get('content-length');
  if (declared !== null && !(Number(declared) <= MAX_BODY_BYTES)) return 'large';
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      size += part.value.byteLength;
      if (size > MAX_BODY_BYTES) { await reader.cancel(); return 'large'; }
      chunks.push(part.value);
    }
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { bytes.set(c, at); at += c.byteLength; }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return null; }
}

/** The report, or the name of the first field that is not what the app sends ('unknown' for a key it never sends). */
function readReport(data: unknown, network: string): Report | string {
  const record = data as Record<string, unknown>;
  const unknownKey = Object.keys(record).some((k) => !Object.prototype.hasOwnProperty.call(FIELDS, k));
  if (unknownKey) return 'unknown';
  for (const [name, valid] of Object.entries(FIELDS)) if (!valid(record[name], network)) return name;
  return record as unknown as Report;
}

/** Slack's three control characters (& first), and the words that would notify a whole channel. */
const slackText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/@(channel|here|everyone)\b/gi, '@\u200b$1');
/** What a person typed, with the characters that do not show removed and every http(s): written hxxp(s): so no link can be clicked. */
const typed = (s: string) => s.replace(HIDDEN, '').replace(/htt(ps?:)/gi, 'hxx$1');

function slackMessage(r: Report): string {
  const lines = typed(r.message.replace(/\r\n?/g, '\n')).replace(CONTROL, ' ').trim().split('\n');
  const cut = lines.length - MAX_LINES;
  return [
    `${r.network === 'polkadex-testnet' ? '[testnet] ' : ''}Polkapool problem report`,
    `Network: ${r.network}`,
    `App: ${r.version}, commit ${r.commit}`,
    `Page: ${r.route}`,
    `Support code: ${r.supportCode ?? 'none'}`,
    `Wallet address: ${r.address ?? 'not shared'}`,
    `Contact: ${typed(r.contact.trim()) || 'none given'}`,
    `Browser: ${typed(r.userAgent)}`,
    `Sent (UTC): ${r.time}`,
    'What happened:',
    // Every line of the message starts with "| ", so none can pass for one of the lines above.
    ...lines.slice(0, MAX_LINES).map((line) => '| ' + line),
    ...(cut > 0 ? [`(${cut} more lines not shown)`] : []),
  ].map(slackText).join('\n');
}

/** A 429 (or a 503 when the binding fails) when `key` is over the limit of `binding`; null when the report may go on. */
async function overLimit(binding: RateLimit, key: string, reason: string): Promise<Response | null> {
  try {
    if ((await binding.limit({ key })).success) return null;
    feedbackLog(reason);
    return reply(429, [['Retry-After', RETRY_AFTER_SECONDS]]);
  } catch (error) { feedbackLog('limiter_error', { error: errorName(error) }); return reply(503); }
}

async function feedback(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== 'POST') { feedbackLog('method_not_allowed'); return reply(405, [['Allow', 'POST']]); }
  const network = SITES[url.origin];
  if (!network || request.headers.get('origin') !== url.origin) { feedbackLog('bad_origin'); return reply(403); }
  if (!/^application\/json\s*(;.*)?$/i.test(String(request.headers.get('content-type')))) { feedbackLog('bad_content_type'); return reply(400); }
  const value = env.FEEDBACK_SLACK_WEBHOOK;
  const hook = value ? slackHook(value) : null;
  const { FEEDBACK_LIMIT: perClient, FEEDBACK_GLOBAL_LIMIT: shared } = env;
  const missing = [...(value ? [] : ['FEEDBACK_SLACK_WEBHOOK']), ...(perClient ? [] : ['FEEDBACK_LIMIT']), ...(shared ? [] : ['FEEDBACK_GLOBAL_LIMIT'])];
  const invalid = value && !hook ? ['FEEDBACK_SLACK_WEBHOOK'] : [];
  if (!hook || !perClient || !shared) { feedbackLog('not_configured', { missing, invalid }); return reply(503); }
  const key = clientKey(request.headers.get('cf-connecting-ip') ?? '');
  if (!key) { feedbackLog('no_client_ip'); return reply(503); }

  let text: string | 'large' | null;
  try { text = await readBody(request); } catch (error) { feedbackLog('body_read_error', { error: errorName(error) }); return reply(400); }
  if (text === 'large') { feedbackLog('too_large'); return reply(413); }
  let data: unknown = null;
  try { data = JSON.parse(text ?? ''); } catch { /* not JSON: data stays null */ }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) { feedbackLog('bad_json'); return reply(400); }
  const report = readReport(data, network);
  if (typeof report === 'string') { feedbackLog('invalid_field', { field: report }); return reply(400); }

  // The limits are asked only for a report that would be sent, so a refused one (400, 413) never spends a slot.
  // Per client first; a honeypot report counts there too, so a program cannot use it to test the limit.
  const limited = await overLimit(perClient, key, 'rate_limited');
  if (limited) return limited;
  // The hidden field only a program fills in: the same answer as a sent report, and nothing is sent.
  if (report.website !== '') { feedbackLog('honeypot'); return reply(204); }
  // Then every client of this network together, so many addresses cannot flood the channel.
  const flooded = await overLimit(shared, network, 'global_rate_limited');
  if (flooded) return flooded;

  try {
    // 'manual', not 'error': the Workers runtime refuses 'error' with a TypeError. A redirect answer is not ok, so it fails below.
    const answer = await fetch(hook, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(SLACK_TIMEOUT_MS),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: slackMessage(report), mrkdwn: false, unfurl_links: false, unfurl_media: false }),
    });
    if (!answer.ok) { feedbackLog('slack_http', { status: answer.status }); return reply(503); }
    return reply(204);
  } catch (error) {
    const timeout = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    feedbackLog(timeout ? 'slack_timeout' : 'slack_fetch_error', timeout ? {} : { error: errorName(error) });
    return reply(503);
  }
}


export default {
  fetch(request: Request, env: Env): Response | Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/feedback') return feedback(request, env, url);
    return url.pathname === '/status.json' ? status(request, env) : notFound(request);
  },
};
