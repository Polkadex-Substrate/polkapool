// Release person: assemble two (or three) signature files into status.json.
// Checks every signature against the configured public keys with the same
// verifier the app uses, and refuses anything the app would refuse.
//
//   node --experimental-strip-types scripts/release/status-combine.mjs --network polkadex-testnet --out status.json sig-a.json sig-b.json
import { parseArgs } from 'node:util';
import { statusVerifier } from '../../src/chain/statusVerify.ts';
import { combine, describeBody, parseSigFile, statusFileText } from './lib/status.ts';
import { die, note, parseNetwork, readText, resolveKeys, writeNew } from './lib/cli.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  network: { type: 'string' }, out: { type: 'string' }, keys: { type: 'string' },
} });
const network = parseNetwork(values.network);
const keys = resolveKeys(network, values.keys);
if (positionals.length < 2) die('give at least two signature files');
const sigs = positionals.map((p) => {
  const r = parseSigFile(readText(p, 'a signature file'));
  if (!r.ok) die(`${p}: ${r.error}`);
  return r.value;
});
const r = combine(sigs, { keys, threshold: 2, network, verify: await statusVerifier(), nowS: Math.floor(Date.now() / 1000) });
if (!r.ok) die(r.error);
for (const l of describeBody(r.value.file.body)) note(`  ${l}`);
note(`Signed by ${r.value.signers.length} of 3 keys: ${r.value.signers.join(', ')}`);
writeNew(values.out, statusFileText(r.value.file));
if (values.out) note(`Wrote ${values.out}. Check it with status-verify.mjs, then deploy it (docs/RELEASE.md).`);
