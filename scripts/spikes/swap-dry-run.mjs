#!/usr/bin/env node
// Builds the exact swap the app would build for an address, without any key:
// quote (runtime API and local recompute at one block), the cross-check, the
// plan with price protection, the call data the wallet would be asked to
// approve, the network fee from paymentInfo, balances and the app's own
// pre-flight verdict, then a dry run if the node offers one.
//
//   node --experimental-strip-types scripts/spikes/swap-dry-run.mjs <Polkadex address> [--pdex 10] [--usdt <amount>] [--protection 50] [--rpc <wss url>]
//
// Default: 10 PDEX to tUSDT, exact in, price protection 0.5%. With --usdt the
// direction is tUSDT to PDEX. It uses the app's own modules (the same
// ChainSession, planSwap and preflight the Swap screen uses), so the call data
// printed is byte for byte what the app would send to the wallet.
//
// Dry run: the runtime's DryRunApi when it has one (dispatches the call as
// the account, no signature needed); otherwise system_dryRun, which needs a
// signed transaction. Without keys the script can only attach a fake
// signature, so system_dryRun can at best say "BadProof" (the call itself was
// never tried) or that the node does not allow the method. The pre-flight
// verdict above it is the check that matters.
//
// No keys are read, nothing is approved, nothing is submitted.
// Exit code 0 = the call was built and the quote is consistent; 1 otherwise.

import { pathToFileURL } from 'node:url';
import { TESTNET } from '../../src/config/networks.ts';
import { parseAmount } from '../../src/core/amounts/parse.ts';
import { checkSs58 } from '../../src/core/encoding/ss58.ts';
import { integrityVerdict, quoteDeviationBps, toPoolOrder } from '../../src/core/quotes/integrity.ts';
import { preflightSwap } from '../../src/core/swap/preflight.ts';
import { buildReview } from '../../src/core/swap/review.ts';
import { planSwap, buildSwapTx } from '../../src/chain/swapTx.ts';
import { amountText, issueText, percentText, symbolOf } from '../../src/features/swap/format.ts';

/** @typedef {import('../../src/chain/swapSession.ts').ChainSession} ChainSession */
/** @typedef {import('../../src/chain/swapTx.ts').SwapPlan} SwapPlan */
/** @typedef {import('../../src/config/networks.ts').AssetKey} AssetKey */
/** @typedef {{ address: string, rpc: string, amount: string, from: AssetKey, protectionBps: number, errors: string[] }} Args */

/** @param {string[]} argv @returns {Args} */
export function parseArgs(argv) {
    /** @type {Args} */
    const out = { address: '', rpc: TESTNET.rpc.endpoints[0] ?? '', amount: '10', from: 'PDEX', protectionBps: TESTNET.limits.protectionDefaultBps, errors: [] };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i] ?? '';
        const next = () => { const v = argv[i + 1]; i++; if (v === undefined) out.errors.push(`${a} needs a value`); return v ?? ''; };
        if (a === '--rpc') out.rpc = next();
        else if (a === '--pdex') { out.amount = next(); out.from = 'PDEX'; }
        else if (a === '--usdt') { out.amount = next(); out.from = 'USDT'; }
        else if (a === '--protection') out.protectionBps = Number(next());
        else if (a.startsWith('--')) out.errors.push(`unknown option ${a}`);
        else if (!out.address) out.address = a;
        else out.errors.push(`unexpected argument ${a}`);
    }
    if (!out.address) out.errors.push('give the Polkadex address to build the swap for');
    if (!Number.isInteger(out.protectionBps) || out.protectionBps < 0 || out.protectionBps > TESTNET.limits.protectionMaxBps) out.errors.push(`--protection must be 0 to ${TESTNET.limits.protectionMaxBps} (basis points)`);
    return out;
}

/**
 * Everything the report needs comes through the session (the Swap screen's interface).
 * @param {ChainSession} session
 * @param {{ address: string, amount: string, from: AssetKey, protectionBps: number }} opts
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
    const to = opts.from === 'PDEX' ? 'USDT' : 'PDEX';
    /** @param {AssetKey} a */
    const kindOf = (a) => (a === 'PDEX' ? net.assets.PDEX.kind : usdtAsset.kind);
    /** @param {AssetKey} a */
    const dec = (a) => (a === 'PDEX' ? net.assets.PDEX.decimals : usdtAsset.decimals);

    const addr = checkSs58(opts.address, hash);
    if (!addr.ok) { say(`FAIL address: not a Polkadex address (${addr.reason})`); return { ok: false, lines }; }
    const amount = parseAmount(opts.amount, dec(opts.from));
    if (!amount.ok) { say(`FAIL amount: ${amount.reason}`); return { ok: false, lines }; }

    const problems = await session.selfCheck();
    say(problems.length ? `self-check: ${problems.join('; ')}` : 'self-check: the chain matches the app settings');
    const head = await new Promise((resolve) => { const off = session.subscribeHeads((h) => { off(); resolve(h); }); });
    say(`connected ${session.endpoint()} at #${head.number} ${head.hash}`);

    /** @type {import('../../src/chain/quotes.ts').QuoteRequest} */
    const req = { kind: 'exactIn', from: kindOf(opts.from), to: kindOf(to), amount: amount.value };
    const q = await session.quote(req, head);
    if (typeof q !== 'object') { say(`FAIL quote: ${q}`); return { ok: false, lines }; }
    say(`quote: ${amountText(net, q.amountIn, opts.from, 'up')} -> ${amountText(net, q.amountOut, to, 'down')} (${q.amountOut} base units); runtime API vs local recompute: ${q.consistency.toUpperCase()}`);
    say(`reserves at #${q.at.number}: ${amountText(net, q.reserveIn, opts.from, 'down')} / ${amountText(net, q.reserveOut, to, 'down')}`);

    const cc = await session.crossCheck();
    const integrity = integrityVerdict({
        consistency: q.consistency, crossCheck: cc.result,
        deviationBps: quoteDeviationBps(toPoolOrder(opts.from === 'PDEX', q.reserveIn, q.reserveOut), cc.reference ? cc.reference.reserves : null),
        storedDeviationBps: null,
        referenceAgeBlocks: cc.reference ? q.at.number - cc.reference.number : null,
    }, net.limits);
    say(`cross-check: ${cc.result}${cc.result === 'unavailable' ? ' (single-source mode: one network connection)' : ''}; deviation from finalized #${cc.at ?? '-'}: ${integrity.shownDeviationBps ?? '-'} bps`);

    /** @type {SwapPlan} */
    let plan;
    try {
        plan = planSwap(q, { protectionBps: opts.protectionBps, sendTo: opts.address, keepAlive: true }, net.limits);
    } catch (e) {
        say(`FAIL plan: ${e instanceof Error ? e.message : String(e)}`);
        return { ok: false, lines };
    }
    say(`price protection ${percentText(opts.protectionBps)}%: you receive at least ${amountText(net, plan.amountOutMin, to, 'down')} (amount_out_min ${plan.amountOutMin})`);
    const call = session.describe(plan);
    say(`call: ${call.section}.${call.method}(path, ${plan.amountIn}, ${plan.amountOutMin}, ${plan.sendTo}, keep_alive=${plan.keepAlive})`);
    say(`call data: ${call.callHex}`);

    /** @type {bigint | null} */
    let fee = null;
    try { fee = await session.estimateFee(plan, opts.address); say(`network fee (paymentInfo): ${amountText(net, fee, 'PDEX', 'up')} (${fee} base units)`); } catch (e) { say(`network fee: could not be estimated (${e instanceof Error ? e.message : String(e)})`); }
    const balances = await session.balances(opts.address);
    say(`balances: ${amountText(net, balances.native.free, 'PDEX', 'down')} free (frozen ${balances.native.frozen}), ${symbolOf(net, 'USDT')} ${balances.usdt.status === 'none' ? 'none' : amountText(net, balances.usdt.balance, 'USDT', 'down')}`);

    const review = buildReview({ kind: 'exactIn', from: opts.from, to, quote: q, protectionBps: opts.protectionBps, fee, balances, keepAlive: true, minBalancePdex: net.assets.PDEX.minBalance, limits: net.limits });
    say(`price change from this trade: ${percentText(review.impactBps)}% (${review.impactLevel})`);
    const pre = preflightSwap({
        configOk: problems.length === 0, approvalsAllowed: true, swapCapability: session.capabilities().swap.ok, connection: session.state(), statusAllows: true, signingIssue: null,
        pool: 'ok', reserves: { in: q.reserveIn, out: q.reserveOut }, kind: 'exactIn', from: opts.from, to, typedDecimals: dec(opts.from), amount,
        protection: { bps: opts.protectionBps, valid: true }, quote: q, quoteFresh: true, account: opts.address, recipientValid: true, balances,
        minBalances: { PDEX: net.assets.PDEX.minBalance, USDT: usdtAsset.minBalance }, keepAlive: true, fee: fee ?? 'failed',
        feeBufferBps: net.limits.feeBufferBps, feeInUsdt: { allowed: false, usdtForFee: null }, integrity, singleSourceCapUsdt: net.limits.singleSourceSwapCapUsdt, trial: net.trial,
    });
    const issue = pre.issues[0];
    if (issue) { const tx = issueText(net, issue); say(`pre-flight: the app would NOT open the wallet: ${tx.main}${tx.second ? ` ${tx.second}` : ''} [${issue.code}]`); }
    else say('pre-flight: the app would open the wallet for this swap (status file aside: testnet keys arrive in M7)');
    return { ok: q.consistency === 'match' && !!call.callHex, lines, plan, call, fee, issue: issue ?? null };
}

/**
 * DryRunApi when present; else system_dryRun with a fake signature (explained).
 * @param {any} api the polkadot-js ApiPromise, which the app's own modules also type as any
 * @param {string} address @param {SwapPlan} plan @returns {Promise<string>}
 */
export async function tryDryRun(api, address, plan) {
    const tx = buildSwapTx(api, plan);
    if (api.call?.dryRunApi?.dryRunCall) {
        const r = await api.call.dryRunApi.dryRunCall({ system: { Signed: address } }, tx.method);
        return `DryRunApi.dry_run_call: ${JSON.stringify(r.toHuman())}`;
    }
    if (typeof api.rpc?.system?.dryRun !== 'function') return 'dry run: the node offers neither DryRunApi nor system_dryRun';
    try {
        const info = await api.query.system.account(address);
        tx.signFake(address, { nonce: info.nonce, blockHash: api.genesisHash, genesisHash: api.genesisHash, runtimeVersion: api.runtimeVersion });
        const res = await api.rpc.system.dryRun(tx.toHex());
        const human = JSON.stringify(res.toHuman());
        const note = /BadProof/.test(human) ? ' (expected: the script has no key, so the signature is fake and the call itself was not tried)' : '';
        return `system_dryRun: ${human}${note}`;
    } catch (e) {
        return `system_dryRun: not allowed by this node (${e instanceof Error ? e.message : String(e)}); public nodes usually refuse this unsafe method`;
    }
}

async function main() {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.errors.length) { for (const e of opts.errors) console.error(e); console.error('usage: node --experimental-strip-types scripts/spikes/swap-dry-run.mjs <address> [--pdex 10 | --usdt 5] [--protection 50] [--rpc <wss url>]'); process.exit(2); }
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
        if (r.plan) console.log(await tryDryRun(client.api(), opts.address, r.plan));
        code = r.ok ? 0 : 1;
        console.log(r.ok ? '\nOK: the swap call was built from a consistent quote. Nothing was approved or sent.' : '\nFAIL: see the lines above. Nothing was approved or sent.');
    } finally {
        await session.close().catch(() => {});
    }
    process.exit(code);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((e) => { console.error(`FAILED: ${e instanceof Error ? e.message : String(e)}`); process.exit(1); });
}
