#!/usr/bin/env node
// Spike S3 (FR-S7): can a swap pay its network fee in tUSDT on the testnet?
// Builds the same swap the app would build, with the fee paid through
// ChargeAssetTxPayment and the asset WithId(777001), then runs every step
// that does not spend anything and prints what each one returned:
//   1. extension     the chain's own metadata shape for the fee-asset field
//   2. paymentInfo   the fee in PDEX, then the fee in tUSDT
//   3. sign          the swap signed by the dev account with the fee asset
//   4. dry run       system_dryRun of that signed swap (it checks the fee payment)
//   5. submit        ONLY with --submit, and never after a failed step
//
//   FEE_CHECK_SURI='<dev account secret>' \
//     node --experimental-strip-types scripts/spikes/fee-in-usdt-check.mjs [--pdex 1 | --usdt 1] [--protection 50] [--rpc <wss url>] [--submit]
//
// The secret comes from the environment only. It is never read from a file,
// never printed and never committed; use a throwaway testnet account. The app
// keeps features.feeInUsdt off: this script changes no configuration, and the
// flag moves only after the proof (docs/TESTING-FEE-USDT.md).
// Exit code 0 = every step passed; 1 otherwise; 2 = bad arguments.

import { pathToFileURL } from 'node:url';
import { TESTNET } from '../../src/config/networks.ts';
import { checkAssetFeeExtension } from '../../src/chain/txExtensions.ts';
import { buildSwapTx } from '../../src/chain/swapTx.ts';
import { dryRunReport } from './swap-dry-run.mjs';

const SECRET_VAR = 'FEE_CHECK_SURI';
const FEE_ASSET = TESTNET.assets.USDT;
if (!FEE_ASSET) throw new Error('The testnet config has no USDT asset; there is no fee asset to check.');
const FEE_SYMBOL = FEE_ASSET.symbol;
const FEE_KIND = FEE_ASSET.kind;

/** @typedef {import('../../src/config/networks.ts').AssetKey} AssetKey */
/** @typedef {import('../../src/chain/swapTx.ts').SwapPlan} SwapPlan */
/** @typedef {{ rpc: string, amount: string, from: AssetKey, protectionBps: number, submit: boolean, suri: string, errors: string[] }} Args */

/** @param {string[]} argv @param {Record<string, string | undefined>} env @returns {Args} */
export function parseArgs(argv, env) {
    /** @type {Args} */
    const out = { rpc: TESTNET.rpc.endpoints[0] ?? '', amount: '1', from: 'PDEX', protectionBps: TESTNET.limits.protectionDefaultBps, submit: false, suri: (env[SECRET_VAR] ?? '').trim(), errors: [] };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i] ?? '';
        const next = () => { const v = argv[i + 1]; i++; if (v === undefined) out.errors.push(`${a} needs a value`); return v ?? ''; };
        if (a === '--rpc') out.rpc = next();
        else if (a === '--pdex') { out.amount = next(); out.from = 'PDEX'; }
        else if (a === '--usdt') { out.amount = next(); out.from = 'USDT'; }
        else if (a === '--protection') out.protectionBps = Number(next());
        else if (a === '--submit') out.submit = true;
        else if (a.startsWith('--')) out.errors.push(`unknown option ${a}`);
        else out.errors.push(`unexpected argument ${a}`);
    }
    if (!out.suri) out.errors.push(`set ${SECRET_VAR} to the dev account secret (never commit it)`);
    if (!Number.isInteger(out.protectionBps) || out.protectionBps < 0 || out.protectionBps > TESTNET.limits.protectionMaxBps) out.errors.push(`--protection must be 0 to ${TESTNET.limits.protectionMaxBps} (basis points)`);
    return out;
}

/** @param {unknown} e */
const message = (e) => (e instanceof Error ? e.message : String(e));

/**
 * The fee-asset steps. `api` and `pair` come from the caller (a live
 * connection and the dev keypair; fakes in the tests). Returns every step's
 * outcome and the printable lines; no step throws.
 * @typedef {{ toHex(): string, send(): Promise<{ toHex?: () => string }> }} SignedTx
 * @param {{ api: any, pair: unknown, address: string, plan: SwapPlan, assetId: unknown, submit: boolean }} input
 *   the polkadot-js api and pair stay loosely typed, as in src/chain/swapTx.ts (buildSwapTx takes any)
 * @param {{ check: typeof checkAssetFeeExtension }} [deps]
 */
export async function feeCheck({ api, pair, address, plan, assetId, submit }, deps = { check: checkAssetFeeExtension }) {
    /** @type {{ name: string, ok: boolean }[]} */
    const steps = [];
    /** @type {string[]} */
    const lines = [];
    /** @param {string} name @param {boolean} ok @param {string} text */
    const record = (name, ok, text) => { steps.push({ name, ok }); lines.push(`${name}: ${ok ? 'ok' : 'FAIL'} ${text}`.replace(/ $/, '')); return ok; };
    /** @param {string} name @param {() => Promise<string>} fn */
    const attempt = async (name, fn) => {
        try { const text = await fn(); return record(name, true, text); } catch (e) { return record(name, false, message(e)); }
    };

    await attempt('extension', async () => {
        const c = deps.check(api.registry);
        if (!c.ok) throw new Error(`${c.status}: ${c.message}`);
        return c.message;
    });

    const tx = buildSwapTx(api, plan);
    await attempt('paymentInfo in PDEX', async () => `fee ${(await tx.paymentInfo(address)).partialFee.toString()} base units of PDEX`);
    await attempt(`paymentInfo in ${FEE_SYMBOL}`, async () => `fee in ${FEE_SYMBOL}: ${(await tx.paymentInfo(address, { assetId })).partialFee.toString()} base units`);

    /** The signing step runs in a callback, so the result is kept in a box the types can follow. @type {{ tx: SignedTx | null }} */
    const signed = { tx: null };
    await attempt('sign with the fee asset', async () => {
        signed.tx = await tx.signAsync(pair, { assetId, nonce: -1 });
        return `call ${tx.method.toHex()}`;
    });

    if (signed.tx) {
        const ready = signed.tx;
        await attempt('dry run', async () => {
            const human = JSON.stringify((await api.rpc.system.dryRun(ready.toHex())).toHuman());
            if (/"Err"/.test(human)) throw new Error(`the chain refused the swap: ${human}`);
            return human;
        });
    } else {
        record('dry run', false, 'skipped because there is no signed swap');
    }

    const earlier = steps.every((s) => s.ok);
    let sendOk = true;
    if (!submit) lines.push('submit: not sent (add --submit to send it)');
    else if (!earlier || !signed.tx) lines.push('submit: skipped because an earlier step failed');
    else {
        try {
            const h = await signed.tx.send();
            lines.push(`submit: sent, hash ${String(h.toHex ? h.toHex() : h)}`);
        } catch (e) { sendOk = false; lines.push(`submit: FAIL ${message(e)}`); }
    }
    steps.push({ name: 'submit', ok: sendOk });
    return { ok: earlier && sendOk, steps, lines };
}

async function main() {
    const opts = parseArgs(process.argv.slice(2), process.env);
    if (opts.errors.length) {
        for (const e of opts.errors) console.error(e);
        console.error(`usage: ${SECRET_VAR}=<secret> node --experimental-strip-types scripts/spikes/fee-in-usdt-check.mjs [--pdex 1 | --usdt 1] [--protection 50] [--rpc <wss url>] [--submit]`);
        process.exit(2);
    }
    const [{ blake2AsU8a, cryptoWaitReady }, { Keyring }, { connectPolkadex, browserDeps }, { createChainSession }] = await Promise.all([
        import('@polkadot/util-crypto'), import('@polkadot/keyring'), import('../../src/chain/client.ts'), import('../../src/chain/swapSession.ts'),
    ]);
    await cryptoWaitReady();
    const pair = new Keyring({ type: 'sr25519', ss58Format: TESTNET.ss58Prefix }).addFromUri(opts.suri);
    console.log(`dev account ${pair.address}`);
    if (opts.submit) console.log('--submit given: a passing run SENDS this swap on the testnet.');
    const net = { ...TESTNET, rpc: { ...TESTNET.rpc, endpoints: [opts.rpc], userSelectable: [opts.rpc] } };
    const client = await connectPolkadex(net, browserDeps((l) => console.log(l)));
    const session = createChainSession(client, {
        socket: (/** @type {string} */ u) => new WebSocket(u), setTimeout: (/** @type {() => void} */ f, /** @type {number} */ ms) => setTimeout(f, ms), clearTimeout: (/** @type {any} */ h) => clearTimeout(h), now: () => Date.now(),
    });
    let code = 1;
    try {
        const base = await dryRunReport(session, { address: pair.address, amount: opts.amount, from: opts.from, protectionBps: opts.protectionBps }, (d) => blake2AsU8a(d, 512));
        for (const l of base.lines) console.log(l);
        if (!base.plan) { console.log('\nFAIL: the swap could not be built; see above. Nothing was sent.'); } else {
            const r = await feeCheck({ api: client.api(), pair, address: pair.address, plan: base.plan, assetId: FEE_KIND, submit: opts.submit });
            for (const l of r.lines) console.log(l);
            code = r.ok ? 0 : 1;
            console.log(r.ok ? `\nOK: every step passed with the fee paid in ${FEE_SYMBOL}.` : '\nFAIL: see the lines above.');
        }
    } finally {
        await session.close().catch(() => {});
    }
    process.exit(code);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((e) => { console.error(`FAILED: ${e instanceof Error ? e.message : String(e)}`); process.exit(1); });
}
