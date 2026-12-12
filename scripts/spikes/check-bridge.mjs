// Read-only route readiness check. No wallet, signer or transaction submission.
import { lookup } from 'node:dns/promises';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { TESTNET } from '../../src/config/networks.ts';
import { withRpcOverride } from '../../src/config/rpcOverride.ts';
import { browserDeps, connectPolkadex } from '../../src/chain/client.ts';
import { createBridgeChain } from '../../src/bridge/polkadex.ts';
import { EvmBridge, publicRpc } from '../../src/bridge/evm.ts';
import { asciiHex, bytesCall, call, returnedAddress, uint } from '../../src/bridge/abi.ts';

let client;
const deadline = setTimeout(() => { console.error('Bridge diagnosis exceeded 90 seconds.'); process.exit(1); }, 90_000);
try {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const env = loadEnv('development', root, 'VITE_POLKADEX_RPC_URL');
  const net = withRpcOverride(TESTNET, process.env.VITE_POLKADEX_RPC_URL ?? env.VITE_POLKADEX_RPC_URL);
  const bridge = net.bridge, usdtAsset = net.assets.USDT, endpoint = net.rpc.endpoints[0];
  if (!bridge || !usdtAsset || endpoint === undefined) throw new Error('This network has no bridge, no USDT asset or no endpoint configured; there is nothing to check.');
  console.log(`Polkadex: ${endpoint}\nSepolia: ${bridge.rpcUrl}`);
  await lookup(new URL(endpoint).hostname);
  client = await connectPolkadex(net, browserDeps(console.log));
  console.log(`Genesis: ${client.api().genesisHash.toHex()}\nRuntime: ${client.api().runtimeVersion.specVersion}`);
  const chain = createBridgeChain(client);
  const evm = new EvmBridge(bridge, publicRpc(bridge.rpcUrl));
  await evm.identity();
  console.log(`Sepolia chain ID: ${bridge.chainId}`);
  for (const asset of /** @type {const} */ (['PDEX', 'USDT'])) {
    try {
      const r = await chain.route(asset), token = await evm.checkRoute(r);
      const fee = await evm.read(r.contract, bytesCall('feeOf(bytes)', asciiHex(bridge.stateMachine)));
      if (uint(fee) !== 1n || uint(fee, 2) === 0n) throw new Error('Sepolia fee or amount unit is unset');
      const collector = returnedAddress(await evm.read(r.contract, call('feeCollector()')));
      // The host has no per-byte fee to read: it charges a request only its relayer fee (issue #193, DECISIONS 284).
      console.log(JSON.stringify({ asset, localAssetId: r.assetId, localDecimals: r.localDecimals, evmDecimals: r.evmDecimals,
        token, hft: r.contract, host: bridge.host, polkadexFee: r.tokenFee.toString(), polkadexCollector: r.collector,
        sepoliaFee: uint(fee, 1).toString(), sepoliaUnit: uint(fee, 2).toString(), sepoliaCollector: collector,
        configuredRelayerFee: bridge.relayerFee.toString() }, null, 2));
      console.log(`${asset}: registration and fee checks passed. Wallet balances and send simulation are checked in the app.`);
    } catch (e) {
      process.exitCode = 1;
      console.error(`${asset}: NOT READY: ${e instanceof Error ? e.message : String(e)}`);
      if (asset === 'USDT') console.error(`The swap uses asset ${usdtAsset.assetsPalletId}; another token named USDT is not a substitute.`);
    }
  }
  console.log('Read-only check complete. No transaction was sent.');
} catch (e) { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = 1; }
finally { try { await client?.close(); } finally { clearTimeout(deadline); } }
