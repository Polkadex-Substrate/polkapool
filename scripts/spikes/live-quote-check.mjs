#!/usr/bin/env node
// Read-only live check (LLD 3.5): the runtime API quote must equal this app's
// local recompute from get_reserves, at ONE block hash, to the base unit.
//
//   node --experimental-strip-types scripts/spikes/live-quote-check.mjs [--rpc <wss url>] [--pdex <amount>] [--best]
//
// Uses the app's own code (src/core) for the argument bytes, the decoding and
// the pallet formula, so a pass means the code that will build swaps agrees
// with the chain. Checks: exact-in N PDEX -> tUSDT, exact-in tUSDT -> PDEX
// with the resulting amount, and exact-out N/2 PDEX bought with tUSDT.
// Exit code 0 = every quote matched; 1 = a mismatch or an error.
// No keys, nothing is signed or submitted.

import { rpcClient, TESTNET_RPC, TESTNET_GENESIS } from './rpc.mjs';
import { encodeGetReservesArgs, encodeQuoteArgs, decodeQuoteResult, decodeReservesResult, RUNTIME_API } from '../../src/core/encoding/runtimeApi.ts';
import { getAmountIn, getAmountOut } from '../../src/core/amm/formula.ts';
import { checkConsistency } from '../../src/core/quotes/quotes.ts';
import { priceImpactBps } from '../../src/core/amm/impact.ts';
import { parseAmount } from '../../src/core/amounts/parse.ts';
import { formatAmount } from '../../src/core/amounts/format.ts';
import { TESTNET } from '../../src/config/networks.ts';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const URL_ = opt('rpc', TESTNET_RPC);
// Asset ids and decimals come from the app config (scripts/guards/config-literals.sh).
const PDEX_DEC = TESTNET.assets.PDEX.decimals, USDT_DEC = TESTNET.assets.USDT.decimals;
const PDEX_IN = parseAmount(opt('pdex', '10'), PDEX_DEC);
if (!PDEX_IN.ok) { console.error(`--pdex: ${PDEX_IN.reason}`); process.exit(2); }
const NATIVE = 'Native';
const TUSDT = TESTNET.assets.USDT.kind;

const fmt = (v, dec) => formatAmount(v, dec, { maxFrac: dec, round: 'down' });

async function main() {
    const { call, close } = rpcClient(URL_);
    let failures = 0;
    try {
        const genesis = await call('chain_getBlockHash', [0]);
        if (genesis !== TESTNET_GENESIS) throw new Error(`genesis ${genesis} is not the configured testnet genesis; refusing to compare`);
        const hash = args.includes('--best') ? await call('chain_getBlockHash', []) : await call('chain_getFinalizedHead');
        const header = await call('chain_getHeader', [hash]);
        const number = parseInt(header.number, 16);
        const rv = await call('state_getRuntimeVersion', [hash]);
        console.log(`[live-quote-check] ${URL_} spec ${rv.specVersion} block #${number} ${hash}`);

        const reservesHex = await call('state_call', [RUNTIME_API.getReserves, encodeGetReservesArgs(NATIVE, TUSDT), hash]);
        const reserves = decodeReservesResult(reservesHex);
        if (!reserves) throw new Error('get_reserves returned None: no PDEX/tUSDT pool');
        const [rPdex, rUsdt] = reserves;
        console.log(`  reserves: ${fmt(rPdex, PDEX_DEC)} PDEX / ${fmt(rUsdt, USDT_DEC)} tUSDT (raw ${reservesHex})`);

        const check = async (label, apiName, a1, a2, amount, local, decIn, decOut) => {
            const hex = await call('state_call', [apiName, encodeQuoteArgs(a1, a2, amount, true), hash]);
            const runtime = decodeQuoteResult(hex);
            const verdict = checkConsistency(runtime, local);
            const localText = local.ok ? String(local.value) : `error ${local.error}`;
            console.log(`  ${verdict === 'match' ? 'MATCH   ' : 'MISMATCH'} ${label}: runtime ${runtime === null ? 'None' : runtime} vs local ${localText}`);
            if (verdict !== 'match') failures++;
            return { runtime, decIn, decOut };
        };

        const x = PDEX_IN.value;
        const outLocal = getAmountOut(x, rPdex, rUsdt);
        const r1 = await check(`exact in ${fmt(x, PDEX_DEC)} PDEX -> tUSDT`, RUNTIME_API.quoteExactIn, NATIVE, TUSDT, x, outLocal, PDEX_DEC, USDT_DEC);
        if (r1.runtime !== null && outLocal.ok) {
            console.log(`           = ${fmt(r1.runtime, USDT_DEC)} tUSDT; price change from the trade ${priceImpactBps(x, r1.runtime, rPdex, rUsdt)} bps`);
            const back = r1.runtime;
            await check(`exact in ${fmt(back, USDT_DEC)} tUSDT -> PDEX`, RUNTIME_API.quoteExactIn, TUSDT, NATIVE, back, getAmountOut(back, rUsdt, rPdex), USDT_DEC, PDEX_DEC);
        }
        const y = x / 2n;
        await check(`exact out ${fmt(y, PDEX_DEC)} PDEX bought with tUSDT`, RUNTIME_API.quoteExactOut, TUSDT, NATIVE, y, getAmountIn(y, rUsdt, rPdex), USDT_DEC, PDEX_DEC);
    } finally {
        close();
    }
    if (failures) { console.log(`\nFAIL: ${failures} quote(s) did not match the local recompute.`); process.exit(1); }
    console.log('\nOK: every runtime API quote equals the local recompute at the same block.');
}

main().catch((e) => { console.error(`FAILED: ${e.message}`); process.exit(1); });
