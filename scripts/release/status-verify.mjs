// Anyone: would the app accept this status file right now? Uses the app's own
// rules and verifier, and this checkout's status.minSeq for the network: a
// file below it is refused by name, as the app refuses it as a rollback
// (DECISIONS 264). Exit 0 = yes, 1 = no (the reason is printed).
//
//   node --experimental-strip-types scripts/release/status-verify.mjs --network polkadex-testnet status.json
//
// --previous f   also fail when its sequence is not higher than file f's
// --print-sequence  after successful verification print only the proposed sequence on stdout,
//                   or the KV floor with --strict-previous. The human summary stays on stderr.
// --current      label the previous file as current (KV or live read), never for local history
// --min-commit   print only the body's minCommit (nothing when it has none) and stop;
//                status-publish.sh reads it here, from the app's own parser
// --strict-previous  f must exist and be a status file for this network (the
//                sequence floor is read, never skipped; status-publish.sh uses
//                it for the value in KV)
import { parseArgs } from 'node:util';
import { existsSync, readFileSync } from 'node:fs';
import { statusVerifier } from '../../src/chain/statusVerify.ts';
import { checkForPublish, describeBody, reopenedCountries } from './lib/status.ts';
import { parseStatusBody } from '../../src/core/status/statusFile.ts';
import { NETWORKS } from '../../src/config/networks.ts';
import { die, note, parseNetwork, readText, resolveKeys } from './lib/cli.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  'print-sequence': { type: 'boolean', default: false },
  current: { type: 'boolean', default: false },
  network: { type: 'string' }, keys: { type: 'string' }, previous: { type: 'string' }, 'strict-previous': { type: 'boolean', default: false }, 'min-commit': { type: 'boolean', default: false },
} });
const network = parseNetwork(values.network);
const keys = resolveKeys(network, values.keys);
if (positionals.length !== 1) die('give exactly one status file');
const filePath = positionals[0] ?? '';
/** @type {any} */
let file;
try { file = JSON.parse(readText(filePath, 'the status file')); } catch { die(`${filePath} is not valid JSON`); }
if (values['min-commit']) {
  const body = file && typeof file.body === 'string' ? parseStatusBody(file.body) : null;
  process.stdout.write(body?.minCommit ?? '');
  process.exit(0);
}
/** @type {any} */
let previous = null;
const previousLabel = values.current ? 'Current' : 'Previous';
if (values.previous && existsSync(values.previous)) {
  try {
    previous = JSON.parse(readFileSync(values.previous, 'utf8'));
  } catch (error) {
    note(`${previousLabel} sequence: unavailable`);
    if (error instanceof SyntaxError) die(`${values.previous} is not valid JSON`);
    die(`cannot read the previous status file at ${values.previous}`);
  }
}
const prevBody = previous && typeof previous.body === 'string' ? parseStatusBody(previous.body) : null;
if (values.previous) {
  // This is the same-network floor from the body, not an assertion about its signatures.
  const sequence = prevBody && prevBody.network === network ? prevBody.seq : 'unavailable';
  note(`${previousLabel} sequence: ${sequence}`);
}
let strictSequence;
if (values['strict-previous']) {
  if (!values.previous || !existsSync(values.previous)) die('--strict-previous needs --previous <an existing file>');
  if (!prevBody || prevBody.network !== network) die(`${values.previous} is not a status file for ${network}; the sequence floor cannot be read from it`);
  strictSequence = prevBody.seq;
}
const r = checkForPublish(file, { keys, threshold: 2, network, verify: await statusVerifier(), nowS: Math.floor(Date.now() / 1000), previous, minSeq: NETWORKS[network].status.minSeq });
if (!r.ok) die(`${filePath}: ${r.error}`);
if (values.previous) note('Proposed status file');
for (const l of describeBody(file.body)) note(`  ${l}`);
const reopened = reopenedCountries(prevBody, r.value);
if (reopened) note(reopened);
if (values['print-sequence']) {
  process.stdout.write(String(strictSequence ?? r.value.seq));
} else process.stdout.write(`OK   ${filePath}: the app accepts this status file for ${network}\n`);
