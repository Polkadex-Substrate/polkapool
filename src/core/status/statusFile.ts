// Signed status file: the kill switch as data (LLD 3.14, PRD FR-K1 to FR-K3).
// Import-free. The cryptographic check is injected (`verify`); the chain layer
// passes an sr25519/ed25519 verifier. Everything else (schema, 2-of-3 rule,
// rollback) is decided here and fails closed. A file has no expiry (DECISIONS 262).
// A file below the release's minimum sequence is a rollback too (DECISIONS 264).

export type NetworkId = 'polkadex' | 'polkadex-testnet';
export type Feature = 'swap' | 'poolAdd' | 'moveIn' | 'moveOut' | 'routeBuy' | 'routeSell';
export const FEATURES: readonly Feature[] = Object.freeze(['swap', 'poolAdd', 'moveIn', 'moveOut', 'routeBuy', 'routeSell']);
export type StatusMode = 'normal' | 'maintenance' | 'halt';

export interface StatusBody {
  v: 1;
  network: NetworkId;
  seq: number;
  issuedAt: number; // unix seconds
  mode: StatusMode;
  off: Feature[];
  messageKey: string | null;
  minCommit?: string; // read and kept for the tools, never enforced (DECISIONS 263)
  blockedCountries?: string[]; // two-letter codes, sorted; absent when nothing is blocked (DECISIONS 315)
}

export interface StatusFile { body: string; sigs: Array<{ key: string; sig: string }> }

export type StatusFailure = 'schema' | 'sig' | 'future' | 'rollback' | 'network' | 'noKeys';
export type VerifyResult = { ok: true; body: StatusBody } | { ok: false; reason: StatusFailure };
export type SigVerifier = (message: Uint8Array, sigHex: string, keyHex: string) => boolean;

/** Domain prefix so a status signature can never be a valid transaction or message elsewhere. */
export const STATUS_DOMAIN = 'polkapool-status/v1\n';

const HEX32 = /^0x[0-9a-fA-F]{64}$/;
const HEX64 = /^0x[0-9a-fA-F]{128}$/;
const MESSAGE_KEY = /^status\.[A-Za-z0-9.]+$/;

/** An ISO 3166 two-letter code. XX is how the host says "not known", so it is never a country. */
export function isCountryCode(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Z]{2}$/.test(v) && v !== 'XX';
}

/** One form only: at least one code, sorted, none twice. A file with any other list is refused whole. */
function isCountryList(v: unknown): v is string[] {
  return Array.isArray(v) && v.length > 0 && v.every((c, i) => isCountryCode(c) && (i === 0 || v[i - 1] < c));
}

export function statusMessageBytes(body: string): Uint8Array {
  return new TextEncoder().encode(STATUS_DOMAIN + body);
}

function isInt(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

/**
 * Strict schema parse of the signed body text. Unknown fields are rejected.
 * A body signed before DECISIONS 262 also carries expiresAt (unix seconds): it
 * is accepted, never compared with the clock and left out of the result. The
 * signatures still cover it: verifyStatus checks them over the text itself.
 * minCommit is read and kept, and the app never enforces it (DECISIONS 263).
 */
export function parseStatusBody(text: string): StatusBody | null {
  let o: unknown;
  try { o = JSON.parse(text); } catch { return null; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>;
  const allowed = new Set(['v', 'network', 'seq', 'issuedAt', 'expiresAt', 'mode', 'off', 'messageKey', 'minCommit', 'blockedCountries']);
  if (Object.keys(r).some((k) => !allowed.has(k))) return null;
  if (r.v !== 1) return null;
  if (r.network !== 'polkadex' && r.network !== 'polkadex-testnet') return null;
  if (!isInt(r.seq) || !isInt(r.issuedAt) || (r.expiresAt !== undefined && !isInt(r.expiresAt))) return null;
  if (r.mode !== 'normal' && r.mode !== 'maintenance' && r.mode !== 'halt') return null;
  if (!Array.isArray(r.off) || !r.off.every((f) => (FEATURES as readonly unknown[]).includes(f))) return null;
  if (new Set(r.off).size !== r.off.length) return null;
  if (r.messageKey !== null && (typeof r.messageKey !== 'string' || !MESSAGE_KEY.test(r.messageKey))) return null;
  if (r.minCommit !== undefined && (typeof r.minCommit !== 'string' || !/^[0-9a-f]{7,40}$/.test(r.minCommit))) return null;
  if (r.blockedCountries !== undefined && !isCountryList(r.blockedCountries)) return null;
  const body: StatusBody = {
    v: 1, network: r.network, seq: r.seq, issuedAt: r.issuedAt,
    mode: r.mode, off: r.off as Feature[], messageKey: r.messageKey as string | null,
  };
  if (typeof r.minCommit === 'string') body.minCommit = r.minCommit;
  if (r.blockedCountries !== undefined) body.blockedCountries = r.blockedCountries;
  return body;
}

export interface VerifyParams {
  keys: readonly string[] | null; // built-in public keys; null until issued (M7)
  threshold: number;
  network: NetworkId;
  nowS: number;
  lastSeq: number; // highest seq seen before on this network; -1 if none
  minSeq?: number; // the release's minimum sequence for this network (DECISIONS 264); 0 when not given
  verify: SigVerifier;
  // The keys the app has copy for (STATUS_MESSAGE_KEYS in src/copy/en.ts): any other messageKey is refused. 'any' skips
  // that check and is only for restoring a rollback floor from a stored file, never for authorizing (review of #143).
  knownMessageKeys: ReadonlySet<string> | 'any';
}

/**
 * 2-of-3 (threshold of distinct built-in keys), a message key the app knows (unless 'any'), right network, not dated
 * ahead, seq not lower than seen and not below the release minSeq (DECISIONS 264). No expiry (DECISIONS 262).
 */
export function verifyStatus(file: unknown, p: VerifyParams): VerifyResult {
  if (!p.keys || p.keys.length === 0) return { ok: false, reason: 'noKeys' };
  if (!Number.isSafeInteger(p.threshold) || p.threshold < 1 || p.threshold > new Set(p.keys).size
    || !isInt(p.nowS) || (p.minSeq !== undefined && !isInt(p.minSeq))) return { ok: false, reason: 'schema' };
  if (!file || typeof file !== 'object') return { ok: false, reason: 'schema' };
  const f = file as Partial<StatusFile>;
  if (typeof f.body !== 'string' || !Array.isArray(f.sigs) || f.sigs.length > 8) return { ok: false, reason: 'schema' };
  const body = parseStatusBody(f.body);
  if (!body) return { ok: false, reason: 'schema' };
  if (body.messageKey !== null && p.knownMessageKeys !== 'any' && !p.knownMessageKeys.has(body.messageKey)) return { ok: false, reason: 'schema' };
  const msg = statusMessageBytes(f.body);
  const allowed = new Set(p.keys.map((k) => k.toLowerCase()));
  const valid = new Set<string>();
  for (const s of f.sigs) {
    if (!s || typeof s.key !== 'string' || typeof s.sig !== 'string') return { ok: false, reason: 'schema' };
    if (!HEX32.test(s.key) || !HEX64.test(s.sig)) return { ok: false, reason: 'schema' };
    const key = s.key.toLowerCase();
    if (!allowed.has(key) || valid.has(key)) continue;
    let good = false;
    try { good = p.verify(msg, s.sig, s.key) === true; } catch { good = false; }
    if (good) valid.add(key);
  }
  if (valid.size < p.threshold) return { ok: false, reason: 'sig' };
  if (body.network !== p.network) return { ok: false, reason: 'network' };
  if (p.nowS < body.issuedAt) return { ok: false, reason: 'future' };
  if (body.seq < Math.max(p.lastSeq, p.minSeq ?? 0)) return { ok: false, reason: 'rollback' };
  return { ok: true, body };
}

/** What the app knows about the status right now. */
export type StatusState =
  /** country: where the site's host saw this visitor, null when not known. Set only while the file blocks a country. */
  | { kind: 'verified'; body: StatusBody; country?: string | null }
  | { kind: 'unverified'; reason: StatusFailure | 'unreachable' | 'notYetRead' | 'storage' };

export type CountryStop = 'listed' | 'unknown';

/**
 * Whether the visitor's country stops new operations (DECISIONS 315). With no list, never. With one, an unknown country
 * is stopped like a listed one: the switch fails closed.
 */
export function countryStop(st: StatusState): CountryStop | null {
  if (st.kind !== 'verified' || !st.body.blockedCountries) return null;
  if (!st.country) return 'unknown';
  return st.body.blockedCountries.includes(st.country) ? 'listed' : null;
}

/** The reason a form gives, or null when the country is not why. */
export function countryKey(stop: CountryStop | null | undefined, listed: string): string | null {
  return stop === 'listed' ? listed : stop ? 'status.country.unknown' : null;
}

/**
 * Fail closed for NEW operations (FR-K2). True only with a verified
 * body: mode normal, or maintenance with the feature not switched
 * off. Recovery paths (tracking, refunds, withdrawals) never call this.
 */
export function mayStart(op: Feature, st: StatusState): boolean {
  if (st.kind !== 'verified') return false;
  if (countryStop(st)) return false;
  const b = st.body;
  if (b.mode === 'halt') return false;
  if (b.mode === 'maintenance') return !b.off.includes(op);
  return !b.off.includes(op);
}
