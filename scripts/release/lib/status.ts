// Status file tooling for key holders and the release person (LLD 3.14,
// PRD FR-K1 to FR-K3). Pure logic over node:crypto; the command line scripts
// in scripts/release/status-*.mjs are thin wrappers around this module.
//
// The body format, the 2-of-3 rule, expiry and rollback come from the SAME
// module the app uses (src/core/status/statusFile.ts), so a file these tools
// accept is a file the app accepts. Signatures are ed25519 over
// "polkapool-status/v1\n" + body; the app verifies them with
// @polkadot/util-crypto signatureVerify (test/unit/releaseStatus.test.ts
// proves the two agree).
//
// Secret keys: generated on the holder's machine, written once to a file the
// holder chooses (outside this repo, mode 0600, passphrase-encrypted unless
// it is a marked test key), and never printed.

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign as edSign, type KeyObject } from 'node:crypto';
import {
  FEATURES, MAX_VALIDITY_SECONDS, parseStatusBody, statusMessageBytes, verifyStatus,
  type Feature, type NetworkId, type SigVerifier, type StatusBody, type StatusFile,
} from '../../../src/core/status/statusFile.ts';
import { COPY } from '../../../src/copy/en.ts';

/** First line of every throwaway test key file; guard no-test-signer fails if it reaches src/ or dist/. */
export const TEST_KEY_MARKER = 'POLKAPOOL_TEST_SIGNER';
export const TEST_KEY_BANNER = `${TEST_KEY_MARKER} throwaway test key: never use it for a real status file`;
export const MESSAGE_PREFIX = 'status.message.';
export const MIN_PASSPHRASE_CHARS = 12;

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const fail = <T>(error: string): Result<T> => ({ ok: false, error });

/** What a key holder decides; turned into the exact signed body by bodyFromIntent. */
export interface StatusIntent {
  network: NetworkId;
  sequence: number;
  issuedAt: number; // unix seconds
  expiresAt: number; // unix seconds
  swapsOpen: boolean;
  poolOpen: boolean;
  moveOpen: boolean;
  message: string | null; // suffix of a status.message.* copy key, e.g. "maintenance"
  minCommit?: string;
}

export function messageSuffixes(): string[] {
  return Object.keys(COPY).filter((k) => k.startsWith(MESSAGE_PREFIX)).map((k) => k.slice(MESSAGE_PREFIX.length)).sort();
}

function toUnixSeconds(v: unknown): number | null {
  if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 0 ? v : null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?Z$/.test(v)) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

const INTENT_FIELDS = new Set(['network', 'sequence', 'issuedAt', 'expiresAt', 'swapsOpen', 'poolOpen', 'moveOpen', 'message', 'minCommit']);

/** Strict parse of an intent file. Times are unix seconds or "YYYY-MM-DDTHH:MM[:SS]Z". */
export function parseIntent(text: string): Result<StatusIntent> {
  let o: unknown;
  try { o = JSON.parse(text); } catch { return fail('the intent file is not valid JSON'); }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return fail('the intent file must be a JSON object');
  const r = o as Record<string, unknown>;
  const unknown = Object.keys(r).filter((k) => !INTENT_FIELDS.has(k));
  if (unknown.length) return fail(`unknown field(s): ${unknown.join(', ')}`);
  if (r.network !== 'polkadex' && r.network !== 'polkadex-testnet') return fail('network must be "polkadex-testnet" or "polkadex"');
  if (typeof r.sequence !== 'number' || !Number.isSafeInteger(r.sequence) || r.sequence < 0) return fail('sequence must be a whole number, 0 or more');
  const issuedAt = toUnixSeconds(r.issuedAt), expiresAt = toUnixSeconds(r.expiresAt);
  if (issuedAt === null) return fail('issuedAt must be unix seconds or a UTC time like "2026-11-04T09:00:00Z"');
  if (expiresAt === null) return fail('expiresAt must be unix seconds or a UTC time like "2026-11-10T09:00:00Z"');
  if (expiresAt <= issuedAt) return fail('expiresAt must be after issuedAt');
  if (expiresAt - issuedAt > MAX_VALIDITY_SECONDS) return fail('expiresAt is more than 7 days after issuedAt (the app refuses longer)');
  for (const f of ['swapsOpen', 'poolOpen', 'moveOpen'] as const) {
    if (typeof r[f] !== 'boolean') return fail(`${f} must be true or false`);
  }
  if (r.message !== null && (typeof r.message !== 'string' || !messageSuffixes().includes(r.message))) {
    return fail(`message must be null or one of: ${messageSuffixes().join(', ')}`);
  }
  if (r.minCommit !== undefined && (typeof r.minCommit !== 'string' || !/^[0-9a-f]{7,40}$/.test(r.minCommit))) {
    return fail('minCommit must be 7 to 40 lowercase hex characters');
  }
  const intent: StatusIntent = {
    network: r.network, sequence: r.sequence, issuedAt, expiresAt,
    swapsOpen: r.swapsOpen as boolean, poolOpen: r.poolOpen as boolean, moveOpen: r.moveOpen as boolean,
    message: r.message as string | null,
  };
  if (typeof r.minCommit === 'string') intent.minCommit = r.minCommit;
  return { ok: true, value: intent };
}

/**
 * Which features each switch closes. Routes (buy and sell across networks)
 * are a swap plus a move, so closing either one closes them.
 */
export function closedFeatures(i: Pick<StatusIntent, 'swapsOpen' | 'poolOpen' | 'moveOpen'>): Feature[] {
  const off = new Set<Feature>();
  if (!i.swapsOpen) { off.add('swap'); off.add('routeBuy'); off.add('routeSell'); }
  if (!i.poolOpen) off.add('poolAdd');
  if (!i.moveOpen) { off.add('moveIn'); off.add('moveOut'); off.add('routeBuy'); off.add('routeSell'); }
  return FEATURES.filter((f) => off.has(f));
}

/** The exact body text that gets signed. Same intent, same bytes, on every machine. */
export function bodyFromIntent(i: StatusIntent): string {
  const off = closedFeatures(i);
  const mode = off.length === 0 ? 'normal' : (!i.swapsOpen && !i.poolOpen && !i.moveOpen ? 'halt' : 'maintenance');
  const body: StatusBody = {
    v: 1, network: i.network, seq: i.sequence, issuedAt: i.issuedAt, expiresAt: i.expiresAt,
    mode, off, messageKey: i.message === null ? null : MESSAGE_PREFIX + i.message,
  };
  if (i.minCommit) body.minCommit = i.minCommit;
  return JSON.stringify(body);
}

function iso(s: number): string { return new Date(s * 1000).toISOString().replace('.000Z', 'Z'); }

/** Plain-words summary a key holder reads before signing. */
export function describeBody(text: string): string[] {
  const b = parseStatusBody(text);
  if (!b) return ['(this is not a status body the app accepts)'];
  const open = (fs: Feature[]) => (fs.every((f) => !b.off.includes(f)) && b.mode !== 'halt' ? 'OPEN' : 'CLOSED');
  return [
    `network:    ${b.network}`,
    `sequence:   ${b.seq}`,
    `valid from: ${iso(b.issuedAt)}`,
    `expires:    ${iso(b.expiresAt)}`,
    `mode:       ${b.mode}`,
    `swaps:      ${open(['swap'])}`,
    `pool adds:  ${open(['poolAdd'])}`,
    `moves:      ${open(['moveIn', 'moveOut'])}`,
    `message:    ${b.messageKey === null ? '(none)' : `${COPY[b.messageKey as keyof typeof COPY]} [${b.messageKey}]`}`,
    ...(b.minCommit ? [`minCommit:  ${b.minCommit}`] : []),
    `body sha256: ${sha256Hex(text)}`,
  ];
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

// ---------------------------------------------------------------- keys

export function publicKeyHex(key: KeyObject): `0x${string}` {
  const pub = key.type === 'private' ? createPublicKey(key) : key;
  if (pub.asymmetricKeyType !== 'ed25519') throw new Error('only ed25519 keys are used for the status file');
  const jwk = pub.export({ format: 'jwk' });
  return `0x${Buffer.from(jwk.x as string, 'base64url').toString('hex')}`;
}

/**
 * A new ed25519 key pair. With a passphrase the PEM is encrypted (PKCS#8,
 * AES-256-CBC); without one it must be a test key and carries the banner.
 */
export function generateKeyPair(passphrase: string | null): { publicKey: `0x${string}`; pem: string } {
  if (passphrase !== null && passphrase.length < MIN_PASSPHRASE_CHARS) throw new Error(`the passphrase must be at least ${MIN_PASSPHRASE_CHARS} characters`);
  const { privateKey } = generateKeyPairSync('ed25519');
  const pem = passphrase === null
    ? `${TEST_KEY_BANNER}\n${privateKey.export({ type: 'pkcs8', format: 'pem' }) as string}`
    : privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase }) as string;
  return { publicKey: publicKeyHex(privateKey), pem };
}

export function isTestKey(pem: string): boolean { return pem.includes(TEST_KEY_MARKER); }
export function isEncryptedKey(pem: string): boolean { return pem.includes('-----BEGIN ENCRYPTED PRIVATE KEY-----'); }

export function loadPrivateKey(pem: string, passphrase: string | null): Result<KeyObject> {
  const start = pem.indexOf('-----BEGIN');
  if (start < 0) return fail('this file does not hold a private key');
  try {
    const key = createPrivateKey(passphrase === null ? { key: pem.slice(start) } : { key: pem.slice(start), passphrase });
    if (key.asymmetricKeyType !== 'ed25519') return fail('this key is not an ed25519 status key');
    return { ok: true, value: key };
  } catch {
    return fail(isEncryptedKey(pem) ? 'could not open the key: wrong passphrase?' : 'could not read the private key');
  }
}

// ---------------------------------------------------------------- signatures

export interface SigFile { v: 1; network: NetworkId; body: string; bodySha256: string; key: `0x${string}`; sig: `0x${string}` }

export function signBody(body: string, key: KeyObject): SigFile {
  const b = parseStatusBody(body);
  if (!b) throw new Error('refusing to sign: the body is not a status body the app accepts');
  const sig = edSign(null, statusMessageBytes(body), key);
  return { v: 1, network: b.network, body, bodySha256: sha256Hex(body), key: publicKeyHex(key), sig: `0x${sig.toString('hex')}` };
}

export function parseSigFile(text: string): Result<SigFile> {
  let o: unknown;
  try { o = JSON.parse(text); } catch { return fail('not valid JSON'); }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return fail('not a JSON object');
  const r = o as Record<string, unknown>;
  if (r.v !== 1 || typeof r.body !== 'string' || typeof r.key !== 'string' || typeof r.sig !== 'string' || typeof r.bodySha256 !== 'string') {
    return fail('not a signature file from status-sign.mjs');
  }
  const b = parseStatusBody(r.body);
  if (!b) return fail('its body is not a status body the app accepts');
  if (r.network !== b.network) return fail('its network field does not match its body');
  if (sha256Hex(r.body) !== r.bodySha256) return fail('its bodySha256 does not match its body');
  if (!/^0x[0-9a-f]{64}$/.test(r.key) || !/^0x[0-9a-f]{128}$/.test(r.sig)) return fail('its key or signature is not lowercase hex of the right length');
  return { ok: true, value: { v: 1, network: b.network, body: r.body, bodySha256: r.bodySha256, key: r.key as `0x${string}`, sig: r.sig as `0x${string}` } };
}

export interface CheckOptions {
  keys: readonly string[];
  threshold: number;
  network: NetworkId;
  verify: SigVerifier;
  nowS: number;
}

const REASONS: Record<string, string> = {
  schema: 'the file or its body is malformed',
  sig: 'fewer than the required number of valid signatures from the configured keys',
  expired: 'it has expired',
  future: 'its issuedAt is in the future',
  rollback: 'its sequence is lower than one already published',
  network: 'it is for a different network',
  noKeys: 'no status public keys are configured',
};

/** Assemble signature files into the published status file. Needs threshold distinct valid configured keys. */
export function combine(sigFiles: readonly SigFile[], o: CheckOptions): Result<{ file: StatusFile; signers: string[] }> {
  if (sigFiles.length === 0) return fail('no signature files given');
  const body = sigFiles[0]!.body;
  if (sigFiles.some((s) => s.body !== body)) return fail('the signature files sign different bodies; every holder must sign the same intent file');
  const allowed = new Set(o.keys.map((k) => k.toLowerCase()));
  const msg = statusMessageBytes(body);
  const seen = new Set<string>();
  const sigs: Array<{ key: string; sig: string }> = [];
  for (const s of sigFiles) {
    if (!allowed.has(s.key)) return fail(`key ${s.key} is not one of the configured status keys for ${o.network}`);
    if (seen.has(s.key)) return fail(`key ${s.key} appears twice; two different holders must sign`);
    let good = false;
    try { good = o.verify(msg, s.sig, s.key) === true; } catch { good = false; }
    if (!good) return fail(`the signature from ${s.key} does not verify`);
    seen.add(s.key);
    sigs.push({ key: s.key, sig: s.sig });
  }
  if (sigs.length < o.threshold) return fail(`only ${sigs.length} signature(s); ${o.threshold} different holders must sign`);
  sigs.sort((a, b) => (a.key < b.key ? -1 : 1));
  const file: StatusFile = { body, sigs };
  const r = verifyStatus(file, { keys: o.keys, threshold: o.threshold, network: o.network, nowS: o.nowS, lastSeq: -1, verify: o.verify });
  if (!r.ok) return fail(`the combined file would be refused by the app: ${REASONS[r.reason]}`);
  return { ok: true, value: { file, signers: sigs.map((s) => s.key) } };
}

export function statusFileText(f: StatusFile): string {
  return `${JSON.stringify({ body: f.body, sigs: f.sigs }, null, 2)}\n`;
}

export interface PublishCheck extends CheckOptions {
  minRemainingS: number; // refuse a file that expires sooner than this
  previous: unknown | null; // the last published file, when known
}

/**
 * Would the app accept this file now, and is it safe to publish? Fails when
 * the app would refuse it, when it expires within minRemainingS, or when its
 * sequence is not higher than the previous published file (same bytes are fine).
 */
export function checkForPublish(file: unknown, o: PublishCheck): Result<StatusBody> {
  const r = verifyStatus(file, { keys: o.keys, threshold: o.threshold, network: o.network, nowS: o.nowS, lastSeq: -1, verify: o.verify });
  if (!r.ok) return fail(`the app would refuse this status file: ${REASONS[r.reason]}`);
  const remaining = r.body.expiresAt - o.nowS;
  if (remaining < o.minRemainingS) return fail(`it expires in ${Math.floor(remaining / 3600)} h, sooner than the ${Math.floor(o.minRemainingS / 3600)} h minimum; sign a new one`);
  if (o.previous !== null) {
    const prev = o.previous as Partial<StatusFile>;
    const prevBody = typeof prev.body === 'string' ? parseStatusBody(prev.body) : null;
    if (prevBody && prevBody.network === r.body.network && prev.body !== (file as StatusFile).body && r.body.seq <= prevBody.seq) {
      return fail(`its sequence ${r.body.seq} is not higher than the last published ${prevBody.seq}`);
    }
  }
  return { ok: true, value: r.body };
}
