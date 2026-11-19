// Key ceremony, step 1, run by EACH key holder on their OWN machine, offline
// if possible. Makes one ed25519 status key, writes the secret half to a file
// you choose (outside any git repository, never overwritten, mode 0600,
// encrypted with a passphrase you type: scrypt and AES-256-GCM, audit REL-5),
// and prints ONLY the public key.
// Read that one line to the release person; it goes into
// src/config/statusKeys.ts. Nothing is sent anywhere.
//
//   node --experimental-strip-types scripts/release/status-keygen.mjs --network polkadex-testnet --out ~/polkapool-status-testnet.pem
//
// --test-key makes an UNENCRYPTED throwaway key marked POLKAPOOL_TEST_SIGNER,
// for tests and drills only. The guard no-test-signer fails a build that contains one.
import { parseArgs } from 'node:util';
import { generateKeyPair, MIN_PASSPHRASE_CHARS } from './lib/status.ts';
import { askHidden, die, insideGitTree, note, parseNetwork, writeNew } from './lib/cli.mjs';

const { values } = parseArgs({ options: { network: { type: 'string' }, out: { type: 'string' }, 'test-key': { type: 'boolean', default: false } } });
const network = parseNetwork(values.network);
if (!values.out) die('--out <file> is required: where to keep your secret key, outside this repository (for example ~/polkapool-status-testnet.pem)');
if (insideGitTree(values.out)) die(`${values.out} is inside a git repository; keep the secret key outside any repository`);

/** @type {string | null} */
let passphrase = null;
if (!values['test-key']) {
  note(`Choose a passphrase of at least ${MIN_PASSPHRASE_CHARS} characters. Write it down and keep it apart from the key file.`);
  passphrase = await askHidden('Passphrase: ');
  if (passphrase.length < MIN_PASSPHRASE_CHARS) die(`the passphrase must be at least ${MIN_PASSPHRASE_CHARS} characters`);
  const again = await askHidden('Same passphrase again: ');
  if (again !== passphrase) die('the two passphrases differ; nothing was written');
}
const { publicKey, pem } = generateKeyPair(passphrase);
writeNew(values.out, pem, 0o600);
note(`Secret key saved to ${values.out} (only you can read it). Back it up offline. Never send it to anyone.`);
if (values['test-key']) note('THIS IS A TEST KEY (unencrypted, marked POLKAPOOL_TEST_SIGNER). Never use it for a real status file.');
note(`Your public key for a ${network} status slot is the line below. Send this line, and only this line.`);
process.stdout.write(`${publicKey}\n`);
