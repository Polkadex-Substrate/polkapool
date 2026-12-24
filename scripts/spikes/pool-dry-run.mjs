#!/usr/bin/env node
// Builds, for an address and without any key, the exact pool deposit and
// withdrawal the app would build: the pool read at one block (reserves, total
// pool shares, the address's shares), the deposit with its linked other side,
// minimums from price protection, expected pool shares and share after; the
// withdrawal with its expected and least amounts and the guard that keeps the
// pool from being emptied; for each, the call data the wallet would be asked
// to approve, the network fee from paymentInfo and the app's own pre-flight
// verdict; then a dry run when the node offers one.
//
//   node --experimental-strip-types scripts/spikes/pool-dry-run.mjs <Polkadex address> [--usdt 1 | --pdex 5] [--percent 25 | --shares <n>] [--protection 50] [--rpc <wss url>]
//
// Default: deposit 1 tUSDT (the PDEX side follows the pool price), withdraw
// 25% of the address's pool shares, price protection 0.5%. An address with
// no pool shares still gets a withdrawal call built (the smallest that
// returns both tokens) so its call data and fee can be checked; the
// pre-flight then says the app would not offer it.
//
// It uses the app's own modules (the same ChainSession, plans and pre-flights
// the Pool screen uses), so the call data printed is byte for byte what the
// app would send to the wallet. No keys are read, nothing is approved,
// nothing is submitted. Exit code 0 = both calls were built from one
// consistent pool read; 1 otherwise.

import { pathToFileURL } from 'node:url';
import { TESTNET } from '../../src/config/networks.ts';
import { parseAmount } from '../../src/core/amounts/parse.ts';
import { checkSs58 } from '../../src/core/encoding/ss58.ts';
import { integrityVerdict, quoteDeviationBps } from '../../src/core/quotes/integrity.ts';
import { planRemove, shareAfterBps, smallestRemove, sharesForPercent, maxRemove } from '../../src/core/pool/plan.ts';
import { preflightAdd, preflightRemove } from '../../src/core/pool/preflight.ts';
import { poolPrices, positionOf } from '../../src/core/pool/position.ts';
import { buildPlanTx } from '../../src/chain/liquidityTx.ts';
import { amountText, issueText, percentText, symbolOf } from '../../src/features/swap/format.ts';
import { sharesOf } from '../../src/features/pool/view.ts';

/** @typedef {import('../../src/chain/swapSession.ts').ChainSession} ChainSession */
/** @typedef {import('../../src/config/networks.ts').AssetKey} AssetKey */
/** @typedef {{ address: string, rpc: string, amount: string, side: AssetKey, percent: number, shares: string | null, protectionBps: number, errors: string[] }} Args */

/** @param {string[]} argv @returns {Args} */
export function parseArgs(argv) {
    /** @type {Args} */
    const out = { address: '', rpc: TESTNET.rpc.endpoints[0] ?? '', amount: '1', side: 'USDT', percent: 25, shares: null, protectionBps: TESTNET.limits.protectionDefaultBps, errors: [] };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i] ?? '';
        const next = () => { const v = argv[i + 1]; i++; if (v === undefined) out.errors.push(`${a} needs a value`); return v ?? ''; };
        if (a === '--rpc') out.rpc = next();
        else if (a === '--pdex') { out.amount = next(); out.side = 'PDEX'; }
        else if (a === '--usdt') { out.amount = next(); out.side = 'USDT'; }
        else if (a === '--percent') { out.percent = Number(next()); out.shares = null; }
        else if (a === '--shares') { out.shares = next(); }
        else if (a === '--protection') out.protectionBps = Number(next());
        else if (a.startsWith('--')) out.errors.push(`unknown option ${a}`);
        else if (!out.address) out.address = a;
        else out.errors.push(`unexpected argument ${a}`);
    }
    if (!out.address) out.errors.push('give the Polkadex address to build the pool calls for');
    if (!Number.isInteger(out.protectionBps) || out.protectionBps < 0 || out.protectionBps > TESTNET.limits.protectionMaxBps) out.errors.push(`--protection must be 0 to ${TESTNET.limits.protectionMaxBps} (basis points)`);
    if (out.shares === null && (!Number.isInteger(out.percent) || out.percent < 1 || out.percent > 100)) out.errors.push('--percent must be a whole number from 1 to 100');
    if (out.shares !== null && !/^\d+$/.test(out.shares)) out.errors.push('--shares must be a whole number of pool shares');
    return out;
}

/**
 * Everything the report needs comes through the session (the Pool screen's interface).
 * @param {ChainSession} session
 * @param {{ address: string, amount: string, side: AssetKey, percent: number, shares: string | null, protectionBps: number }} opts
 * @param {(d: Uint8Array) => Uint8Array} hash
 */
export async function dryRunReport(session, opts, hash) {
    const net = session.network;
    const usdtAsset = net.assets.USDT;
    if (!usdtAsset) throw new Error('This network has no USDT asset configured; there is nothing to dry-run.');
    /** @type {string[]} */
    const lines = [];
    /** @param {string} s */
    const say = (s) => lines.push(s);
    /** @param {AssetKey} a */
    const dec = (a) => (a === 'PDEX' ? net.assets.PDEX.decimals : usdtAsset.decimals);
    /** @type {[import('../../src/core/encoding/assetKind.ts').AssetKindJson, import('../../src/core/encoding/assetKind.ts').AssetKindJson]} */
    const pair = [net.assets.PDEX.kind, usdtAsset.kind];
    const minBalances = { PDEX: net.assets.PDEX.minBalance, USDT: usdtAsset.minBalance };
    /** @param {bigint} p @param {bigint} u @param {'up' | 'down'} [round] */
    const both = (p, u, round = 'down') => `${amountText(net, p, 'PDEX', round)} and ${amountText(net, u, 'USDT', round)}`;

    const addr = checkSs58(opts.address, hash);
    if (!addr.ok) { say(`FAIL address: not a Polkadex address (${addr.reason})`); return { ok: false, lines }; }
    const amount = parseAmount(opts.amount, dec(opts.side));
    if (!amount.ok) { say(`FAIL amount: ${amount.reason}`); return { ok: false, lines }; }

    const problems = await session.selfCheck();
    say(problems.length ? `self-check: ${problems.join('; ')}` : 'self-check: the chain matches the app settings (pool share token included)');
    const head = await new Promise((resolve) => { const off = session.subscribeHeads((h) => { off(); resolve(h); }); });
    say(`connected ${session.endpoint()} at #${head.number} ${head.hash}`);

    const read = await session.poolState(head, opts.address);
    if (read.reserves === 'none' || read.lpSupply === null) { say('FAIL pool: no PDEX/USDT pool or no pool share token at this block'); return { ok: false, lines }; }
    const state = { reservePdex: read.reserves[0], reserveUsdt: read.reserves[1], lpSupply: read.lpSupply };
    const held = read.held ?? 0n;
    say(`pool at #${head.number}: ${both(state.reservePdex, state.reserveUsdt)}; total pool shares ${sharesOf(state.lpSupply)} (token ${net.pool.lpTokenId})`);
    if (state.lpSupply === 0n) { say('FAIL pool: the pool has no shares yet, so there is no position to show and nothing to withdraw'); return { ok: false, lines }; }
    const prices = poolPrices(state, { PDEX: dec('PDEX'), USDT: dec('USDT') });
    if (prices) say(`pool price: 1 PDEX = ${amountText(net, prices.usdtPerPdex, 'USDT', 'down')}; 1 ${symbolOf(net, 'USDT')} = ${amountText(net, prices.pdexPerUsdt, 'PDEX', 'down')}`);
    const pos = positionOf(held, state);
    if (pos === null) throw new Error('unreachable: the pool has shares here');
    say(`this address holds ${sharesOf(held)} pool shares (${pos.tiny ? 'less than 0.01' : percentText(pos.shareBps)}% of the pool), worth ${both(pos.pdex, pos.usdt)} now`);

    const cc = await session.crossCheck();
    const integrity = integrityVerdict({
        consistency: 'match', crossCheck: cc.result,
        deviationBps: quoteDeviationBps([state.reservePdex, state.reserveUsdt], cc.reference ? cc.reference.reserves : null),
        storedDeviationBps: null, referenceAgeBlocks: cc.reference ? head.number - cc.reference.number : null,
    }, net.limits);
    say(`cross-check: ${cc.result}${cc.result === 'unavailable' ? ' (single-source mode: one network connection)' : ''}; deviation from finalized #${cc.at ?? '-'}: ${integrity.shownDeviationBps ?? '-'} bps`);
    const balances = await session.balances(opts.address);
    say(`balances: ${amountText(net, balances.native.free, 'PDEX', 'down')} free (frozen ${balances.native.frozen}), ${symbolOf(net, 'USDT')} ${balances.usdt.status === 'none' ? 'none' : amountText(net, balances.usdt.balance, 'USDT', 'down')}`);
    /** @type {'empty' | 'ok'} */
    const poolKind = state.reservePdex === 0n || state.reserveUsdt === 0n || state.lpSupply === 0n ? 'empty' : 'ok';
    const base = {
        configOk: problems.length === 0, approvalsAllowed: true, poolCapability: session.capabilities().pool.ok && net.pool.lpTokenId !== null,
        connection: session.state(), pool: poolKind,
        state, fresh: true, protection: { bps: opts.protectionBps, valid: true }, account: opts.address, recipientValid: true,
        integrity, balances, signingIssue: null, minBalances, feeBufferBps: net.limits.feeBufferBps, pair, maxConsumers: session.maxConsumers(), trial: net.trial,
    };
    /** @param {import('../../src/core/pool/preflight.ts').PoolIssue | null} issue */
    const verdict = (issue) => {
        if (!issue) return 'the app would open the wallet for this (status file aside: testnet keys arrive in M7)';
        const tx = issueText(net, issue);
        return `the app would NOT open the wallet: ${tx.main}${tx.second ? ` ${tx.second}` : ''} [${issue.code}]`;
    };
    /** @param {import('../../src/core/pool/plan.ts').LiquidityPlan} plan */
    const fee = async (plan) => {
        try { const f = await session.estimateFee(plan, opts.address); say(`  network fee (paymentInfo): ${amountText(net, f, 'PDEX', 'up')} (${f} base units)`); return f; }
        catch (e) { say(`  network fee: could not be estimated (${e instanceof Error ? e.message : String(e)})`); return 'failed'; }
    };

    say('');
    say(`DEPOSIT ${amountText(net, amount.value, opts.side, 'up')} at price protection ${percentText(opts.protectionBps)}%`);
    const first = preflightAdd({ ...base, held, statusAllows: true, side: opts.side, amount, typedDecimals: dec(opts.side), fee: null });
    const addPlan = first.plan;
    let addCall = null;
    let addIssue = first.issues[0] ?? null;
    if (!addPlan) {
        say(`  FAIL plan: ${verdict(addIssue)}`);
    } else {
        say(`  add_liquidity(Native, ${JSON.stringify(pair[1])}, amount1_desired ${addPlan.pdexDesired}, amount2_desired ${addPlan.usdtDesired}, amount1_min ${addPlan.pdexMin}, amount2_min ${addPlan.usdtMin}, mint_to ${addPlan.mintTo})`);
        say(`  the pallet takes ${both(addPlan.expectedPdex, addPlan.expectedUsdt, 'up')} at this block; at least ${both(addPlan.pdexMin, addPlan.usdtMin)} or nothing is added`);
        say(`  expected pool shares ${sharesOf(addPlan.expectedShares)}; share of the pool after: ${percentText(shareAfterBps(held, addPlan.expectedShares, state.lpSupply))}%`);
        addCall = session.describe(addPlan);
        say(`  call data: ${addCall.callHex}`);
        const f = await fee(addPlan);
        addIssue = preflightAdd({ ...base, held, statusAllows: true, side: opts.side, amount, typedDecimals: dec(opts.side), fee: f }).issues[0] ?? null;
        say(`  pre-flight: ${verdict(addIssue)}`);
    }

    say('');
    /** @type {import('../../src/core/pool/preflight.ts').RemoveRequest} */
    const request = opts.shares !== null ? { kind: 'exact', amount: parseAmount(opts.shares, 0) } : { kind: 'percent', percent: opts.percent };
    let shares = opts.shares !== null ? BigInt(opts.shares) : sharesForPercent(held, opts.percent);
    const illustrative = held === 0n || shares === 0n;
    if (illustrative) shares = smallestRemove(state) ?? 1n;
    if (shares > state.lpSupply) shares = state.lpSupply;
    say(`WITHDRAW ${sharesOf(shares)} pool shares${illustrative ? ' (illustration: this address has none to withdraw, so the smallest that returns both tokens)' : opts.shares !== null ? '' : ` (${opts.percent}% of the holding)`}`);
    const removePlan = planRemove(state, shares, opts.protectionBps, opts.address, pair);
    say(`  remove_liquidity(Native, ${JSON.stringify(pair[1])}, lp_token_burn ${removePlan.shares}, amount1_min_receive ${removePlan.pdexMin}, amount2_min_receive ${removePlan.usdtMin}, withdraw_to ${removePlan.withdrawTo})`);
    say(`  expected back ${both(removePlan.expectedPdex, removePlan.expectedUsdt)}; at least ${both(removePlan.pdexMin, removePlan.usdtMin)} or nothing is withdrawn`);
    say(`  the pool keeps a minimum of each token: at most ${sharesOf(maxRemove(state, minBalances))} of all pool shares can ever leave`);
    const removeCall = session.describe(removePlan);
    say(`  call data: ${removeCall.callHex}`);
    const rf = await fee(removePlan);
    const removeIssue = preflightRemove({ ...base, fee: rf, held, request: illustrative ? { kind: 'exact', amount: { ok: true, value: shares } } : request }).issues[0] ?? null;
    say(`  pre-flight: ${verdict(removeIssue)}`);

    return { ok: !!addCall && !!removeCall.callHex, lines, addPlan, removePlan, addIssue, removeIssue };
}

/**
 * DryRunApi when present; else system_dryRun with a fake signature (explained).
 * @param {any} api the polkadot-js ApiPromise, which the app's own modules also type as any
 * @param {string} address @param {import('../../src/core/pool/plan.ts').LiquidityPlan} plan @returns {Promise<string>}
 */
export async function tryDryRun(api, address, plan) {
    const tx = buildPlanTx(api, plan);
    const label = plan.kind === 'add' ? 'deposit' : 'withdrawal';
    if (api.call?.dryRunApi?.dryRunCall) {
        const r = await api.call.dryRunApi.dryRunCall({ system: { Signed: address } }, tx.method);
        return `${label}: DryRunApi.dry_run_call: ${JSON.stringify(r.toHuman())}`;
    }
    if (typeof api.rpc?.system?.dryRun !== 'function') return `${label}: dry run: the node offers neither DryRunApi nor system_dryRun`;
    try {
        const info = await api.query.system.account(address);
        tx.signFake(address, { nonce: info.nonce, blockHash: api.genesisHash, genesisHash: api.genesisHash, runtimeVersion: api.runtimeVersion });
        const res = await api.rpc.system.dryRun(tx.toHex());
        const human = JSON.stringify(res.toHuman());
        const note = /BadProof/.test(human) ? ' (expected: the script has no key, so the signature is fake and the call itself was not tried)' : '';
        return `${label}: system_dryRun: ${human}${note}`;
    } catch (e) {
        return `${label}: system_dryRun: not allowed by this node (${e instanceof Error ? e.message : String(e)}); public nodes usually refuse this unsafe method`;
    }
}

async function main() {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.errors.length) { for (const e of opts.errors) console.error(e); console.error('usage: node --experimental-strip-types scripts/spikes/pool-dry-run.mjs <address> [--usdt 1 | --pdex 5] [--percent 25 | --shares <n>] [--protection 50] [--rpc <wss url>]'); process.exit(2); }
    const [{ blake2AsU8a, cryptoWaitReady }, { connectPolkadex, browserDeps }, { createChainSession }] = await Promise.all([
        import('@polkadot/util-crypto'), import('../../src/chain/client.ts'), import('../../src/chain/swapSession.ts'),
    ]);
    await cryptoWaitReady();
    /** @param {Uint8Array} d */
    const hash = (d) => blake2AsU8a(d, 512);
    const net = { ...TESTNET, rpc: { ...TESTNET.rpc, endpoints: [opts.rpc], userSelectable: [opts.rpc] } };
    const client = await connectPolkadex(net, browserDeps((l) => console.log(l)));
    const session = createChainSession(client, {
        socket: (/** @type {string} */ u) => new WebSocket(u), setTimeout: (/** @type {() => void} */ f, /** @type {number} */ ms) => setTimeout(f, ms), clearTimeout: (/** @type {any} */ h) => clearTimeout(h), now: () => Date.now(),
    });
    let code = 1;
    try {
        const r = await dryRunReport(session, opts, hash);
        for (const l of r.lines) console.log(l);
        console.log('');
        if (r.addPlan) console.log(await tryDryRun(client.api(), opts.address, r.addPlan));
        if (r.removePlan) console.log(await tryDryRun(client.api(), opts.address, r.removePlan));
        code = r.ok ? 0 : 1;
        console.log(r.ok ? '\nOK: both pool calls were built from one pool read. Nothing was approved or sent.' : '\nFAIL: see the lines above. Nothing was approved or sent.');
    } finally {
        await session.close().catch(() => {});
    }
    process.exit(code);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((e) => { console.error(`FAILED: ${e instanceof Error ? e.message : String(e)}`); process.exit(1); });
}
