// Key ceremony and every status change: run by a key holder on their OWN
// machine. Reads an intent file (what the switch should say), shows it in
// plain words, and signs the exact body with your secret key. Every holder
// signs the SAME intent file; compare the "body sha256" line by phone.
//
//   node --experimental-strip-types scripts/release/status-sign.mjs --intent intent.json --key ~/polkapool-status-testnet.pem --out sig-yourname.json
//
// Intent file fields: network, sequence (higher than the last published),
// issuedAt, expiresAt (at most 7 days later; unix seconds or
// "2026-11-04T09:00:00Z"), swapsOpen, poolOpen, moveOpen (true or false),
// message (null or a status.message.* name such as "maintenance").
// The signature file holds no secret; send it to the release person.
import { parseArgs } from 'node:util';
import { bodyFromIntent, describeBody, isEncryptedKey, isLegacyEncryptedKey, isTestKey, legacyKeyNotice, loadPrivateKey, parseIntent, publicKeyHex, rewrapKey, signBody } from './lib/status.ts';
import { askConfirm, askHidden, askNewPassphrase, die, insideGitTree, note, readText, resolveKeys, writeNew } from './lib/cli.mjs';

const { values } = parseArgs({ options: {
  intent: { type: 'string' }, key: { type: 'string' }, out: { type: 'string' }, keys: { type: 'string' }, yes: { type: 'boolean', default: false },
} });
if (!values.intent || !values.key) die('--intent <file> and --key <file> are required');
const parsed = parseIntent(readText(values.intent, 'the intent file'));
if (!parsed.ok) die(`intent file: ${parsed.error}`);
const intent = parsed.value;
const keys = resolveKeys(intent.network, values.keys);
const body = bodyFromIntent(intent);
note('You are about to sign this status:');
for (const l of describeBody(body)) note(`  ${l}`);
if (intent.expiresAt * 1000 <= Date.now()) die('this status has already expired; change expiresAt');

const pem = readText(values.key, 'the key file');
const passphrase = isEncryptedKey(pem) ? await askHidden('Key passphrase: ') : null;
const key = loadPrivateKey(pem, passphrase);
if (!key.ok) die(key.error);
if (isLegacyEncryptedKey(pem)) {
  for (const l of legacyKeyNotice()) note(l);
  const copy = `${values.key}.v2`;
  if (!values.yes && !insideGitTree(copy) && (await askConfirm('Type REWRAP to save a stronger copy now (next to this file, ending .v2): ', 'REWRAP'))) {
    const wrapped = rewrapKey(pem, passphrase, await askNewPassphrase());
    if (!wrapped.ok) die(wrapped.error);
    writeNew(copy, wrapped.value, 0o600);
    note(`Saved ${copy}. Check it, then replace the old file and its backups with it.`);
  }
}
if (isTestKey(pem)) note('WARNING: this is a TEST KEY (POLKAPOOL_TEST_SIGNER). The app will not accept it for a real network.');
const pub = publicKeyHex(key.value);
if (!keys.some((k) => k.toLowerCase() === pub)) die(`your key ${pub} is not one of the configured status keys for ${intent.network}`);
if (!values.yes && !(await askConfirm('Type SIGN to sign it: ', 'SIGN'))) die('not signed');
writeNew(values.out, `${JSON.stringify(signBody(body, key.value), null, 2)}\n`);
note(`Signed with ${pub}.${values.out ? ` Signature saved to ${values.out}; send that file to the release person.` : ''}`);
