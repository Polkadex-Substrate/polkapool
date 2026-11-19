// Signed status file: the kill switch as data (LLD 3.14, PRD FR-K1 to FR-K3).
// Import-free. The cryptographic check is injected (`verify`); the chain layer
// passes an sr25519/ed25519 verifier. Everything else (schema, 2-of-3 rule,
// expiry, rollback) is decided here and fails closed.

export type NetworkId = 'polkadex' | 'polkadex-testnet';
export type Feature = 'swap' | 'poolAdd' | 'moveIn' | 'moveOut' | 'routeBuy' | 'routeSell';
export const FEATURES: readonly Feature[] = Object.freeze(['swap', 'poolAdd', 'moveIn', 'moveOut', 'routeBuy', 'routeSell']);
export type StatusMode = 'normal' | 'maintenance' | 'halt';

export interface StatusBody {
  v: 1;
  network: NetworkId;
  seq: number;
  issuedAt: number; // unix seconds
  expiresAt: number; // unix seconds
  mode: StatusMode;
  off: Feature[];
  messageKey: string | null;
  minCommit?: string;
}

export interface StatusFile { body: string; sigs: Array<{ key: string; sig: string }> }

export type StatusFailure = 'schema' | 'sig' | 'expired' | 'future' | 'rollback' | 'network' | 'noKeys';
export type VerifyResult = { ok: true; body: StatusBody } | { ok: false; reason: StatusFailure };
export type SigVerifier = (message: Uint8Array, sigHex: string, keyHex: string) => boolean;

/** Domain prefix so a status signature can never be a valid transaction or message elsewhere. */
export const STATUS_DOMAIN = 'polkapool-status/v1\n';
export const MAX_VALIDITY_SECONDS = 7 * 24 * 3600;

const HEX32 = /^0x[0-9a-fA-F]{64}$/;
const HEX64 = /^0x[0-9a-fA-F]{128}$/;
const MESSAGE_KEY = /^status\.[A-Za-z0-9.]+$/;

export function statusMessageBytes(body: string): Uint8Array {
  return new TextEncoder().encode(STATUS_DOMAIN + body);
}

function isInt(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

/** Strict schema parse of the signed body text. Unknown fields are rejected. */
export function parseStatusBody(text: string): StatusBody | null {
  let o: unknown;
  try { o = JSON.parse(text); } catch { return null; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>;
  const allowed = new Set(['v', 'network', 'seq', 'issuedAt', 'expiresAt', 'mode', 'off', 'messageKey', 'minCommit']);
  if (Object.keys(r).some((k) => !allowed.has(k))) return null;
  if (r.v !== 1) return null;
  if (r.network !== 'polkadex' && r.network !== 'polkadex-testnet') return null;
  if (!isInt(r.seq) || !isInt(r.issuedAt) || !isInt(r.expiresAt)) return null;
  if (r.expiresAt <= r.issuedAt || r.expiresAt - r.issuedAt > MAX_VALIDITY_SECONDS) return null;
  if (r.mode !== 'normal' && r.mode !== 'maintenance' && r.mode !== 'halt') return null;
  if (!Array.isArray(r.off) || !r.off.every((f) => (FEATURES as readonly unknown[]).includes(f))) return null;
  if (new Set(r.off).size !== r.off.length) return null;
  if (r.messageKey !== null && (typeof r.messageKey !== 'string' || !MESSAGE_KEY.test(r.messageKey))) return null;
  if (r.minCommit !== undefined && (typeof r.minCommit !== 'string' || !/^[0-9a-f]{7,40}$/.test(r.minCommit))) return null;
  const body: StatusBody = {
    v: 1, network: r.network, seq: r.seq, issuedAt: r.issuedAt, expiresAt: r.expiresAt,
    mode: r.mode, off: r.off as Feature[], messageKey: r.messageKey as string | null,
  };
  if (typeof r.minCommit === 'string') body.minCommit = r.minCommit;
  return body;
}

/**
 * The app runs under a status file's minCommit only when its own commit starts with it (audit REL-18).
 * status-publish.sh applies the same rule before it publishes; its test checks both agree (review S5 M2).
 */
export const minCommitMet = (appCommit: string, minCommit: string | undefined): boolean => !minCommit || appCommit.startsWith(minCommit);

export interface VerifyParams {
  keys: readonly string[] | null; // built-in public keys; null until issued (M7)
  threshold: number;
  network: NetworkId;
  nowS: number;
  lastSeq: number; // highest seq seen before on this network; -1 if none
  verify: SigVerifier;
  knownMessageKeys?: ReadonlySet<string>; // when given, messageKey must be one of them
}

/** 2-of-3 (threshold of distinct built-in keys), unexpired, right network, seq not lower than seen. */
export function verifyStatus(file: unknown, p: VerifyParams): VerifyResult {
  if (!p.keys || p.keys.length === 0) return { ok: false, reason: 'noKeys' };
  if (!Number.isSafeInteger(p.threshold) || p.threshold < 1 || p.threshold > new Set(p.keys).size
    || !isInt(p.nowS)) return { ok: false, reason: 'schema' };
  if (!file || typeof file !== 'object') return { ok: false, reason: 'schema' };
  const f = file as Partial<StatusFile>;
  if (typeof f.body !== 'string' || !Array.isArray(f.sigs) || f.sigs.length > 8) return { ok: false, reason: 'schema' };
  const body = parseStatusBody(f.body);
  if (!body) return { ok: false, reason: 'schema' };
  if (p.knownMessageKeys && body.messageKey !== null && !p.knownMessageKeys.has(body.messageKey)) return { ok: false, reason: 'schema' };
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
  if (p.nowS >= body.expiresAt) return { ok: false, reason: 'expired' };
  if (body.seq < p.lastSeq) return { ok: false, reason: 'rollback' };
  return { ok: true, body };
}

/** What the app knows about the status right now. */
export type StatusState =
  | { kind: 'verified'; body: StatusBody }
  | { kind: 'unverified'; reason: StatusFailure | 'unreachable' | 'notYetRead' | 'updateRequired' };

/**
 * Fail closed for NEW operations (FR-K2). True only with a verified,
 * unexpired body: mode normal, or maintenance with the feature not switched
 * off. Recovery paths (tracking, refunds, withdrawals) never call this.
 */
export function mayStart(op: Feature, st: StatusState, nowS: number): boolean {
  if (st.kind !== 'verified') return false;
  const b = st.body;
  if (nowS >= b.expiresAt) return false;
  if (b.mode === 'halt') return false;
  if (b.mode === 'maintenance') return !b.off.includes(op);
  return !b.off.includes(op);
}
