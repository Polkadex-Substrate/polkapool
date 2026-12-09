// Status file: 2-of-3 signatures, rollback, schema, and the gate. No expiry (DECISIONS 262).
// Signs with throwaway sr25519/ed25519 keys made here (test only).

import { beforeAll, describe, expect, test } from 'vitest';
import { Keyring } from '@polkadot/keyring';
import { cryptoWaitReady } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import {
  FEATURES, STATUS_DOMAIN, mayStart, parseStatusBody, statusMessageBytes, verifyStatus,
  type StatusBody, type StatusFile, type SigVerifier,
} from '../../src/core/status/statusFile.ts';
import { statusVerifier } from '../../src/chain/statusVerify.ts';
import { STATUS_MESSAGE_KEYS } from '../../src/copy/en.ts';
import { legacyBody } from '../helpers/legacyStatus.ts';

const NOW = 1_800_000_000;
const body = (o: Partial<StatusBody> = {}): StatusBody => ({
  v: 1, network: 'polkadex-testnet', seq: 5, issuedAt: NOW - 100, mode: 'normal', off: [], messageKey: null, ...o,
});

let keys: Array<{ pub: string; sign: (m: Uint8Array) => string }>;
let outsider: { pub: string; sign: (m: Uint8Array) => string };
let verify: SigVerifier;

beforeAll(async () => {
  await cryptoWaitReady();
  const sr = new Keyring({ type: 'sr25519' });
  const ed = new Keyring({ type: 'ed25519' });
  const mk = (pair: ReturnType<Keyring['addFromUri']>) => ({ pub: u8aToHex(pair.publicKey), sign: (m: Uint8Array) => u8aToHex(pair.sign(m)) });
  keys = [mk(sr.addFromUri('//status-test-1')), mk(sr.addFromUri('//status-test-2')), mk(ed.addFromUri('//status-test-3'))];
  outsider = mk(sr.addFromUri('//status-test-outsider'));
  verify = await statusVerifier();
});

function signed(b: StatusBody | string, signers: number[], extra: Array<{ key: string; sig: string }> = []): StatusFile {
  const text = typeof b === 'string' ? b : JSON.stringify(b);
  const msg = statusMessageBytes(text);
  return { body: text, sigs: [...signers.map((i) => ({ key: keys[i]!.pub, sig: keys[i]!.sign(msg) })), ...extra] };
}

const params = (o: Partial<Parameters<typeof verifyStatus>[1]> = {}) => ({
  keys: keys.map((k) => k.pub), threshold: 2, network: 'polkadex-testnet' as const, nowS: NOW, lastSeq: -1, verify, knownMessageKeys: STATUS_MESSAGE_KEYS, ...o,
});

describe('verifyStatus (LLD 3.14, PRD FR-K1)', () => {
  test('a correctly signed future status cannot authorize operations before its issue time', () => {
    expect(verifyStatus(signed(body({ issuedAt: NOW + 60 }), [0, 1]), params())).toEqual({ ok: false, reason: 'future' });
  });
  test.each([0, -1, 1.5, 4, NaN, Infinity])('invalid signature threshold %s cannot authorize an unsigned status', (threshold) => {
    expect(verifyStatus(signed(body(), []), params({ threshold }))).toEqual({ ok: false, reason: 'schema' });
  });
  test.each([NaN, Infinity, -1, NOW + 0.5])('invalid clock %s cannot bypass status expiry', (nowS) => {
    expect(verifyStatus(signed(body(), [0, 1]), params({ nowS }))).toEqual({ ok: false, reason: 'schema' });
  });
  test('two of three valid signatures pass; any pair works, including the ed25519 key', () => {
    expect(verifyStatus(signed(body(), [0, 1]), params()).ok).toBe(true);
    expect(verifyStatus(signed(body(), [0, 2]), params()).ok).toBe(true);
    expect(verifyStatus(signed(body(), [1, 2]), params()).ok).toBe(true);
  });
  test('one signature, the same key twice, or an outsider key is not enough', () => {
    expect(verifyStatus(signed(body(), [0]), params())).toEqual({ ok: false, reason: 'sig' });
    expect(verifyStatus(signed(body(), [0, 0]), params())).toEqual({ ok: false, reason: 'sig' });
    const msg = statusMessageBytes(JSON.stringify(body()));
    expect(verifyStatus(signed(body(), [0], [{ key: outsider.pub, sig: outsider.sign(msg) }]), params())).toEqual({ ok: false, reason: 'sig' });
  });
  test('a signature over the body without the domain prefix is rejected', () => {
    const text = JSON.stringify(body());
    const raw = new TextEncoder().encode(text);
    const f: StatusFile = { body: text, sigs: [0, 1].map((i) => ({ key: keys[i]!.pub, sig: keys[i]!.sign(raw) })) };
    expect(verifyStatus(f, params())).toEqual({ ok: false, reason: 'sig' });
    expect(STATUS_DOMAIN).toBe('polkapool-status/v1\n');
  });
  test('a body changed after signing is rejected', () => {
    const f = signed(body(), [0, 1]);
    f.body = JSON.stringify(body({ mode: 'halt' }));
    expect(verifyStatus(f, params())).toEqual({ ok: false, reason: 'sig' });
  });
  test('wrong network, rollback', () => {
    expect(verifyStatus(signed(body({ network: 'polkadex' }), [0, 1]), params())).toEqual({ ok: false, reason: 'network' });
    expect(verifyStatus(signed(body({ seq: 4 }), [0, 1]), params({ lastSeq: 5 }))).toEqual({ ok: false, reason: 'rollback' });
    expect(verifyStatus(signed(body({ seq: 5 }), [0, 1]), params({ lastSeq: 5 })).ok).toBe(true);
  });
  test('no keys configured yet (until M7): fails closed', () => {
    expect(verifyStatus(signed(body(), [0, 1]), params({ keys: null }))).toEqual({ ok: false, reason: 'noKeys' });
    expect(verifyStatus(signed(body(), [0, 1]), params({ keys: [] }))).toEqual({ ok: false, reason: 'noKeys' });
  });
  test('schema problems', () => {
    expect(verifyStatus(null, params()).ok).toBe(false);
    expect(verifyStatus({ body: 1, sigs: [] }, params())).toEqual({ ok: false, reason: 'schema' });
    expect(verifyStatus(signed('not json', [0, 1]), params())).toEqual({ ok: false, reason: 'schema' });
    expect(verifyStatus({ body: JSON.stringify(body()), sigs: [{ key: 'x', sig: 'y' }] }, params())).toEqual({ ok: false, reason: 'schema' });
    expect(verifyStatus({ body: JSON.stringify(body()), sigs: new Array(9).fill({ key: keys[0]!.pub, sig: '0x' + '00'.repeat(64) }) }, params())).toEqual({ ok: false, reason: 'schema' });
    expect(verifyStatus({ body: JSON.stringify(body()), sigs: [null] }, params())).toEqual({ ok: false, reason: 'schema' });
    const unknownKey = signed(body({ messageKey: 'status.message.nope' }), [0, 1]);
    expect(verifyStatus(unknownKey, params())).toEqual({ ok: false, reason: 'schema' });
    expect(verifyStatus(unknownKey, params({ knownMessageKeys: 'any' }))).toMatchObject({ ok: true, body: { messageKey: 'status.message.nope' } });
    expect(verifyStatus({ ...unknownKey, sigs: unknownKey.sigs.slice(0, 1) }, params({ knownMessageKeys: 'any' }))).toEqual({ ok: false, reason: 'sig' });
    expect(verifyStatus(unknownKey, params({ knownMessageKeys: 'any', network: 'polkadex' }))).toEqual({ ok: false, reason: 'network' });
    expect(verifyStatus(signed(body({ messageKey: 'status.message.maintenance' }), [0, 1]), params()).ok).toBe(true);
  });
  test('a verifier that throws counts as an invalid signature', () => {
    expect(verifyStatus(signed(body(), [0, 1]), params({ verify: () => { throw new Error('boom'); } }))).toEqual({ ok: false, reason: 'sig' });
  });
});

describe('parseStatusBody is strict', () => {
  test.each([
    ['unknown field', { ...body(), extra: 1 }],
    ['v 2', { ...body(), v: 2 }],
    ['bad network', { ...body(), network: 'kusama' }],
    ['float seq', { ...body(), seq: 1.5 }],
    ['negative seq', { ...body(), seq: -1 }],
    ['bad mode', { ...body(), mode: 'off' }],
    ['unknown feature', { ...body(), off: ['everything'] }],
    ['duplicate feature', { ...body(), off: ['swap', 'swap'] }],
    ['free text message', { ...body(), messageKey: 'We are down!' }],
    ['bad minCommit', { ...body(), minCommit: 'xyz' }],
    ['array', []],
  ])('rejects %s', (_label, o) => {
    expect(parseStatusBody(JSON.stringify(o))).toBeNull();
  });
  test('accepts the full shape', () => {
    const b = body({ mode: 'maintenance', off: ['swap'], messageKey: 'status.message.maintenance', minCommit: 'abc1234' });
    expect(parseStatusBody(JSON.stringify(b))).toEqual(b);
    expect(FEATURES).toContain('poolAdd');
  });
});

describe('mayStart: fail closed for new operations (FR-K2)', () => {
  test('normal allows features not switched off; maintenance allows only those not off; halt allows none', () => {
    expect(mayStart('swap', { kind: 'verified', body: body() })).toBe(true);
    expect(mayStart('swap', { kind: 'verified', body: body({ off: ['swap'] }) })).toBe(false);
    expect(mayStart('swap', { kind: 'verified', body: body({ mode: 'maintenance', off: ['moveIn'] }) })).toBe(true);
    expect(mayStart('moveIn', { kind: 'verified', body: body({ mode: 'maintenance', off: ['moveIn'] }) })).toBe(false);
    for (const f of FEATURES) expect(mayStart(f, { kind: 'verified', body: body({ mode: 'halt' }) })).toBe(false);
  });
  test('unverified, unreachable or not yet read: nothing new starts', () => {
    expect(mayStart('swap', { kind: 'unverified', reason: 'unreachable' })).toBe(false);
    expect(mayStart('swap', { kind: 'unverified', reason: 'notYetRead' })).toBe(false);
    expect(mayStart('swap', { kind: 'unverified', reason: 'noKeys' })).toBe(false);
  });
});

// CEO decision 2026-11-26 (DECISIONS 262): a status file has no expiry. Only the signed on/off switch stays.
const plain = (o: Record<string, unknown> = {}) => JSON.stringify({ v: 1, network: 'polkadex-testnet', seq: 5, issuedAt: NOW - 100, mode: 'normal', off: [], messageKey: null, ...o });
describe('a status file has no expiry', () => {
  test('the body has no expiresAt', () => {
    expect(parseStatusBody(plain())).toEqual(JSON.parse(plain()));
  });
  test('an open file signed long ago still verifies', () => {
    const old = plain({ issuedAt: NOW - 400 * 86_400 });
    expect(verifyStatus(signed(old, [0, 1]), params())).toEqual({ ok: true, body: JSON.parse(old) });
  });
});

// The files signed before DECISIONS 262 carry expiresAt, the testnet's among them. The app reads the field for its
// form only and never compares it with the clock, and the signatures cover the exact text that was signed.
describe('a file signed before the change still carries expiresAt', () => {
  const legacy = (o: Record<string, unknown> = {}) => legacyBody({ seq: 5, issuedAt: NOW - 8 * 86_400, expiresAt: NOW - 86_400, ...o });
  const withoutExpiry = (text: string) => { const b = JSON.parse(text) as Record<string, unknown>; delete b.expiresAt; return b; };
  test('it is read without its expiresAt, passed or not, and a malformed expiresAt is refused', () => {
    expect(parseStatusBody(legacy())).toEqual(withoutExpiry(legacy()));
    expect(parseStatusBody(legacy({ expiresAt: NOW + 86_400 }))).toEqual(withoutExpiry(legacy()));
    expect(parseStatusBody(legacy())).not.toHaveProperty('expiresAt');
    for (const expiresAt of ['1800000000', -1, 1.5, null, true]) expect(parseStatusBody(legacy({ expiresAt }))).toBeNull();
  });
  test('its expiresAt has passed: it verifies over the exact text that was signed and opens what it says, a year later too', () => {
    const text = legacy({ mode: 'maintenance', off: ['moveIn', 'moveOut', 'routeBuy', 'routeSell'] });
    const r = verifyStatus(signed(text, [0, 2]), params());
    expect(r).toEqual({ ok: true, body: withoutExpiry(text) });
    if (!r.ok) return;
    expect(mayStart('swap', { kind: 'verified', body: r.body })).toBe(true);
    expect(mayStart('moveIn', { kind: 'verified', body: r.body })).toBe(false);
    expect(verifyStatus(signed(text, [0, 2]), params({ nowS: NOW + 365 * 86_400 }))).toEqual(r);
  });
  test('the signatures cover expiresAt: moved onto the body without it, or with another one, they do not verify', () => {
    const { sigs } = signed(legacy(), [0, 1]);
    expect(verifyStatus({ body: JSON.stringify(withoutExpiry(legacy())), sigs }, params())).toEqual({ ok: false, reason: 'sig' });
    expect(verifyStatus({ body: legacy({ expiresAt: NOW + 86_400 }), sigs }, params())).toEqual({ ok: false, reason: 'sig' });
  });
  test('rollback protection holds across the change: a lower sequence is refused, signed before it or after it', () => {
    expect(verifyStatus(signed(legacy({ seq: 4 }), [0, 1]), params({ lastSeq: 5 }))).toEqual({ ok: false, reason: 'rollback' });
    expect(verifyStatus(signed(plain({ seq: 4 }), [0, 1]), params({ lastSeq: 5 }))).toEqual({ ok: false, reason: 'rollback' });
    expect(verifyStatus(signed(plain({ seq: 6 }), [0, 1]), params({ lastSeq: 5 })).ok).toBe(true);
  });
});

// DECISIONS 264: each release carries a minimum sequence per network (status.minSeq). A file below it is refused as a
// rollback on every read, whatever the browser has seen, so an older open file put back in KV after a halt (DECISIONS
// 262, accepted risk) cannot open anything on a release that knows the halt.
describe('a minimum sequence built into the release (minSeq)', () => {
  test('a file below minSeq is refused as a rollback, on a first read too; at or above it passes', () => {
    expect(verifyStatus(signed(body({ seq: 4 }), [0, 1]), params({ minSeq: 5 }))).toEqual({ ok: false, reason: 'rollback' });
    expect(verifyStatus(signed(body({ seq: 5 }), [0, 1]), params({ minSeq: 5 })).ok).toBe(true);
    expect(verifyStatus(signed(body({ seq: 6 }), [0, 1]), params({ minSeq: 5 })).ok).toBe(true);
    expect(verifyStatus(signed(body({ seq: 0 }), [0, 1]), params({ minSeq: 0 })).ok).toBe(true);
  });
  test('the floor is the higher of minSeq and the sequence seen before', () => {
    expect(verifyStatus(signed(body({ seq: 6 }), [0, 1]), params({ minSeq: 7, lastSeq: 3 }))).toEqual({ ok: false, reason: 'rollback' });
    expect(verifyStatus(signed(body({ seq: 6 }), [0, 1]), params({ minSeq: 3, lastSeq: 7 }))).toEqual({ ok: false, reason: 'rollback' });
    expect(verifyStatus(signed(body({ seq: 7 }), [0, 1]), params({ minSeq: 7, lastSeq: 3 })).ok).toBe(true);
  });
  test('a file signed before DECISIONS 262 is held to minSeq too', () => {
    const legacy = (o: Record<string, unknown>) => legacyBody({ issuedAt: NOW - 8 * 86_400, expiresAt: NOW - 86_400, ...o });
    expect(verifyStatus(signed(legacy({ seq: 4 }), [0, 1]), params({ minSeq: 5 }))).toEqual({ ok: false, reason: 'rollback' });
    expect(verifyStatus(signed(legacy({ seq: 5 }), [0, 1]), params({ minSeq: 5 })).ok).toBe(true);
  });
  test.each([-1, 1.5, NaN, Infinity, '3'])('an unusable minSeq %s fails closed', (minSeq) => {
    expect(verifyStatus(signed(body({ seq: 9 }), [0, 1]), params({ minSeq: minSeq as number }))).toEqual({ ok: false, reason: 'schema' });
  });
});
