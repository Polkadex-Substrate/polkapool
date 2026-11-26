// Status file: 2-of-3 signatures, expiry, rollback, schema, and the gate.
// Signs with throwaway sr25519/ed25519 keys made here (test only).

import { beforeAll, describe, expect, test } from 'vitest';
import { Keyring } from '@polkadot/keyring';
import { cryptoWaitReady } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import {
  FEATURES, MAX_VALIDITY_SECONDS, STATUS_DOMAIN, mayStart, minCommitMet, parseStatusBody, statusMessageBytes, verifyStatus,
  type StatusBody, type StatusFile, type SigVerifier,
} from '../../src/core/status/statusFile.ts';
import { statusVerifier } from '../../src/chain/statusVerify.ts';
import { COPY } from '../../src/copy/en.ts';

const NOW = 1_800_000_000;
const body = (o: Partial<StatusBody> = {}): StatusBody => ({
  v: 1, network: 'polkadex-testnet', seq: 5, issuedAt: NOW - 100, expiresAt: NOW + 3600, mode: 'normal', off: [], messageKey: null, ...o,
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
  keys: keys.map((k) => k.pub), threshold: 2, network: 'polkadex-testnet' as const, nowS: NOW, lastSeq: -1, verify, ...o,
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
  test('expired, wrong network, rollback', () => {
    expect(verifyStatus(signed(body(), [0, 1]), params({ nowS: NOW + 3600 }))).toEqual({ ok: false, reason: 'expired' });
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
    const known = new Set(Object.keys(COPY).filter((k) => k.startsWith('status.message.')));
    expect(verifyStatus(unknownKey, params({ knownMessageKeys: known }))).toEqual({ ok: false, reason: 'schema' });
    expect(verifyStatus(signed(body({ messageKey: 'status.message.maintenance' }), [0, 1]), params({ knownMessageKeys: known })).ok).toBe(true);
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
    ['expiry before issue', { ...body(), expiresAt: NOW - 200 }],
    ['validity over 7 days', { ...body(), issuedAt: NOW, expiresAt: NOW + MAX_VALIDITY_SECONDS + 1 }],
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
    expect(mayStart('swap', { kind: 'verified', body: body() }, NOW)).toBe(true);
    expect(mayStart('swap', { kind: 'verified', body: body({ off: ['swap'] }) }, NOW)).toBe(false);
    expect(mayStart('swap', { kind: 'verified', body: body({ mode: 'maintenance', off: ['moveIn'] }) }, NOW)).toBe(true);
    expect(mayStart('moveIn', { kind: 'verified', body: body({ mode: 'maintenance', off: ['moveIn'] }) }, NOW)).toBe(false);
    for (const f of FEATURES) expect(mayStart(f, { kind: 'verified', body: body({ mode: 'halt' }) }, NOW)).toBe(false);
  });
  test('unverified, unreachable, not yet read, or expired: nothing new starts', () => {
    expect(mayStart('swap', { kind: 'unverified', reason: 'unreachable' }, NOW)).toBe(false);
    expect(mayStart('swap', { kind: 'unverified', reason: 'notYetRead' }, NOW)).toBe(false);
    expect(mayStart('swap', { kind: 'unverified', reason: 'noKeys' }, NOW)).toBe(false);
    expect(mayStart('swap', { kind: 'verified', body: body() }, NOW + 3600)).toBe(false);
  });
});

// Review S5 M2: the one minCommit rule, shared by the app and status-publish.sh's test.
describe('minCommitMet', () => {
  test('the app commit must start with minCommit; none set means met', () => {
    expect(minCommitMet('abcdef012345', undefined)).toBe(true);
    expect(minCommitMet('abcdef012345', 'abcdef0')).toBe(true);
    expect(minCommitMet('abcdef012345', 'abcdef012345')).toBe(true);
    expect(minCommitMet('abcdef012345', 'abcdef0123456789abcdef0123456789abcdef01')).toBe(false);
    expect(minCommitMet('abcdef012345', 'ef012345')).toBe(false);
  });
});

// CEO decision 2026-11-26 (DECISIONS 262): a status file has no expiry. Only the signed on/off switch stays.
describe('a status file has no expiry', () => {
  const plain = (o: Record<string, unknown> = {}) => JSON.stringify({ v: 1, network: 'polkadex-testnet', seq: 5, issuedAt: NOW - 100, mode: 'normal', off: [], messageKey: null, ...o });
  test('the body has no expiresAt, and a body that still carries one is refused', () => {
    expect(parseStatusBody(plain())).toEqual(JSON.parse(plain()));
    expect(parseStatusBody(plain({ expiresAt: NOW + 3600 }))).toBeNull();
  });
  test('an open file signed long ago still verifies', () => {
    const old = plain({ issuedAt: NOW - 400 * 86_400 });
    expect(verifyStatus(signed(old, [0, 1]), params())).toEqual({ ok: true, body: JSON.parse(old) });
  });
});
