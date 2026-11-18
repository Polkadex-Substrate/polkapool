// Re-encrypts a status key file under the current protection (scrypt N 2^17 and
// AES-256-GCM, audit REL-5), or changes its passphrase. Run by a key holder on
// their OWN machine. Reads an older key file (PBKDF2, 2048 rounds) or a current
// one, asks for its passphrase and a new one, and writes a NEW file; it never
// overwrites or deletes anything. The public key does not change, so no
// configuration changes. Check the new file with status-sign.mjs, then replace
// the old file (and its backups) with it.
//
//   node --experimental-strip-types scripts/release/status-rewrap.mjs --key ~/polkapool-status-testnet.pem --out ~/polkapool-status-testnet.v2.pem
import { parseArgs } from 'node:util';
import { existsSync } from 'node:fs';
import { isEncryptedKey, publicKeyHex, loadPrivateKey, rewrapKey } from './lib/status.ts';
import { askHidden, askNewPassphrase, die, insideGitTree, note, readText, writeNew } from './lib/cli.mjs';

const { values } = parseArgs({ options: { key: { type: 'string' }, out: { type: 'string' } } });
if (!values.key || !values.out) die('--key <file> and --out <file> are required');
if (insideGitTree(values.out)) die(`${values.out} is inside a git repository; keep the secret key outside any repository`);
if (existsSync(values.out)) die(`${values.out} already exists; choose a new file name`);
const pem = readText(values.key, 'the key file');
if (!isEncryptedKey(pem)) die('this is a test key or an unencrypted key; there is nothing to re-wrap');
const old = await askHidden('Current key passphrase: ');
const opened = loadPrivateKey(pem, old);
if (!opened.ok) die(opened.error);
const fresh = await askNewPassphrase();
const wrapped = rewrapKey(pem, old, fresh);
if (!wrapped.ok) die(wrapped.error);
writeNew(values.out, wrapped.value, 0o600);
note(`Saved to ${values.out} (only you can read it). Public key ${publicKeyHex(opened.value)} is unchanged.`);
note('Check it by signing something with it, then replace the old file and its backups. Never send it to anyone.');
