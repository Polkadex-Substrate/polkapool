// Read-only diagnosis using the same public endpoint override as the app.
import { lookup } from 'node:dns/promises';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { getNetwork, parseNetworkId } from '../../src/config/networks.ts';
import { withRpcOverride } from '../../src/config/rpcOverride.ts';
import { STARTUP_CAP_MS, browserDeps, connectPolkadex } from '../../src/chain/client.ts';

/** @type {Awaited<ReturnType<typeof connectPolkadex>> | undefined} */
let client;
// The app's own startup cap, with 15 s more for the runtime subscription.
const limitMs = STARTUP_CAP_MS + 15_000;
const deadline = setTimeout(() => {
  console.error(`Connection check exceeded ${limitMs / 1000} seconds. The endpoint did not finish answering.`);
  process.exit(1);
}, limitMs);
try {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const env = loadEnv(process.env.MODE ?? 'development', root, 'VITE_POLKADEX_RPC_URL');
  const id = parseNetworkId(process.env.NETWORK ?? 'polkadex-testnet');
  if (!id) throw new Error('NETWORK must be polkadex-testnet or polkadex.');
  const net = withRpcOverride(getNetwork(id), process.env.VITE_POLKADEX_RPC_URL ?? env.VITE_POLKADEX_RPC_URL);
  const endpoint = net.rpc.endpoints[0];
  if (endpoint === undefined) throw new Error('This network has no endpoint configured.');
  console.log(`Network: ${id}\nConnection address: ${endpoint}`);
  const host = new URL(endpoint).hostname;
  try { await lookup(host); } catch (e) { throw new Error(`DNS lookup failed for ${host}: ${e instanceof Error ? ('code' in e ? e.code : undefined) ?? e.message : String(e)}`); }
  console.log('DNS resolved. Opening the websocket and reading runtime metadata...');
  client = await connectPolkadex(net, browserDeps((line) => console.log(line)));
  const api = client.api();
  const genesis = api.genesisHash.toHex();
  console.log(`Chain genesis: ${genesis}\nRuntime version: ${api.runtimeVersion.specVersion}`);
  if (!net.genesisHash || genesis.toLowerCase() !== net.genesisHash.toLowerCase()) {
    throw new Error('The endpoint serves a different chain from the configured network. Do not disable the chain check.');
  }
  if (net.minSpecVersion !== null && Number(api.runtimeVersion.specVersion.toString()) < net.minSpecVersion) {
    throw new Error(`Runtime is older than the required version ${net.minSpecVersion}.`);
  }
  console.log('Connection, runtime subscription and chain identity verified. No transaction was sent.');
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
} finally {
  try { await client?.close(); } finally { clearTimeout(deadline); }
}
