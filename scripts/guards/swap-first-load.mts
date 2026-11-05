// Used by swap-first-load.sh. Run with: node --experimental-strip-types
// The checked tree is argv[2] (GUARD_ROOT in the self-tests).
//
// Why strings and not module names: a minified chunk keeps its string
// literals but not its module ids, and writing a module map into dist would
// ship it. Each marker below is a literal that only the named source module
// contains today; OWN markers must also be found in some chunk (outside the
// first load), so a renamed literal fails the guard instead of blinding it.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] ?? '.';
const dist = join(root, 'dist');
const GUARD = 'swap-first-load';
let fails = 0;
const fail = (m: string) => { fails++; console.log(`FAIL ${GUARD}: ${m}`); };

/** Literals only our Ethereum code has. */
const OWN: ReadonlyArray<readonly [string, string]> = [
  ['eip6963:announceProvider', 'src/wallets/eip6963.ts'],
  ['eip6963:requestProvider', 'src/wallets/eip6963.ts'],
  ['wallet_switchEthereumChain', 'src/wallets/eip6963.ts'],
  ['wallet_addEthereumChain', 'src/wallets/eip6963.ts'],
  ['eth_estimateGas', 'src/bridge/evm.ts'],
  ['eth_sendTransaction', 'src/bridge/evm.ts'],
  ['eth_getTransactionReceipt', 'src/bridge/evm.ts'],
  ['eth_getBlockByNumber', 'src/bridge/evm.ts'],
  ['eth_requestAccounts', 'src/features/bridge/controller.ts'],
  ['isBlackListed', 'src/bridge/evm.ts'],
];
/** Library code that would arrive with a dependency; not expected anywhere today. */
const FOREIGN: ReadonlyArray<readonly [string, string]> = [
  ['viem@', 'viem, an EVM library'],
  ['@wagmi/', 'wagmi, an EVM library'],
  ['ethers/', 'ethers, an EVM library'],
  ['@walletconnect/', 'WalletConnect, an EVM wallet library'],
];

const html = readFileSync(join(dist, 'index.html'), 'utf8');
const attr = (re: RegExp) => [...html.matchAll(re)].map((m) => m[1]!.replace(/^\.\//, ''));
const entries = [
  ...attr(/<script\b[^>]*\bsrc="([^"]+\.js)"/g),
  ...attr(/<link\b[^>]*\brel="modulepreload"[^>]*\bhref="([^"]+\.js)"/g),
  ...attr(/<link\b[^>]*\bhref="([^"]+\.js)"[^>]*\brel="modulepreload"/g),
];
if (entries.length === 0) { fail('dist/index.html names no entry script (<script type="module" src="./assets/...js">)'); }

/** A chunk's STATIC imports: `import "x"`, `import {a} from "x"`, `export {a} from "x"`; never `import("x")`. */
const STATIC = /\b(?:import|export)\s*(?:[\w*${}\s,]*?\s*from\s*)?["'](\.\/[^"']+\.js)["']/g;
const chunkOf = (rel: string) => { const p = join(dist, rel); return existsSync(p) ? readFileSync(p, 'utf8') : null; };

// Breadth-first, remembering how each chunk was reached.
const via = new Map<string, string[]>();
const queue: string[] = [];
for (const e of entries) if (!via.has(e)) { via.set(e, ['index.html', e]); queue.push(e); }
const first: Array<{ rel: string; text: string }> = [];
while (queue.length) {
  const rel = queue.shift()!;
  const text = chunkOf(rel);
  if (text === null) { const p = via.get(rel)!; fail(`${rel} is named by ${p[p.length - 2]} but is missing`); continue; }
  first.push({ rel, text });
  const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/') + 1) : '';
  for (const m of text.matchAll(STATIC)) {
    const next = `${dir}${m[1]!.slice(2)}`;
    if (!via.has(next)) { via.set(next, [...via.get(rel)!, next]); queue.push(next); }
  }
}
for (const c of first) console.log(`     ${GUARD}: first load chunk: ${c.rel} (${Buffer.byteLength(c.text)} bytes)`);

for (const c of first) {
  const path = via.get(c.rel)!.join(' -> ');
  for (const [marker, where] of OWN) {
    if (c.text.includes(marker)) fail(`${c.rel} is in the Swap first load (${path}) and holds "${marker}" (${where}). Ethereum wallet and bridge code must load only on the Move and route screens: reach it through a dynamic import().`);
  }
  for (const [marker, what] of FOREIGN) {
    if (c.text.includes(marker)) fail(`${c.rel} is in the Swap first load (${path}) and holds "${marker}" (${what}). Ethereum wallet and bridge code must load only on the Move and route screens.`);
  }
}

// The guard must have looked at something: every own marker exists in some chunk of dist.
const all = existsSync(join(dist, 'assets')) ? readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(dist, 'assets', f), 'utf8')) : [];
for (const [marker, where] of OWN) {
  if (!all.some((t) => t.includes(marker))) fail(`no chunk in dist holds "${marker}" (${where}); the marker list in scripts/guards/swap-first-load.mts is stale and the guard would pass without looking. Update it to the literal the code now has.`);
}

if (fails > 0) { console.log(`FAIL ${GUARD}: ${fails} problem(s). Move the import behind import() or lazy().`); process.exit(1); }
console.log(`OK   ${GUARD}: ${first.length} first-load chunk(s), none holds Ethereum wallet or bridge code`);
