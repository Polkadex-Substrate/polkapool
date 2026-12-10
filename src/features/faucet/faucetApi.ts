// The testnet faucet, called from the browser straight at the faucet host
// (DECISIONS 278, issue 158). The base comes from the network config
// (`faucetUrl`); its origin is in the testnet connect-src. The faucet
// server's nginx answers CORS for the testnet site only, adds the API key to
// /drip itself and limits drips per client IP, so the page sends nothing but
// the address: no key, no cookie (credentials omit), no referrer, and no
// header but Content-Type. Imports nothing, so it is tested without a DOM.
//
// Every value read here comes from another host: the extractors check each
// field and cannot throw, and any answer they do not recognise is "no
// status" or "could not confirm".

export interface FaucetStats { pdex: number; tusdt: number; assetId: number; perAddress: number; perIp: number; total: number }

export type DripOutcome =
  | { kind: 'sent'; hash: string | null }
  | { kind: 'limited'; seconds: string | null }
  | { kind: 'invalid' }
  | { kind: 'uncertain' };

/** How long each request may take, body included, before it is aborted. */
export const STATUS_TIMEOUT_MS = 8000;
export const DRIP_TIMEOUT_MS = 30000;

const BASE_INIT = { mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer' } as const;
const HASH = /^0x[0-9a-f]{64}$/i;

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>)[key] : undefined;
}

function parseJson(text: string | null): unknown {
  if (text === null) return undefined;
  try { return JSON.parse(text); } catch { return undefined; }
}

/**
 * The six numbers the page shows from GET {base}/status, or null. The same
 * check the Worker made: each one present, a number, finite and above zero.
 */
export function parseStatus(text: string | null): FaucetStats | null {
  const data = parseJson(text);
  const drip = field(data, 'drip');
  const limits = field(data, 'limits');
  const stats = {
    pdex: field(drip, 'pdex'), tusdt: field(drip, 'tusdt'), assetId: field(data, 'tusdt_asset'),
    perAddress: field(limits, 'per_address_24h'), perIp: field(limits, 'per_ip_24h'), total: field(limits, 'per_day'),
  };
  const ok = Object.values(stats).every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0);
  return ok ? stats as FaucetStats : null;
}

/**
 * What the answer to POST {base}/drip means for the person who asked. 429 is
 * the limit (with the seconds to wait when Retry-After gives them), 400 a
 * refused address. A 2xx counts as sent only with a receipt: a transaction
 * hash (the live testnet faucet names it extrinsic), or ok or success true,
 * and no error. Anything else could have paid
 * out or not, so the page says to check the wallet before asking again.
 */
export function dripOutcome(status: number, retryAfter: string | null, text: string | null): DripOutcome {
  if (status === 429) return { kind: 'limited', seconds: retryAfter !== null && /^\d{1,8}$/.test(retryAfter) ? retryAfter : null };
  if (status === 400) return { kind: 'invalid' };
  if (status < 200 || status > 299) return { kind: 'uncertain' };
  const data = parseJson(text);
  if (typeof data !== 'object' || data === null) return { kind: 'uncertain' };
  const hash = field(data, 'tx_hash') ?? field(data, 'txHash') ?? field(data, 'tx') ?? field(data, 'extrinsic');
  const validHash = typeof hash === 'string' && HASH.test(hash);
  const ok = field(data, 'ok'), success = field(data, 'success');
  if (field(data, 'error') || ok === false || success === false || (!validHash && ok !== true && success !== true)) return { kind: 'uncertain' };
  return { kind: 'sent', hash: validHash ? hash : null };
}

interface Answer { status: number; retryAfter: string | null; text: string | null }

// One request with a time limit that covers the body as well. A network or
// CORS failure, a redirect or the time limit rejects; a body that cannot be
// read is text null.
async function exchange(url: string, init: RequestInit, ms: number): Promise<Answer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    let text: string | null;
    try { text = await response.text(); } catch { text = null; }
    return { status: response.status, retryAfter: response.headers.get('retry-after'), text };
  } finally {
    clearTimeout(timer);
  }
}

/** The faucet's amounts and limits, or null when they cannot be read. */
export async function readFaucetStatus(base: string): Promise<FaucetStats | null> {
  try {
    const answer = await exchange(base + '/status', { method: 'GET', ...BASE_INIT }, STATUS_TIMEOUT_MS);
    return answer.status === 200 ? parseStatus(answer.text) : null;
  } catch {
    return null;
  }
}

/** Asks the faucet to send test tokens to `address`. The body is only the address. */
export async function requestDrip(base: string, address: string): Promise<DripOutcome> {
  try {
    const answer = await exchange(base + '/drip', {
      method: 'POST', ...BASE_INIT, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address }),
    }, DRIP_TIMEOUT_MS);
    return dripOutcome(answer.status, answer.retryAfter, answer.text);
  } catch {
    return { kind: 'uncertain' };
  }
}
