// Used by mainnet-nulls.sh. Run with: node --experimental-strip-types
// Reads the real config modules (no copy of the values) and prints every
// required value that is still null. Argument: the network being released.
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const root = process.argv[2] ?? '.';
const releasing = process.argv[3] ?? 'polkadex-testnet';
const networks = await import(pathToFileURL(join(root, 'src/config/networks.ts')).href);
const validate = await import(pathToFileURL(join(root, 'src/config/validate.ts')).href);

const mainNulls: string[] = validate.requiredNulls(networks.MAINNET);
const testNulls: string[] = validate.requiredNulls(networks.TESTNET).filter((n: string) => n !== 'status.publicKeys');
const shape: string[] = [...validate.validateConfig(networks.MAINNET).map((p: string) => `mainnet: ${p}`), ...validate.validateConfig(networks.TESTNET).map((p: string) => `testnet: ${p}`)];

let failed = 0;
for (const p of shape) { console.log(`FAIL mainnet-nulls: config shape problem: ${p}`); failed++; }
if (releasing === 'polkadex') {
  for (const n of mainNulls) { console.log(`FAIL mainnet-nulls: mainnet value ${n} is null; a mainnet release is blocked until it is filled from governance output (LLD 3.2)`); failed++; }
} else {
  for (const n of testNulls) { console.log(`FAIL mainnet-nulls: testnet value ${n} is null`); failed++; }
}
if (failed) {
  console.log(`FAIL mainnet-nulls: ${failed} problem(s) for a ${releasing} release.`);
  process.exit(1);
}
console.log(`OK   mainnet-nulls: ${releasing} release allowed; mainnet still has ${mainNulls.length} null value(s) (${mainNulls.join(', ') || 'none'}), so a mainnet release stays blocked`);
