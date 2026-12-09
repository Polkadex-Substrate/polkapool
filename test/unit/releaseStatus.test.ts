// Status file tooling (scripts/release/lib/status.ts). Every key here is a
// throwaway made at run time; none is committed. The point of the first test
// is that a file these tools produce is a file the APP accepts: signed with
// node:crypto ed25519, verified with the app's own @polkadot verifier and rules.
import { describe, expect, test } from 'vitest';
import { createCipheriv, generateKeyPairSync, randomBytes, scryptSync } from 'node:crypto';
import {
  bodyFromIntent, checkForPublish, closedFeatures, combine, describeBody, generateKeyPair, isEncryptedKey, isTestKey,
  isLegacyEncryptedKey, KEY_KDF, legacyKeyNotice, loadPrivateKey, messageSuffixes, MIN_PASSPHRASE_CHARS, parseIntent, parseKeyEnvelope,
  parseSigFile, publicKeyHex, rewrapKey, sha256Hex, signBody, statusFileText, TEST_KEY_MARKER, type StatusIntent,
} from '../../scripts/release/lib/status.ts';
import { statusVerifier } from '../../src/chain/statusVerify.ts';
import { mayStart, parseStatusBody, verifyStatus, type StatusFile } from '../../src/core/status/statusFile.ts';
import { legacyBody, legacySigFile, legacyStatusFile } from '../helpers/legacyStatus.ts';
import { StatusClient } from '../../src/chain/statusClient.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { STATUS_MESSAGE_KEYS } from '../../src/copy/en.ts';
import { manualTimers, memoryStorage } from '../helpers/fakeSession.ts';
import { sharedFloor } from '../helpers/floorStore.ts';

const NOW = 1_800_000_000;
const intent = (over: Partial<StatusIntent> = {}): StatusIntent => ({
  network: 'polkadex-testnet', sequence: 5, issuedAt: NOW - 60,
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
    const v = verifyStatus(file, { keys: KEYS, threshold: 2, network: 'polkadex-testnet', nowS: NOW, lastSeq: 4, verify, knownMessageKeys: STATUS_MESSAGE_KEYS });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(mayStart('swap', { kind: 'verified', body: v.body })).toBe(true);
    expect(mayStart('moveIn', { kind: 'verified', body: v.body })).toBe(false);
    expect(verifyStatus({ body, sigs: file.sigs.slice(0, 1) }, { keys: KEYS, threshold: 2, network: 'polkadex-testnet', nowS: NOW, lastSeq: -1, verify, knownMessageKeys: STATUS_MESSAGE_KEYS })).toEqual({ ok: false, reason: 'sig' });
    expect(verify(new TextEncoder().encode(body), file.sigs[0]!.sig, file.sigs[0]!.key)).toBe(false); // domain prefix is part of the signed bytes
  });
});

describe('intent', () => {
  test('parses unix seconds and UTC strings', () => {
    const r = parseIntent(intentText({ issuedAt: '2027-01-15T09:00:00Z', message: 'investigating' }));
    expect(r).toEqual({ ok: true, value: { ...intent(), issuedAt: 1_800_003_600, message: 'investigating' } });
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
    [intentText({ issuedAt: '2027-13-45T00:00Z' }), 'issuedAt'],
    [intentText({ poolOpen: 'yes' }), 'poolOpen must be true or false'],
    [intentText({ message: 'hello' }), 'message must be null or one of: investigating, maintenance'],
    [intentText({ message: 3 }), 'message must be'],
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
    expect(normal).toBe(`{"v":1,"network":"polkadex-testnet","seq":5,"issuedAt":${NOW - 60},"mode":"normal","off":[],"messageKey":null}`);
    expect(bodyFromIntent(intent())).toBe(normal);
    const maint = parseStatusBody(bodyFromIntent(intent({ poolOpen: false, message: 'maintenance' })))!;
    expect(maint).toMatchObject({ mode: 'maintenance', off: ['poolAdd'], messageKey: 'status.message.maintenance' });
    const halt = parseStatusBody(bodyFromIntent(intent({ swapsOpen: false, poolOpen: false, moveOpen: false })))!;
    expect(halt.mode).toBe('halt');
    expect(halt.off).toEqual(['swap', 'poolAdd', 'moveIn', 'moveOut', 'routeBuy', 'routeSell']);
  });
  test('describeBody reads it back in words, including halt, message and minCommit', () => {
    // A file signed before DECISIONS 263 may carry minCommit, so the summary still shows it.
    const lines = describeBody(JSON.stringify({ ...JSON.parse(bodyFromIntent(intent({ moveOpen: false, message: 'maintenance' }))), minCommit: 'abcdef0' }));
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
    expect(() => generateKeyPair('short')).toThrow(/at least 16/);
  });
  test('refuses files that are not ed25519 private keys', () => {
    expect(loadPrivateKey('hello', null)).toEqual({ ok: false, error: 'this file does not hold a private key' });
    expect(loadPrivateKey('-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n', null)).toEqual({ ok: false, error: 'could not read the private key' }); // secret-scan: test-fixture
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
    expect(err(combine([sa, sb], opts({ nowS: NOW - 3600 })))).toBe('the combined file would be refused by the app: its issuedAt is in the future');
  });
  test('a file combined long after it was signed is still one the app accepts: no expiry (DECISIONS 262)', () => {
    expect(combine([sa, sb], opts({ nowS: NOW + 400 * 86_400 })).ok).toBe(true);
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
  const opts = (over = {}) => ({ keys: KEYS, threshold: 2, network: 'polkadex-testnet' as const, verify: () => true, nowS: NOW, previous: null, minSeq: 0, ...over });
  const err = (r: ReturnType<typeof checkForPublish>) => (r.ok ? '' : r.error);
  // DECISIONS 264: the app refuses a file below the release minSeq as a rollback, so the tools refuse it by name.
  test('refuses a file below this release minSeq by name; at or above it passes', () => {
    expect(err(checkForPublish(file(5), opts({ minSeq: 6 })))).toBe('its sequence 5 is below minSeq 6 for polkadex-testnet in this checkout (src/config/networks.ts, DECISIONS 264): the app refuses it as a rollback');
    expect(checkForPublish(file(6), opts({ minSeq: 6 })).ok).toBe(true);
    expect(checkForPublish(file(7), opts({ minSeq: 6, previous: file(6) })).ok).toBe(true);
    expect(err(checkForPublish(file(5), opts({ minSeq: 6, verify: () => false })))).toContain('fewer than the required number of valid signatures');
  });
  test.each([-1, 1.5, NaN])('an unusable minSeq %s refuses every file', (minSeq) => {
    expect(err(checkForPublish(file(5), opts({ minSeq })))).toContain('minSeq');
  });
  test('accepts a fresh file and a redeploy of the same bytes', () => {
    expect(checkForPublish(file(5), opts()).ok).toBe(true);
    expect(checkForPublish(file(5), opts({ previous: file(5) })).ok).toBe(true);
    expect(checkForPublish(file(6), opts({ previous: file(5) })).ok).toBe(true);
    expect(checkForPublish(file(5), opts({ previous: 7 })).ok).toBe(true);
    expect(checkForPublish(file(5), opts({ previous: { body: '{}' } })).ok).toBe(true);
    expect(checkForPublish(file(5), opts({ previous: file(9, 'polkadex') })).ok).toBe(true);
  });
  test('refuses what the app refuses and a sequence that does not go up', () => {
    expect(err(checkForPublish(file(5), opts({ verify: () => false })))).toContain('fewer than the required number of valid signatures');
    expect(err(checkForPublish({}, opts()))).toContain('malformed');
    expect(err(checkForPublish(file(5), opts({ network: 'polkadex' })))).toContain('different network');
    expect(err(checkForPublish(file(5), opts({ nowS: NOW - 3600 })))).toContain('in the future');
    expect(err(checkForPublish(file(5), opts({ keys: [] })))).toContain('no status public keys');
    expect(err(checkForPublish(file(5), opts({ previous: file(6) })))).toBe('its sequence 5 is not higher than the last published 6');
    const same = file(5);
    expect(err(checkForPublish(file(5), opts({ previous: { ...same, body: same.body.replace('"normal"', '"normal" ') } })))).toContain('not higher');
  });
});

// Audit REL-5: the key file was PKCS#8 with PBKDF2 at 2048 iterations (a copied file fell to a GPU in
// hours). The new envelope is scrypt at N 2^17 or more and AES-256-GCM, versioned; old files still open.
describe('REL-5: status key files are encrypted with scrypt and AES-256-GCM in a versioned envelope', () => {
  const PASS = 'correct horse battery staple';
  const NEW_PASS = 'another long passphrase 42';
  const legacyPem = (pass: string) => generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: pass }) as string;
  /** An envelope built by hand, so a test can plant a weak or broken one. */
  function envelope(over: Record<string, unknown> = {}, pass = PASS, key = generateKeyPairSync('ed25519').privateKey) {
    const salt = randomBytes(16), iv = randomBytes(12);
    const N = (over.scryptN as number) ?? 2 ** 17, r = 8, p = 1;
    const k = scryptSync(pass, salt, 32, { N, r, p, maxmem: 512 * 1024 * 1024 });
    const aad = `polkapool-status-key/v2|scrypt|${N}|${r}|${p}|${salt.toString('base64')}|aes-256-gcm`;
    const c = createCipheriv('aes-256-gcm', k, iv); c.setAAD(Buffer.from(aad));
    const ct = Buffer.concat([c.update(key.export({ type: 'pkcs8', format: 'der' })), c.final()]);
    const body = { v: 2, kdf: 'scrypt', N, r, p, salt: salt.toString('base64'), cipher: 'aes-256-gcm', iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), ct: ct.toString('base64'), ...over };
    return `-----BEGIN POLKAPOOL STATUS KEY-----\n${Buffer.from(JSON.stringify(body)).toString('base64')}\n-----END POLKAPOOL STATUS KEY-----\n`;
  }

  test('a generated key parses as a v2 envelope with scrypt at N >= 2^17, AES-256-GCM, a 16 byte salt and a 12 byte iv', () => {
    const { pem } = generateKeyPair(PASS);
    expect(pem).toContain('-----BEGIN POLKAPOOL STATUS KEY-----');
    expect(pem).not.toContain('ENCRYPTED PRIVATE KEY');
    expect(pem).not.toContain('PRIVATE KEY-----\nMC4C'); // no raw PKCS#8 in the file
    const e = parseKeyEnvelope(pem);
    expect(e.ok).toBe(true);
    if (!e.ok) return;
    expect(e.value).toMatchObject({ v: 2, kdf: 'scrypt', cipher: 'aes-256-gcm', r: 8, p: 1 });
    expect(e.value.N).toBeGreaterThanOrEqual(2 ** 17);
    expect(Buffer.from(e.value.salt, 'base64')).toHaveLength(16);
    expect(Buffer.from(e.value.iv, 'base64')).toHaveLength(12);
    expect(KEY_KDF.N).toBe(2 ** 17);
    expect(isEncryptedKey(pem)).toBe(true);
    expect(isLegacyEncryptedKey(pem)).toBe(false);
  });
  test('two keys with the same passphrase get different salts', () => {
    const a = parseKeyEnvelope(generateKeyPair(PASS).pem), b = parseKeyEnvelope(generateKeyPair(PASS).pem);
    expect(a.ok && b.ok && a.value.salt !== b.value.salt).toBe(true);
  });
  test('it opens with the right passphrase and the same key comes back; a wrong passphrase is refused', () => {
    const g = generateKeyPair(PASS);
    const ok = loadPrivateKey(g.pem, PASS);
    expect(ok.ok && publicKeyHex(ok.value)).toBe(g.publicKey);
    expect(loadPrivateKey(g.pem, 'wrong passphrase!!!!')).toEqual({ ok: false, error: 'could not open the key: wrong passphrase?' });
  });
  test('the passphrase floor is 16 characters', () => {
    expect(MIN_PASSPHRASE_CHARS).toBe(16);
    expect(() => generateKeyPair('x'.repeat(15))).toThrow(/at least 16 characters/);
    expect(generateKeyPair('x'.repeat(16)).pem).toContain('POLKAPOOL STATUS KEY');
  });
  test('a bit flipped in the ciphertext or the tag is refused (GCM)', () => {
    const pem = envelope();
    const body = JSON.parse(Buffer.from(pem.split('\n')[1]!, 'base64').toString());
    const rewrite = (b: unknown) => `-----BEGIN POLKAPOOL STATUS KEY-----\n${Buffer.from(JSON.stringify(b)).toString('base64')}\n-----END POLKAPOOL STATUS KEY-----\n`;
    const ct = Buffer.from(body.ct, 'base64'); ct[0]! ^= 1;
    expect(loadPrivateKey(rewrite({ ...body, ct: ct.toString('base64') }), PASS)).toEqual({ ok: false, error: 'could not open the key: wrong passphrase?' });
    const tag = Buffer.from(body.tag, 'base64'); tag[0]! ^= 1;
    expect(loadPrivateKey(rewrite({ ...body, tag: tag.toString('base64') }), PASS)).toEqual({ ok: false, error: 'could not open the key: wrong passphrase?' });
    expect(loadPrivateKey(pem, PASS).ok).toBe(true);
  });
  test('an envelope with a weaker cost than this tool writes is refused, naming the setting', () => {
    const weak = loadPrivateKey(envelope({ N: 2 ** 14, scryptN: 2 ** 14 }), PASS);
    expect(weak).toEqual({ ok: false, error: 'this key file uses scrypt N=16384, weaker than the minimum 131072; make a new key with status-keygen.mjs' });
    expect(parseKeyEnvelope(envelope({ N: 2 ** 14, scryptN: 2 ** 14 })).ok).toBe(true); // parseable, refused at open
  });
  test.each([
    ['an excessive N (memory exhaustion)', { N: 2 ** 22 }, /N=4194304, above the maximum/],
    ['another KDF', { kdf: 'pbkdf2' }, /unsupported key file/],
    ['another cipher', { cipher: 'aes-256-cbc' }, /unsupported key file/],
    ['another version', { v: 3 }, /unsupported key file/],
    ['a short salt', { salt: Buffer.alloc(8).toString('base64') }, /unsupported key file/],
    ['a short iv', { iv: Buffer.alloc(8).toString('base64') }, /unsupported key file/],
    ['r other than 8', { r: 1 }, /unsupported key file/],
    ['a short tag', { tag: Buffer.alloc(8).toString('base64') }, /unsupported key file/],
  ])('an envelope with %s is refused', (_n, over, msg) => {
    const r = loadPrivateKey(envelope(over), PASS);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(msg);
  });
  test('a damaged envelope (not base64 JSON, not an object) is refused', () => {
    const wrap = (inner: string) => `-----BEGIN POLKAPOOL STATUS KEY-----\n${inner}\n-----END POLKAPOOL STATUS KEY-----\n`;
    expect(loadPrivateKey(wrap('!!!'), PASS)).toEqual({ ok: false, error: 'could not read the private key' });
    expect(loadPrivateKey(wrap(Buffer.from('[1]').toString('base64')), PASS)).toEqual({ ok: false, error: 'could not read the private key' });
    expect(parseKeyEnvelope('hello')).toEqual({ ok: false, error: 'this file does not hold an encrypted status key' });
    expect(loadPrivateKey(wrap(Buffer.from(JSON.stringify({ v: 2, kdf: 'scrypt', cipher: 'aes-256-gcm', N: 2 ** 17, r: 8, p: 1, salt: 'AAAAAAAAAAAAAAAAAAAAAA==', iv: 'AAAAAAAAAAAAAAAA', tag: 'AAAAAAAAAAAAAAAAAAAAAA==', ct: '' })).toString('base64')), PASS).ok).toBe(false);
  });
  test('a decrypted payload that is not an ed25519 key is refused', () => {
    const x = generateKeyPairSync('x25519').privateKey;
    expect(loadPrivateKey(envelope({}, PASS, x as never), PASS)).toEqual({ ok: false, error: 'this key is not an ed25519 status key' });
  });

  describe('old files (PBKDF2 2048, PKCS#8) still open, with a warning, and can be re-encrypted', () => {
    test('a legacy file opens with its passphrase and is recognised as legacy', () => {
      const pem = legacyPem(PASS);
      expect(isLegacyEncryptedKey(pem)).toBe(true);
      expect(isEncryptedKey(pem)).toBe(true);
      expect(loadPrivateKey(pem, PASS).ok).toBe(true);
      expect(loadPrivateKey(pem, 'not the passphrase!!').ok).toBe(false);
      expect(isLegacyEncryptedKey(A.pem)).toBe(false);
    });
    test('the notice says why and names the command', () => {
      const t = legacyKeyNotice().join('\n');
      expect(t).toMatch(/WARNING: this key file uses the old, weak protection \(PBKDF2, 2048 rounds\)/);
      expect(t).toContain('status-rewrap.mjs');
    });
    test('rewrap turns a legacy file into a v2 envelope with the same key, under a new passphrase', () => {
      const g = generateKeyPairSync('ed25519');
      const old = g.privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: PASS }) as string;
      const r = rewrapKey(old, PASS, NEW_PASS);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(isLegacyEncryptedKey(r.value)).toBe(false);
      expect(parseKeyEnvelope(r.value).ok).toBe(true);
      const opened = loadPrivateKey(r.value, NEW_PASS);
      expect(opened.ok && publicKeyHex(opened.value)).toBe(publicKeyHex(g.privateKey));
      expect(loadPrivateKey(r.value, PASS).ok).toBe(false);
    });
    test('rewrap also works from v2 to v2 (a passphrase change) and keeps the key', () => {
      const g = generateKeyPair(PASS);
      const r = rewrapKey(g.pem, PASS, NEW_PASS);
      expect(r.ok).toBe(true);
      const opened = r.ok ? loadPrivateKey(r.value, NEW_PASS) : r;
      expect(opened.ok && publicKeyHex(opened.value)).toBe(g.publicKey);
    });
    test('rewrap refuses a wrong old passphrase, a short new one, a test key and an unencrypted key', () => {
      expect(rewrapKey(legacyPem(PASS), 'wrong passphrase!!!!', NEW_PASS)).toEqual({ ok: false, error: 'could not open the key: wrong passphrase?' });
      expect(rewrapKey(legacyPem(PASS), PASS, 'short')).toEqual({ ok: false, error: 'the new passphrase must be at least 16 characters' });
      expect(rewrapKey(A.pem, null, NEW_PASS)).toEqual({ ok: false, error: 'this is a test key or an unencrypted key; there is nothing to re-wrap' });
      const plain = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
      expect(rewrapKey(plain, null, NEW_PASS)).toEqual({ ok: false, error: 'this is a test key or an unencrypted key; there is nothing to re-wrap' });
      expect(rewrapKey('hello', PASS, NEW_PASS)).toEqual({ ok: false, error: 'this file does not hold a private key' });
    });
  });
});

// CEO decision 2026-11-26 (DECISIONS 262): an intent has no expiresAt, and one that still has it is refused by name.
describe('an intent has no expiry', () => {
  const plainIntent = (over: Record<string, unknown> = {}) => { const o: Record<string, unknown> = { ...intent(), ...over }; delete o.expiresAt; return JSON.stringify(o); };
  test('an intent without expiresAt gives a body without it', () => {
    const r = parseIntent(plainIntent());
    expect(r.ok).toBe(true);
    expect(JSON.parse(bodyFromIntent((r as { value: StatusIntent }).value))).not.toHaveProperty('expiresAt');
  });
  test('an intent that still has expiresAt is refused with its own line', () => {
    expect(parseIntent(intentText({ expiresAt: NOW + 3600 }))).toEqual({ ok: false, error: expect.stringMatching(/^expiresAt is gone/) });
  });
});

// DECISIONS 263: the app ignores minCommit, so an intent that still has it is refused by name, like expiresAt.
describe('an intent has no minCommit', () => {
  test('an intent that still has minCommit is refused with its own line', () => {
    for (const minCommit of ['abc1234', 'ABC1234', 7]) {
      expect(parseIntent(intentText({ minCommit }))).toEqual({ ok: false, error: expect.stringMatching(/^minCommit is gone/) });
    }
  });
});

// DECISIONS 262: the files signed before the change carry expiresAt. Their signature files still parse and combine,
// the combined file keeps the exact body that was signed, and the publish check takes it and reads the floor from it.
describe('files signed before the change still carry expiresAt', () => {
  const legacy = (seq: number) => legacyBody({ seq, issuedAt: NOW - 8 * 86_400, expiresAt: NOW - 86_400, mode: 'maintenance', off: ['moveIn', 'moveOut', 'routeBuy', 'routeSell'] });
  const file = (body: string) => legacyStatusFile(body, [A.pem, B.pem]);
  test('their signature files parse and combine into a file with the exact signed body, which the app accepts a year after its expiresAt', async () => {
    const verify = await statusVerifier(), nowS = NOW + 365 * 86_400;
    const sigs = [A, B].map((h) => parseSigFile(JSON.stringify(legacySigFile(legacy(2), h.pem))));
    expect(sigs.map((s) => s.ok)).toEqual([true, true]);
    const r = combine(sigs.flatMap((s) => (s.ok ? [s.value] : [])), { keys: KEYS, threshold: 2, network: 'polkadex-testnet', verify, nowS });
    expect(r.ok && r.value.file).toEqual(file(legacy(2)));
    const v = verifyStatus(file(legacy(2)), { keys: KEYS, threshold: 2, network: 'polkadex-testnet', nowS, lastSeq: 1, verify, knownMessageKeys: STATUS_MESSAGE_KEYS });
    expect(v.ok && mayStart('swap', { kind: 'verified', body: v.body })).toBe(true);
    expect(v.ok && mayStart('moveIn', { kind: 'verified', body: v.body })).toBe(false);
    expect(describeBody(legacy(2)).join('\n')).toMatch(/^mode: +maintenance$/m);
  });
  test('the publish check takes one, a new file goes over one, and the sequence floor is read from one', () => {
    const opts = (previous: unknown) => ({ keys: KEYS, threshold: 2, network: 'polkadex-testnet' as const, verify: () => true, nowS: NOW, previous });
    expect(checkForPublish(file(legacy(2)), opts(file(legacy(1))))).toMatchObject({ ok: true, value: { seq: 2 } });
    const fresh = (seq: number) => { const body = bodyFromIntent(intent({ sequence: seq })); return { body, sigs: [signBody(body, A.key), signBody(body, B.key)].map(({ key, sig }) => ({ key, sig })) }; };
    expect(JSON.parse(fresh(3).body)).not.toHaveProperty('expiresAt');
    expect(checkForPublish(fresh(3), opts(file(legacy(2)))).ok).toBe(true);
    expect(checkForPublish(file(legacy(1)), opts(file(legacy(2))))).toEqual({ ok: false, error: 'its sequence 1 is not higher than the last published 2' });
    expect(checkForPublish(fresh(2), opts(file(legacy(2))))).toEqual({ ok: false, error: 'its sequence 2 is not higher than the last published 2' });
  });
});

// Second review of #143 (thread on lib/status.ts:342): the app refuses a message key it has no copy for, and a file
// made with an older checkout can name a key this one retired. The app, combine and the publish check refuse it for the
// same reason (schema, which the tools word as malformed), and a key the app knows passes all three.
describe('a message key the app does not know is refused alike by the app, combine and the publish check', () => {
  async function threeWays(messageKey: string) {
    const body = JSON.stringify({ v: 1, network: 'polkadex-testnet', seq: 7, issuedAt: NOW - 60, mode: 'maintenance', off: ['poolAdd'], messageKey });
    const sigFiles = [signBody(body, A.key), signBody(body, B.key)], file: StatusFile = { body, sigs: sigFiles.map(({ key, sig }) => ({ key, sig })) };
    const opts = { keys: KEYS, threshold: 2, network: 'polkadex-testnet' as const, verify: await statusVerifier(), nowS: NOW };
    const app = new StatusClient({ net: { ...TESTNET, status: { ...TESTNET.status, publicKeys: [A.publicKey, B.publicKey, C.publicKey] as const, minSeq: 0 } }, storage: memoryStorage(),
      floorStore: sharedFloor().store, load: async () => file, verifier: statusVerifier, now: () => NOW * 1000, ...manualTimers() });
    app.start(); await app.refresh(); const state = app.getSnapshot(); app.stop();
    return { state, combined: combine(sigFiles, opts), published: checkForPublish(file, { ...opts, previous: null }) };
  }
  test('a retired key: the app finds the file not in the expected form, and combine and the publish check refuse it as malformed', async () => {
    expect(await threeWays('status.message.retired')).toEqual({
      state: { kind: 'unverified', reason: 'schema' },
      combined: { ok: false, error: 'the combined file would be refused by the app: the file or its body is malformed' },
      published: { ok: false, error: 'the app would refuse this status file: the file or its body is malformed' },
    });
  });
  test('a key the app knows passes all three', async () => {
    const r = await threeWays('status.message.maintenance');
    expect(r.state).toMatchObject({ kind: 'verified', body: { seq: 7, messageKey: 'status.message.maintenance' } });
    expect([r.combined.ok, r.published.ok]).toEqual([true, true]);
  });
});
