// Used by csp-present.sh. Run with: node --experimental-strip-types
// Compares the connect-src of the built page with the list computed from the
// network config (src/config/csp.ts connectSources), the same list the build
// put there: an entry the config does not produce, or a configured endpoint
// that is missing, is a problem. Arguments: the repository root being
// checked (for dist/version.json and the optional RPC override env file) and
// the connect-src directive as found in dist/index.html.
// Prints one problem per line and exits 0 (the shell turns each into a FAIL);
// exits 2 when it cannot work out the expected list.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadEnv } from 'vite';
import { connectProblems, connectSources } from '../../src/config/csp.ts';
import { getNetwork, parseNetworkId } from '../../src/config/networks.ts';
import { withRpcOverride } from '../../src/config/rpcOverride.ts';

const root = process.argv[2] ?? '.';
const directive = process.argv[3] ?? '';

let networkName: unknown;
try {
  networkName = (JSON.parse(readFileSync(join(root, 'dist', 'version.json'), 'utf8')) as { network?: unknown }).network;
} catch {
  console.error('dist/version.json is missing or unreadable, so the network of this build is unknown');
  process.exit(2);
}
const id = typeof networkName === 'string' ? parseNetworkId(networkName) : null;
if (!id) {
  console.error(`dist/version.json names the network ${JSON.stringify(networkName)}, which is not a configured network`);
  process.exit(2);
}
// The same override postbuild.mjs and vite.config.ts apply (a testnet build only).
const rpc = process.env['VITE_POLKADEX_RPC_URL'] ?? loadEnv('production', root, 'VITE_POLKADEX_RPC_URL')['VITE_POLKADEX_RPC_URL'] ?? null;
let net;
try {
  net = withRpcOverride(getNetwork(id), rpc);
} catch (e) {
  console.error(`the RPC override is refused for ${id}: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(2);
}
const built = directive.split(/\s+/).filter((s) => s !== '' && s !== 'connect-src');
for (const p of connectProblems(built, connectSources(net))) console.log(p);
