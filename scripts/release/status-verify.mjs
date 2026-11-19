// Anyone: would the app accept this status file right now? Uses the app's own
// rules and verifier. Exit 0 = yes, 1 = no (the reason is printed).
//
//   node --experimental-strip-types scripts/release/status-verify.mjs --network polkadex-testnet status.json
//
// --min-hours N  also fail when it expires within N hours (deploy uses 24)
// --previous f   also fail when its sequence is not higher than file f's
// --min-commit   print only the body's minCommit (nothing when it has none) and stop;
//                status-publish.sh reads it here, from the app's own parser
// --strict-previous  f must exist and be a status file for this network (the
//                sequence floor is read, never skipped; status-publish.sh uses
//                it for the value in KV)
import { parseArgs } from 'node:util';
import { existsSync } from 'node:fs';
import { statusVerifier } from '../../src/chain/statusVerify.ts';
import { checkForPublish, describeBody } from './lib/status.ts';
import { parseStatusBody } from '../../src/core/status/statusFile.ts';
import { die, note, parseNetwork, readText, resolveKeys } from './lib/cli.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  network: { type: 'string' }, keys: { type: 'string' }, 'min-hours': { type: 'string', default: '0' }, previous: { type: 'string' }, 'strict-previous': { type: 'boolean', default: false }, 'min-commit': { type: 'boolean', default: false },
} });
const network = parseNetwork(values.network);
const keys = resolveKeys(network, values.keys);
if (positionals.length !== 1) die('give exactly one status file');
const minHours = Number(values['min-hours']);
if (!Number.isFinite(minHours) || minHours < 0) die('--min-hours must be a number, 0 or more');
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
if (values.previous && existsSync(values.previous)) {
  try { previous = JSON.parse(readText(values.previous, 'the previous status file')); } catch { die(`${values.previous} is not valid JSON`); }
}
if (values['strict-previous']) {
  if (!values.previous || !existsSync(values.previous)) die('--strict-previous needs --previous <an existing file>');
  const prevBody = previous && typeof previous.body === 'string' ? parseStatusBody(previous.body) : null;
  if (!prevBody || prevBody.network !== network) die(`${values.previous} is not a status file for ${network}; the sequence floor cannot be read from it`);
}
const r = checkForPublish(file, { keys, threshold: 2, network, verify: await statusVerifier(), nowS: Math.floor(Date.now() / 1000), minRemainingS: Math.round(minHours * 3600), previous });
if (!r.ok) die(`${filePath}: ${r.error}`);
for (const l of describeBody(file.body)) note(`  ${l}`);
process.stdout.write(`OK   ${filePath}: the app accepts this status file for ${network}\n`);
