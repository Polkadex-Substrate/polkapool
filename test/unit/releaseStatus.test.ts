// Status file tooling (scripts/release/lib/status.ts). Every key here is a
// throwaway made at run time; none is committed. The point of the first test
// is that a file these tools produce is a file the APP accepts: signed with
// node:crypto ed25519, verified with the app's own @polkadot verifier and rules.
import { describe, expect, test } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import {
  bodyFromIntent, checkForPublish, closedFeatures, combine, describeBody, generateKeyPair, isEncryptedKey, isTestKey,
  loadPrivateKey, messageSuffixes, parseIntent, parseSigFile, publicKeyHex, sha256Hex, signBody, statusFileText,
  TEST_KEY_MARKER, type StatusIntent,
} from '../../scripts/release/lib/status.ts';
import { statusVerifier } from '../../src/chain/statusVerify.ts';
import { mayStart, parseStatusBody, verifyStatus, type StatusFile } from '../../src/core/status/statusFile.ts';

const NOW = 1_800_000_000;
const intent = (over: Partial<StatusIntent> = {}): StatusIntent => ({
  network: 'polkadex-testnet', sequence: 5, issuedAt: NOW - 60, expiresAt: NOW + 3 * 86400,
  swapsOpen: true, poolOpen: true, moveOpen: true, message: null, ...over,
});
const intentText = (over: Record<string, unknown> = {}) => JSON.stringify({ ...intent(), ...over });

function holder() {
  const { pem, publicKey } = generateKeyPair(null);
  const key = loadPrivateKey(pem, null);
  if (!key.ok) throw new Error(key.error);
  return { pem, publicKey, key: key.value };
}
const A = holder(), B = holder(), C = holder(), OUTSIDER = holder();
const KEYS = [A.publicKey, B.publicKey, C.publicKey];

describe('a file made by these tools is accepted by the app', () => {
  test('two of three test keys sign; the app verifier and rules accept it; one signature is refused', async () => {
    const verify = await statusVerifier();
    const body = bodyFromIntent(intent({ moveOpen: false, message: 'maintenance' }));
    const r = combine([signBody(body, A.key), signBody(body, C.key)], { keys: KEYS, threshold: 2, network: 'polkadex-testnet', verify, nowS: NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const file = JSON.parse(statusFileText(r.value.file)) as StatusFile;
    const v = verifyStatus(file, { keys: KEYS, threshold: 2, network: 'polkadex-testnet', nowS: NOW, lastSeq: 4, verify });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(mayStart('swap', { kind: 'verified', body: v.body }, NOW)).toBe(true);
    expect(mayStart('moveIn', { kind: 'verified', body: v.body }, NOW)).toBe(false);
    expect(verifyStatus({ body, sigs: file.sigs.slice(0, 1) }, { keys: KEYS, threshold: 2, network: 'polkadex-testnet', nowS: NOW, lastSeq: -1, verify })).toEqual({ ok: false, reason: 'sig' });
    expect(verify(new TextEncoder().encode(body), file.sigs[0]!.sig, file.sigs[0]!.key)).toBe(false); // domain prefix is part of the signed bytes
  });
});

describe('intent', () => {
  test('parses unix seconds and UTC strings, with an optional minCommit', () => {
    const r = parseIntent(intentText({ issuedAt: '2027-01-15T09:00:00Z', expiresAt: '2027-01-20T09:00Z', minCommit: 'abc1234', message: 'investigating' }));
    expect(r).toEqual({ ok: true, value: { ...intent(), issuedAt: 1_800_003_600, expiresAt: 1_800_435_600, minCommit: 'abc1234', message: 'investigating' } });
    expect(parseIntent(intentText())).toEqual({ ok: true, value: intent() });
  });
  test.each([
    ['{', 'not valid JSON'],
    ['[]', 'JSON object'],
    ['null', 'JSON object'],
    [intentText({ extra: 1 }), 'unknown field(s): extra'],
    [intentText({ network: 'kusama' }), 'network must be'],
    [intentText({ sequence: -1 }), 'sequence'],
    [intentText({ sequence: 1.5 }), 'sequence'],
    [intentText({ sequence: '1' }), 'sequence'],
    [intentText({ issuedAt: 'yesterday' }), 'issuedAt'],
    [intentText({ issuedAt: -5 }), 'issuedAt'],
    [intentText({ issuedAt: true }), 'issuedAt'],
    [intentText({ expiresAt: '2027-13-45T00:00Z' }), 'expiresAt must be unix'],
    [intentText({ expiresAt: NOW - 60 }), 'after issuedAt'],
    [intentText({ expiresAt: NOW - 60 + 7 * 86400 + 1 }), 'more than 7 days'],
    [intentText({ poolOpen: 'yes' }), 'poolOpen must be true or false'],
    [intentText({ message: 'hello' }), 'message must be null or one of: investigating, maintenance'],
    [intentText({ message: 3 }), 'message must be'],
    [intentText({ minCommit: 'ABC1234' }), 'minCommit'],
    [intentText({ minCommit: 7 }), 'minCommit'],
  ])('refuses %s', (text, msg) => {
    const r = parseIntent(text);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(msg);
  });
  test('message names come from the copy file', () => {
    expect(messageSuffixes()).toEqual(['investigating', 'maintenance']);
  });
});

describe('body', () => {
  test('switches map to features; routes close with either swaps or moves', () => {
    expect(closedFeatures({ swapsOpen: true, poolOpen: true, moveOpen: true })).toEqual([]);
    expect(closedFeatures({ swapsOpen: false, poolOpen: true, moveOpen: true })).toEqual(['swap', 'routeBuy', 'routeSell']);
    expect(closedFeatures({ swapsOpen: true, poolOpen: false, moveOpen: true })).toEqual(['poolAdd']);
    expect(closedFeatures({ swapsOpen: true, poolOpen: true, moveOpen: false })).toEqual(['moveIn', 'moveOut', 'routeBuy', 'routeSell']);
  });
  test('normal, maintenance and halt bodies are exact, deterministic and accepted by the app parser', () => {
    const normal = bodyFromIntent(intent());
    expect(normal).toBe(`{"v":1,"network":"polkadex-testnet","seq":5,"issuedAt":${NOW - 60},"expiresAt":${NOW + 259200},"mode":"normal","off":[],"messageKey":null}`);
    expect(bodyFromIntent(intent())).toBe(normal);
    const maint = parseStatusBody(bodyFromIntent(intent({ poolOpen: false, message: 'maintenance', minCommit: 'abcdef0' })))!;
    expect(maint).toMatchObject({ mode: 'maintenance', off: ['poolAdd'], messageKey: 'status.message.maintenance', minCommit: 'abcdef0' });
    const halt = parseStatusBody(bodyFromIntent(intent({ swapsOpen: false, poolOpen: false, moveOpen: false })))!;
    expect(halt.mode).toBe('halt');
    expect(halt.off).toEqual(['swap', 'poolAdd', 'moveIn', 'moveOut', 'routeBuy', 'routeSell']);
  });
  test('describeBody reads it back in words, including halt, message and minCommit', () => {
    const lines = describeBody(bodyFromIntent(intent({ moveOpen: false, message: 'maintenance', minCommit: 'abcdef0' })));
    expect(lines).toContain('swaps:      OPEN');
    expect(lines).toContain('moves:      CLOSED');
    expect(lines).toContain('message:    Scheduled maintenance is in progress. [status.message.maintenance]');
    expect(lines).toContain('minCommit:  abcdef0');
    expect(lines).toContain(`valid from: ${new Date((NOW - 60) * 1000).toISOString().replace('.000Z', 'Z')}`);
    expect(lines.at(-1)).toMatch(/^body sha256: [0-9a-f]{64}$/);
    const halt = describeBody(bodyFromIntent(intent({ swapsOpen: false, poolOpen: false, moveOpen: false })));
    expect(halt).toContain('swaps:      CLOSED');
    expect(halt).toContain('pool adds:  CLOSED');
    expect(halt).toContain('message:    (none)');
    expect(describeBody('{}')).toEqual(['(this is not a status body the app accepts)']);
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('keys', () => {
  test('a test key is unencrypted and marked; a real key is encrypted and needs its passphrase', () => {
    expect(A.pem.split('\n')[0]).toContain(TEST_KEY_MARKER);
    expect(isTestKey(A.pem)).toBe(true);
    expect(isEncryptedKey(A.pem)).toBe(false);
    expect(A.publicKey).toMatch(/^0x[0-9a-f]{64}$/);
    const real = generateKeyPair('correct horse battery');
    expect(isTestKey(real.pem)).toBe(false);
    expect(isEncryptedKey(real.pem)).toBe(true);
    const opened = loadPrivateKey(real.pem, 'correct horse battery');
    expect(opened.ok && publicKeyHex(opened.value)).toBe(real.publicKey);
    expect(loadPrivateKey(real.pem, 'wrong passphrase!!')).toEqual({ ok: false, error: 'could not open the key: wrong passphrase?' });
    expect(() => generateKeyPair('short')).toThrow(/at least 12/);
  });
  test('refuses files that are not ed25519 private keys', () => {
    expect(loadPrivateKey('hello', null)).toEqual({ ok: false, error: 'this file does not hold a private key' });
    expect(loadPrivateKey('-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n', null)).toEqual({ ok: false, error: 'could not read the private key' });
    const x = generateKeyPairSync('x25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    expect(loadPrivateKey(x, null)).toEqual({ ok: false, error: 'this key is not an ed25519 status key' });
    expect(() => publicKeyHex(generateKeyPairSync('x25519').publicKey)).toThrow(/only ed25519/);
    expect(publicKeyHex(generateKeyPairSync('ed25519').publicKey)).toMatch(/^0x[0-9a-f]{64}$/);
  });
});

describe('signature files', () => {
  const body = bodyFromIntent(intent());
  const good = signBody(body, A.key);
  test('round trip', () => {
    expect(good).toMatchObject({ v: 1, network: 'polkadex-testnet', body, key: A.publicKey, bodySha256: sha256Hex(body) });
    expect(parseSigFile(JSON.stringify(good))).toEqual({ ok: true, value: good });
    expect(() => signBody('{"v":2}', A.key)).toThrow(/refusing to sign/);
  });
  test.each([
    ['{', 'not valid JSON'],
    ['[1]', 'not a JSON object'],
    ['null', 'not a JSON object'],
    [JSON.stringify({ ...good, v: 2 }), 'not a signature file'],
    [JSON.stringify({ ...good, sig: 1 }), 'not a signature file'],
    [JSON.stringify({ ...good, body: '{}', bodySha256: sha256Hex('{}') }), 'body is not a status body'],
    [JSON.stringify({ ...good, network: 'polkadex' }), 'network field does not match'],
    [JSON.stringify({ ...good, bodySha256: '00' }), 'bodySha256 does not match'],
    [JSON.stringify({ ...good, key: good.key.toUpperCase().replace('0X', '0x') }), 'lowercase hex'],
    [JSON.stringify({ ...good, sig: '0x12' }), 'lowercase hex'],
  ])('refuses %s', (text, msg) => {
    const r = parseSigFile(text);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(msg);
  });
});

describe('combine', () => {
  const body = bodyFromIntent(intent());
  const opts = (over = {}) => ({ keys: KEYS, threshold: 2, network: 'polkadex-testnet' as const, verify: () => true, nowS: NOW, ...over });
  const sa = signBody(body, A.key), sb = signBody(body, B.key);
  const err = (r: ReturnType<typeof combine>) => (r.ok ? '' : r.error);
  test('refuses every way a set of signatures can be wrong', () => {
    expect(err(combine([], opts()))).toBe('no signature files given');
    expect(err(combine([sa, signBody(bodyFromIntent(intent({ sequence: 6 })), B.key)], opts()))).toContain('different bodies');
    expect(err(combine([sa, signBody(body, OUTSIDER.key)], opts()))).toContain('is not one of the configured status keys');
    expect(err(combine([sa, sa], opts()))).toContain('appears twice');
    expect(err(combine([sa, sb], opts({ verify: () => false })))).toContain('does not verify');
    expect(err(combine([sa, sb], opts({ verify: () => { throw new Error('x'); } })))).toContain('does not verify');
    expect(err(combine([sa], opts()))).toBe('only 1 signature(s); 2 different holders must sign');
    expect(err(combine([sa, sb], opts({ nowS: NOW + 4 * 86400 })))).toBe('the combined file would be refused by the app: it has expired');
  });
  test('sorts signatures by key so the output is the same whoever runs it', () => {
    const r1 = combine([sa, sb], opts()), r2 = combine([sb, sa], opts());
    expect(r1.ok && r2.ok && statusFileText(r1.value.file) === statusFileText(r2.value.file)).toBe(true);
    expect(r1.ok && r1.value.signers).toEqual([A.publicKey, B.publicKey].sort());
  });
});

describe('checkForPublish', () => {
  const file = (seq: number, network: 'polkadex-testnet' | 'polkadex' = 'polkadex-testnet') => {
    const body = bodyFromIntent(intent({ sequence: seq, network }));
    return { body, sigs: [signBody(body, A.key), signBody(body, B.key)].map(({ key, sig }) => ({ key, sig })) };
  };
  const opts = (over = {}) => ({ keys: KEYS, threshold: 2, network: 'polkadex-testnet' as const, verify: () => true, nowS: NOW, minRemainingS: 24 * 3600, previous: null, ...over });
  const err = (r: ReturnType<typeof checkForPublish>) => (r.ok ? '' : r.error);
  test('accepts a fresh file and a redeploy of the same bytes', () => {
    expect(checkForPublish(file(5), opts()).ok).toBe(true);
    expect(checkForPublish(file(5), opts({ previous: file(5) })).ok).toBe(true);
    expect(checkForPublish(file(6), opts({ previous: file(5) })).ok).toBe(true);
    expect(checkForPublish(file(5), opts({ previous: 7 })).ok).toBe(true);
    expect(checkForPublish(file(5), opts({ previous: { body: '{}' } })).ok).toBe(true);
    expect(checkForPublish(file(5), opts({ previous: file(9, 'polkadex') })).ok).toBe(true);
  });
  test('refuses what the app refuses, a file about to expire, and a sequence that does not go up', () => {
    expect(err(checkForPublish(file(5), opts({ verify: () => false })))).toContain('fewer than the required number of valid signatures');
    expect(err(checkForPublish({}, opts()))).toContain('malformed');
    expect(err(checkForPublish(file(5), opts({ network: 'polkadex' })))).toContain('different network');
    expect(err(checkForPublish(file(5), opts({ nowS: NOW - 3600 })))).toContain('in the future');
    expect(err(checkForPublish(file(5), opts({ keys: [] })))).toContain('no status public keys');
    expect(err(checkForPublish(file(5), opts({ minRemainingS: 4 * 86400 })))).toBe('it expires in 72 h, sooner than the 96 h minimum; sign a new one');
    expect(err(checkForPublish(file(5), opts({ previous: file(6) })))).toBe('its sequence 5 is not higher than the last published 6');
    const same = file(5);
    expect(err(checkForPublish(file(5), opts({ previous: { ...same, body: same.body.replace('"normal"', '"normal" ') } })))).toContain('not higher');
  });
});
