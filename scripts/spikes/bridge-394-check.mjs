#!/usr/bin/env node
// Runtime 394 bridge readiness, for the CEO's Mac (read-only, no secret).
//
//   node --experimental-strip-types scripts/spikes/bridge-394-check.mjs [--rpc <wss url>] [--write] [--out <dir>]
//
// Connects to the testnet (default wss://polkadex-testnet.polkadex.ee, from
// src/config/networks.ts) and prints: the spec version; whether Ismp,
// IsmpParams (with the BridgeFees and FeeCollector values), HyperFungibleToken
// and TokenGateway are present; the HFT registrations, and so which local
// asset an arrival of the tUSDT contract mints (the pool trades the configured
// asset); the send call signature (recipient and timeout types); and whether
// the app's capability gate would open. With --write it saves
// test/fixtures/metadata-<spec>.json (metadata-394.json on runtime 394) in the
// format of fetch-metadata-393.mjs.
//
// JSON-RPC reads only. No keys, nothing is signed or submitted. The app keeps
// its capability gate either way; this script only reports.
// Exit 0 = the gate would open and PDEX and the pool USDT map both ways; 1 otherwise.

import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rpcClient } from './rpc.mjs';
import { run } from './bridge394.mjs';
import { TESTNET } from '../../src/config/networks.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const endpoint = opt('rpc', TESTNET.rpc.endpoints[0]);
const out = resolve(opt('out', join(ROOT, 'test', 'fixtures')));

const { call, close } = rpcClient(endpoint);
try {
  const r = await run(call, { endpoint, net: TESTNET, write: args.includes('--write'), out, log: (s) => console.log(s) });
  console.log('');
  for (const line of r.lines) console.log(line);
  console.log(r.ok ? '\nREADY: the bridge can be tested on this runtime (the app still checks every route itself).' : '\nNOT READY: see the lines above. The bridge stays off in the app.');
  console.log('Read-only check complete. Nothing was signed or sent.');
  process.exitCode = r.ok ? 0 : 1;
} catch (e) {
  console.error(`FAILED: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  close();
}
