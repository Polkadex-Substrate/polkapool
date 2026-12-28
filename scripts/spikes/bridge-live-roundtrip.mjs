#!/usr/bin/env node
// Sprint 7 live evidence without the UI (docs/ROADMAP.md S7-2, S7-3, S7-4,
// S7-9): moves tUSDT Polkadex testnet to Sepolia and back through the app's
// own code (src/bridge, src/core/bridge, src/config), so a delivered move
// proves the app's encoding of HyperFungibleToken.send on Polkadex and of the
// approve and send on the Sepolia token gateway contract.
//
//   node --experimental-strip-types scripts/spikes/bridge-live-roundtrip.mjs
//     [--polkadex-address <ss58> --sepolia-address <0x address>] [--relayer-hours 72]
//     [--relayer-max-age-hours 24]
//     [--direction out|in|both] [--amount 2 | --amount-out 2 --amount-in 1] [--runs 1]
//     [--watch-minutes 90] [--rpc <wss url>] [--sepolia-rpc <https url>] [--send]
//
// Without --send it is a dry run, and nothing is signed or sent: the chain's
// genesis, name and runtime, the Sepolia chain id, the configured host and
// token contracts, the signed status file (held to the build's minimum
// sequence, DECISIONS 264), readiness (as
// bridge-394-check.mjs), the relayer check (#168: the last delivered message
// each way that final chain data shows), balances on both sides, the
// BridgeFees value, the minimums and every refusal rule, then what a live run
// would do. With --send the same checks must all pass, the amounts must be
// within the live cap (LIVE_CAP, 5 tUSDT per leg, DECISIONS 279),
// and the person running it types the confirmation the script shows; then
// each leg that passes every check, and the signed status file read again
// just before it is signed, is sent and watched until delivery
// (receiving balance and destination receipt) or until --watch-minutes, which
// bounds only the watching: the transfer itself has timeout 0 and never
// expires. Every read of the status file in one run keeps the app's floor
// (DECISIONS 288): the highest signed sequence and its body, so a file below
// it, or a different signed file at it, refuses the move.
//
// Two secrets, a Polkadex throwaway account secret and a Sepolia throwaway
// private key, are asked for at a hidden prompt, or as a fallback come from
// the environment variables in core.SECRET_ENV: never from arguments or a
// file, never printed and never written. A dry run given both addresses reads neither. The evidence file
// (bridge-roundtrip-<time>.json, in the current directory, ignored by git)
// holds addresses, references, balances, fees, times and the checks, and is
// checked for both secrets before it is written. The pure parts are
// scripts/spikes/lib/roundtrip.ts and scripts/spikes/lib/relayer.ts.
// Exit 0 = dry run with nothing refused and every check passed, or every leg
// delivered; 1 otherwise; 2 = bad arguments or secrets. main() takes every
// network client, the prompts, the clock and the key factory as dependencies
// (realDeps), so its gates are tested end to end with fakes.

import { renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { TESTNET } from '../../src/config/networks.ts';
import { parseAmount } from '../../src/core/amounts/parse.ts';
import { spendableAsset, spendableNative } from '../../src/core/amounts/balances.ts';
import { bridgeBudget, convertAmount, roundDownForDestination } from '../../src/core/bridge/amount.ts';
import { capVerdict } from '../../src/core/bridge/caps.ts';
import { checkSs58 } from '../../src/core/encoding/ss58.ts';
import { addressWord, asciiHex, call, SENT_TOPIC, uint } from '../../src/bridge/abi.ts';
import { mayStart, parseStatusBody } from '../../src/core/status/statusFile.ts';
import { judgeStatus } from '../../src/chain/statusClient.ts';
import * as core from './lib/roundtrip.ts';
import * as relayer from './lib/relayer.ts';

/** @typedef {import('./lib/roundtrip.ts').LegInput} LegInput */
/** @typedef {import('./lib/roundtrip.ts').LegRecord} LegRecord */
/** @typedef {import('./lib/roundtrip.ts').Balances} Balances */
/** @typedef {import('./lib/roundtrip.ts').Unit} Unit */
/** @typedef {import('../../src/bridge/polkadex.ts').Route} Route */
/** @typedef {import('../../src/bridge/evm.ts').Eip1193} Eip1193 */
/** @typedef {import('../../src/bridge/evm.ts').Rpc} Rpc */
/** @typedef {Readonly<import('../../src/config/networks.ts').PolkadexNetworkConfig>} Net */
/** @typedef {import('../../src/chain/statusClient.ts').Floor} Floor */
/** @typedef {import('../../src/core/status/statusFile.ts').StatusState} StatusState */
/** @typedef {import('../../src/core/status/statusFile.ts').SigVerifier} SigVerifier */
/**
 * A status as the app decides it, with the reason for a rollback in plain words.
 * @typedef {StatusState & { detail?: string }} ReadState
 */
/**
 * Everything a leg uses. session and evm are the app's ChainSession and
 * EvmBridge (fakes in the tests); they stay loosely typed here, as the
 * polkadot.js objects do in src/chain.
 * @typedef {{ net: Net, session: any, evm: any, wallet: Eip1193, polkadex: { address: string, signer: unknown },
 *   sepolia: { address: string }, ready: boolean, hash: (d: Uint8Array) => Uint8Array,
 *   now: () => number, sleep: (ms: number) => Promise<void>, log: (line: string) => void }} Ctx
 */
/**
 * gate: read just before anything is signed; any reason it gives (the signed
 * status file now refuses the move) stops the leg with nothing sent.
 * @typedef {{ text: string, send: boolean, run: number, watchMs: number, pollMs: number, readMs?: number, checkpoint?: (partial: LegRecord) => void, gate?: () => Promise<string[]> }} LegOptions
 */

/** @param {unknown} e */
export const message = (e) => (e instanceof Error ? e.message : String(e));
/** The longest one network read may take before it counts as not answered (L5). */
const READ_MS = 60_000;
/** @type {(ms: number) => Promise<void>} */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * `promise`, or a rejection named Timeout after `ms`: no wait is unbounded.
 * @template T
 * @param {Promise<T>} promise @param {number} ms @param {string} what
 * @returns {Promise<T>}
 */
export function bounded(promise, ms, what) {
  /** @type {any} */
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`${what} did not answer within ${ms / 1000} s`), { name: 'Timeout' })), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}
/** @param {unknown} e */
const timedOut = (e) => e instanceof Error && e.name === 'Timeout';

/** Errors that settle a move; anything else (a dropped connection, a timeout) is read again. */
const FINAL_ERRORS = new Set(['move.failed', 'move.changed', 'move.unknown', 'move.invalid']);

/**
 * Reads one line without echoing it. Only from a terminal: a pipe, a file or
 * the environment are refused, so a secret is never stored to feed it.
 * @param {string} question
 * @param {{ input: any, output: { write(s: string): unknown } }} [io]
 * @returns {Promise<string>}
 */
export function readHidden(question, io = { input: process.stdin, output: process.stderr }) {
  const { input, output } = io;
  if (!input.isTTY || typeof input.setRawMode !== 'function') {
    return Promise.reject(new Error(`run this in a terminal, or set ${core.SECRET_ENV.polkadex} and ${core.SECRET_ENV.sepolia}: the secrets come from a hidden prompt or those variables only`));
  }
  output.write(question);
  return new Promise((resolve, reject) => {
    let value = '';
    /** @param {Error | null} err */
    const finish = (err) => {
      input.removeListener('data', onData);
      input.setRawMode(false);
      input.pause();
      output.write('\n');
      if (err) reject(err); else resolve(value);
    };
    /** @param {Buffer | string} chunk */
    function onData(chunk) {
      for (const ch of String(chunk)) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') { finish(null); return; }
        if (ch === '\u0003') { finish(new Error('cancelled')); return; }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else if (ch >= ' ') value += ch;
      }
    }
    input.setRawMode(true);
    input.setEncoding('utf8');
    input.on('data', onData);
    input.resume();
  });
}

/**
 * A polkadot.js signer over a keypair, for the app's submit path (which asks
 * a wallet extension the same way).
 * @param {{ address: string }} pair the Keyring pair
 * @param {any} registry the connected api's registry
 */
export function pairSigner(pair, registry) {
  let id = 0;
  return {
    /** @param {{ address: string, version: number }} payload */
    async signPayload(payload) {
      if (payload.address !== pair.address) throw new Error('the payload is for another account');
      const { signature } = registry.createType('ExtrinsicPayload', payload, { version: payload.version }).sign(pair);
      return { id: ++id, signature };
    },
  };
}

/**
 * A wallet for the app's EvmBridge.send: answers eth_chainId and
 * eth_accounts, and signs eth_sendTransaction locally as a legacy EIP-155
 * transaction (gas and gas price with core.SIGNER_HEADROOM, 25%, each), after checking that the
 * account can pay the most it can cost. The private key stays inside `sign`.
 * @param {{ address: string, rpc: Rpc, chainId: number, sign: (payload: Uint8Array) => { r: Uint8Array, s: Uint8Array, recovery: number }, keccak: (data: Uint8Array) => Uint8Array }} o
 * @returns {Eip1193}
 */
export function localEvmWallet({ address, rpc, chainId, sign, keccak }) {
  return {
    async request({ method, params = [] }) {
      if (method === 'eth_chainId') return rpc('eth_chainId', []);
      if (method === 'eth_accounts') return [address];
      if (method !== 'eth_sendTransaction') throw new Error(`the local wallet does not answer ${method}`);
      const tx = /** @type {{ from: string, to: string, data: string, value?: string, chainId?: string }} */ (params[0]);
      if (!tx || String(tx.from).toLowerCase() !== address.toLowerCase()) throw new Error('move.accountChanged');
      if (tx.chainId !== undefined && BigInt(tx.chainId) !== BigInt(chainId)) throw new Error('move.wrongNetwork');
      const value = BigInt(tx.value ?? '0x0');
      const [nonce, price, estimate, balance] = await Promise.all([
        rpc('eth_getTransactionCount', [address, 'pending']), rpc('eth_gasPrice', []),
        rpc('eth_estimateGas', [{ from: tx.from, to: tx.to, data: tx.data, value: `0x${value.toString(16)}` }]), rpc('eth_getBalance', [address, 'latest']),
      ]);
      const legacy = { nonce: BigInt(nonce), gasPrice: core.withHeadroom(BigInt(price), core.SIGNER_HEADROOM), gas: core.withHeadroom(BigInt(estimate), core.SIGNER_HEADROOM), to: tx.to, value, data: tx.data, chainId: BigInt(chainId) };
      const most = legacy.gas * legacy.gasPrice + value;
      if (BigInt(balance) < most) throw new Error(`not enough Sepolia ETH: this transaction can cost up to ${most} wei and the account holds ${BigInt(balance)}`);
      const raw = core.legacySignedTx(legacy, sign(core.legacySigningPayload(legacy)));
      const expected = core.bytesHex(keccak(core.hexBytes(raw)));
      const hash = String(await rpc('eth_sendRawTransaction', [raw]));
      if (hash.toLowerCase() !== expected) throw new Error(`the node returned reference ${hash} for transaction ${expected}`);
      return hash;
    },
  };
}

/** @param {any} evm @param {string} token @param {string} who */
const tokenBalance = async (evm, token, who) => uint(await evm.read(token, call('balanceOf(address)', addressWord(who))));
/** @param {any} evm @param {string} who */
const ethBalance = async (evm, who) => BigInt(await evm.rpc('eth_getBalance', [who, 'latest']));

/**
 * The units of one leg.
 * @param {Net} net @param {Route} route @param {'out' | 'in'} direction
 * @returns {LegInput['units']}
 */
export function unitsFor(net, route, direction) {
  const usdt = /** @type {NonNullable<Net['assets']['USDT']>} */ (net.assets.USDT), bridge = /** @type {NonNullable<Net['bridge']>} */ (net.bridge);
  const polkadex = { symbol: usdt.symbol, decimals: route.localDecimals };
  const sepolia = { symbol: `${usdt.symbol} on ${bridge.chainName}`, decimals: route.evmDecimals };
  const pdex = { symbol: net.assets.PDEX.symbol, decimals: net.assets.PDEX.decimals };
  const eth = { symbol: bridge.nativeCurrency.symbol, decimals: bridge.nativeCurrency.decimals };
  return direction === 'out' ? { source: polkadex, dest: sepolia, sourceGas: pdex, destGas: eth } : { source: sepolia, dest: polkadex, sourceGas: eth, destGas: pdex };
}

/**
 * Watches for delivery until both the receiving balance has risen and the
 * destination receipt has been read, or until `deadline`. A read that fails
 * for a passing reason is tried again at the next poll.
 * @param {{ now: () => number, sleep: (ms: number) => Promise<void>, log: (s: string) => void, deadline: number, pollMs: number,
 *   confirmed: () => Promise<boolean>, balance: () => Promise<bigint>, before: bigint, readMs?: number }} w
 */
export async function watchDelivery(w) {
  /** @type {number | null} */
  let arrivedAt = null;
  /** @type {number | null} */
  let confirmedAt = null;
  const readMs = w.readMs ?? READ_MS;
  for (;;) {
    if (confirmedAt === null) {
      try { if (await bounded(w.confirmed(), readMs, 'the delivery receipt read')) confirmedAt = w.now(); } catch (e) {
        if (FINAL_ERRORS.has(message(e))) throw e;
        w.log(`delivery receipt not readable yet (${message(e)}); trying again`);
      }
    }
    if (arrivedAt === null) {
      try { if (await bounded(w.balance(), readMs, 'the receiving balance read') > w.before) arrivedAt = w.now(); } catch (e) { w.log(`receiving balance not readable (${message(e)}); trying again`); }
    }
    if ((arrivedAt !== null && confirmedAt !== null) || w.now() >= w.deadline) return { arrivedAt, confirmedAt };
    await w.sleep(w.pollMs);
  }
}

/**
 * The app's submit path (BridgeChain.send) until the move is final on
 * Polkadex, refused or unknown, or until `timeoutMs`.
 * @param {any} chain @param {unknown} plan @param {string} callHex @param {{ address: string, signer: unknown }} account
 * @param {{ timeoutMs: number, now: () => number, onHash?: (hash: string) => void }} o
 * @returns {Promise<{ ok: boolean, reason: string, hash: string | null, firstBlock: number | null, events: readonly any[], at: number | null }>}
 */
export function submitAndWait(chain, plan, callHex, account, { timeoutMs, now, onHash }) {
  return new Promise((resolve) => {
    /** @type {string | null} */
    let hash = null;
    /** @type {number | null} */
    let firstBlock = null;
    /** @type {readonly any[]} */
    let events = [];
    let settled = false;
    /** @type {{ cancelWatch(): void } | null} */
    let handle = null;
    /** @param {boolean} ok @param {string} reason */
    const done = (ok, reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (handle) handle.cancelWatch();
      resolve({ ok, reason, hash, firstBlock, events, at: ok ? now() : null });
    };
    const timer = setTimeout(() => done(false, 'not final on Polkadex within the watch time; check the reference before sending again'), timeoutMs);
    try {
      handle = chain.send(plan, callHex, account, {
        /** @param {any} e */
        emit(e) {
          if (e.type === 'finalized') done(e.outcome.ok === true, e.outcome.ok === true ? 'final' : `final with an error: ${JSON.stringify(e.outcome)}`);
          else if (e.type === 'thrown') done(false, `not sent: ${e.failure.code}`);
          else if (e.type === 'walletRejected') done(false, 'the signer refused');
          else if (e.type === 'eraExpired') done(false, 'the sending window passed without the transaction; it was not sent');
          else if (e.type === 'pool' && e.status === 'Invalid') done(false, 'the node refused the transaction as invalid');
          else if (e.type === 'sendUnknown') done(false, 'the connection failed after signing; the outcome is unknown, check the reference before sending again');
        },
        /** @param {string} h */
        onTxHash(h) { hash = h; if (onHash) onHash(h); },
        /** @param {number} n */
        onSentBlock(n) { firstBlock = n; },
        /** @param {{ finalized: boolean, events: readonly any[] }} info */
        onIncluded(info) { if (info.finalized) events = info.events; },
      });
    } catch (e) { done(false, message(e)); }
  });
}

/** The note on a leg the status file stopped just before it was sent. */
export const STATUS_AGAIN = 'the signed status file, read again just before sending, refuses this move now: nothing was sent';

/**
 * Asks the leg's gate, if any; a refusal is recorded on the leg.
 * @param {LegOptions} o @param {LegInput} leg @returns {Promise<boolean>} true when the leg must stop
 */
async function gateStops(o, leg) {
  if (!o.gate) return false;
  const reasons = await o.gate();
  if (!reasons.length) return false;
  leg.refused = reasons;
  leg.notes.push(STATUS_AGAIN);
  return true;
}

/** @param {LegOptions} o @param {'out' | 'in'} direction @returns {LegInput} */
const blankLeg = (o, direction) => ({
  direction, run: o.run, mode: o.send ? 'send' : 'dryRun',
  units: { source: { symbol: '?', decimals: 0 }, dest: { symbol: '?', decimals: 0 }, sourceGas: { symbol: '?', decimals: 0 }, destGas: { symbol: '?', decimals: 0 } },
  sender: '', recipient: '', amount: 0n, expectedReceived: 0n, tokenFee: 0n, deliveryFee: 0n, networkFee: 0n, events: null,
  references: { approvals: [], send: null, commitment: null }, before: null, after: null,
  times: { sentAt: null, sourceFinalAt: null, arrivedAt: null, confirmedAt: null }, refused: [], error: null, notes: [],
});

/**
 * Polkadex to Sepolia, tUSDT: the review the app builds (round down to what
 * Sepolia holds, the BridgeFees value unless the sender is the collector, the
 * configured timeout and relayer fee), the app's budget and refusal rules,
 * then with `send` the app's submit path and the watch for delivery.
 * @param {Ctx} ctx @param {LegOptions} o @returns {Promise<LegRecord>}
 */
export async function outboundLeg(ctx, o) {
  const { net, session, evm } = ctx;
  const bridge = /** @type {NonNullable<Net['bridge']>} */ (net.bridge), usdt = /** @type {NonNullable<Net['assets']['USDT']>} */ (net.assets.USDT);
  const chain = session.bridge, leg = blankLeg(o, 'out');
  try {
    const route = await chain.route('USDT');
    const token = await evm.checkRoute(route);
    leg.units = unitsFor(net, route, 'out');
    const parsed = parseAmount(o.text, route.localDecimals);
    if (!parsed.ok) throw new Error(`the amount ${o.text} cannot be read (${parsed.reason})`);
    const { sent: amount, received, dropped } = roundDownForDestination(parsed.value, route.localDecimals, route.evmDecimals);
    const owner = ctx.polkadex.address, recipient = ctx.sepolia.address.toLowerCase();
    const tokenFee = owner === route.collector ? 0n : route.tokenFee;
    const plan = { assetId: route.assetId, destination: { Evm: bridge.chainId }, recipient, amount, timeout: bridge.timeoutSeconds, relayerFee: bridge.relayerFee, callData: null };
    const callHex = chain.describe(plan);
    const networkFee = await chain.fee(plan, owner);
    /** @returns {Promise<{ b: Balances, raw: any }>} */
    const read = async () => {
      const raw = await session.balances(owner);
      return { raw, b: { sourceToken: raw.usdt.balance, sourceGas: raw.native.free, destToken: await tokenBalance(evm, token, recipient), destGas: await ethBalance(evm, recipient) } };
    };
    const before = await read();
    Object.assign(leg, { sender: owner, recipient, amount, expectedReceived: received, tokenFee, deliveryFee: bridge.relayerFee, networkFee, before: before.b });
    leg.notes.push(`Polkadex call ${callHex} (HyperFungibleToken.send: asset ${route.assetId}, to ${bridge.chainName} ${bridge.chainId}, timeout ${bridge.timeoutSeconds}, relayer fee ${bridge.relayerFee})`);
    leg.notes.push(`minimums: ${core.show(usdt.minBalance, leg.units.source)} stays on Polkadex, ${core.show(net.assets.PDEX.minBalance, leg.units.sourceGas)} existential deposit`);
    if (dropped > 0n) leg.notes.push(`rounded down by ${core.show(dropped, leg.units.source)} to what ${bridge.chainName} can hold`);
    leg.refused = core.outRefusals({
      ready: ctx.ready, isTestnet: net.isTestnet, timeout: bridge.timeoutSeconds, cap: capVerdict(amount, bridge.advisoryCaps.out.USDT),
      amount, budget: bridgeBudget(amount, tokenFee, bridge.relayerFee, networkFee, false),
      usdtSpendable: spendableAsset(before.raw.usdt, usdt.minBalance, true), pdexSpendable: spendableNative(before.raw.native, net.assets.PDEX.minBalance, true),
      units: { usdt: leg.units.source, pdex: leg.units.sourceGas },
    });
    if (leg.refused.length || !o.send) return core.legRecord(leg);
    if (await gateStops(o, leg)) return core.legRecord(leg);
    leg.times.sentAt = ctx.now();
    const deadline = leg.times.sentAt + o.watchMs, readMs = o.readMs ?? READ_MS;
    /** M1: the reference is shown and saved the moment it is known, before anything is waited for. */
    const checkpoint = () => { if (o.checkpoint) o.checkpoint(core.legRecord(leg)); };
    try {
      ctx.log(`run ${o.run} out: sending ${core.show(amount, leg.units.source)} to ${recipient}`);
      const sent = await submitAndWait(chain, plan, callHex, ctx.polkadex, { timeoutMs: o.watchMs, now: ctx.now, onHash: (h) => {
        leg.references.send = h;
        ctx.log(`run ${o.run} out: Polkadex transaction ${h}`);
        checkpoint();
      } });
      leg.references.send = sent.hash;
      if (!sent.ok || sent.firstBlock === null || sent.hash === null) throw new Error(sent.reason);
      leg.times.sourceFinalAt = sent.at;
      const facts = core.outboundEventFacts(sent.events);
      leg.events = facts;
      /** @type {any} */
      let source = { state: 'pending' };
      while (source.state === 'pending' && ctx.now() < deadline) {
        try { source = await bounded(chain.source(sent.hash, sent.firstBlock, callHex, owner), readMs, 'the Polkadex read of the send'); } catch (e) {
          if (!timedOut(e)) throw e;
          ctx.log(`${message(e)}; trying again`);
        }
        if (source.state === 'pending') await ctx.sleep(o.pollMs);
      }
      if (source.state !== 'sent') throw new Error(`the send is ${source.state} on Polkadex`);
      const commitment = String(source.commitment);
      leg.references.commitment = commitment;
      checkpoint();
      if (facts.commitment !== null && facts.commitment !== commitment.toLowerCase()) leg.notes.push(`the TokenSent event names ${facts.commitment}, the block read names ${commitment}`);
      ctx.log(`run ${o.run} out: final on Polkadex, delivery reference ${commitment}; watching ${bridge.chainName}`);
      const w = await watchDelivery({ now: ctx.now, sleep: ctx.sleep, log: ctx.log, deadline, pollMs: o.pollMs, readMs, before: before.b.destToken,
        confirmed: () => evm.delivered(commitment), balance: () => tokenBalance(evm, token, recipient) });
      Object.assign(leg.times, w);
      if (w.arrivedAt === null || w.confirmedAt === null) leg.notes.push(`watching stopped after ${o.watchMs / 60000} minutes; the move has timeout 0 and may still arrive: do not send it again, check the references`);
    } catch (e) { leg.error = message(e); }
    try { leg.after = (await read()).b; } catch (e) { leg.notes.push(`balances after could not be read: ${message(e)}`); }
  } catch (e) { leg.error = message(e); }
  return core.legRecord(leg);
}

/**
 * Waits until a Sepolia transaction is in a block with status 1 (the token
 * permission; the app's quote reads the allowance at the latest block).
 * @param {any} evm @param {string} hash @param {{ now: () => number, sleep: (ms: number) => Promise<void>, deadline: number, pollMs: number, readMs?: number }} w
 */
export async function untilMined(evm, hash, w) {
  for (;;) {
    /** @type {any} */
    let r = null;
    try { r = await bounded(evm.rpc('eth_getTransactionReceipt', [hash]), w.readMs ?? READ_MS, 'the Sepolia receipt read'); } catch (e) { if (!timedOut(e)) throw e; }
    if (r) {
      if (BigInt(r.status) !== 1n) throw new Error(`the token permission ${hash} failed on Sepolia`);
      return;
    }
    if (w.now() >= w.deadline) throw new Error(`the token permission ${hash} was not in a block within the watch time`);
    await w.sleep(w.pollMs);
  }
}

/**
 * Sepolia to Polkadex, tUSDT: the app's quote (route checks, the contract's
 * feeOf, the delivery fee, allowance, balances, gas), the app's budget and
 * refusal rules, then with `send` the token permission when the quote asks
 * for one (waited for, then quoted again), the send, and the watch for
 * delivery on Polkadex.
 * @param {Ctx} ctx @param {LegOptions} o @returns {Promise<LegRecord>}
 */
export async function inboundLeg(ctx, o) {
  const { net, session, evm } = ctx;
  const bridge = /** @type {NonNullable<Net['bridge']>} */ (net.bridge), chain = session.bridge, leg = blankLeg(o, 'in');
  try {
    const route = await chain.route('USDT');
    leg.units = unitsFor(net, route, 'in');
    const parsed = parseAmount(o.text, route.evmDecimals);
    if (!parsed.ok) throw new Error(`the amount ${o.text} cannot be read (${parsed.reason})`);
    const amount = parsed.value, received = convertAmount(amount, route.evmDecimals, route.localDecimals);
    const sender = ctx.sepolia.address.toLowerCase(), recipient = ctx.polkadex.address;
    const decoded = checkSs58(recipient, ctx.hash);
    if (!decoded.ok) throw new Error('move.invalid');
    const to = `0x${Array.from(decoded.publicKey, (b) => b.toString(16).padStart(2, '0')).join('')}`;
    /**
     * The app's budget, with the gas the local signer will demand (L7).
     * @param {bigint} amount @param {any} q
     */
    const inBudget = (amount, q) => {
      const gasFee = q.approval ? q.approvalGasFee : q.gasFee, b = bridgeBudget(amount, q.tokenFee, q.value, gasFee, false);
      const signer = q.value + core.signerCost(gasFee);
      return signer > b.native ? { ...b, native: signer } : b;
    };
    /** @param {any} q */
    const refusals = async (q) => core.inRefusals({
      ready: ctx.ready, isTestnet: net.isTestnet, timeout: bridge.timeoutSeconds, cap: capVerdict(received, bridge.advisoryCaps.in.USDT), amount,
      budget: inBudget(amount, q),
      tokenBalance: q.balance, ethBalance: q.nativeBalance, receivingStatus: (await session.balances(recipient)).usdt.status,
      units: { token: leg.units.source, eth: leg.units.sourceGas },
    });
    let q = await evm.quote(route, sender, to, amount);
    /** @returns {Promise<Balances>} */
    const read = async () => {
      const raw = await session.balances(recipient);
      return { sourceToken: await tokenBalance(evm, q.token, sender), sourceGas: await ethBalance(evm, sender), destToken: raw.usdt.balance, destGas: raw.native.free };
    };
    /** @param {any} quote */
    const fees = (quote) => Object.assign(leg, { tokenFee: quote.tokenFee, deliveryFee: quote.value, networkFee: quote.approval ? quote.approvalGasFee : quote.gasFee });
    Object.assign(leg, { sender, recipient, amount, expectedReceived: received, before: await read() });
    fees(q);
    leg.notes.push(`${bridge.chainName} send ${q.send.data} to ${q.send.to} with value ${BigInt(q.send.value)}`);
    if (q.approval) leg.notes.push(`a token permission is needed first (${q.approval.data}); with --send it is sent, waited for, and the move is quoted again`);
    leg.refused = await refusals(q);
    if (leg.refused.length || !o.send) return core.legRecord(leg);
    const deadline = ctx.now() + o.watchMs, readMs = o.readMs ?? READ_MS;
    /** M1: each reference is shown and saved the moment it is known. */
    const checkpoint = () => { if (o.checkpoint) o.checkpoint(core.legRecord(leg)); };
    try {
      for (let i = 0; q.approval && i < 2; i++) {
        if (await gateStops(o, leg)) return core.legRecord(leg);
        ctx.log(`run ${o.run} in: sending the token permission`);
        const h = await evm.send(ctx.wallet, q.approval);
        leg.references.approvals.push(h);
        ctx.log(`run ${o.run} in: token permission transaction ${h}`);
        checkpoint();
        await untilMined(evm, h, { now: ctx.now, sleep: ctx.sleep, deadline, pollMs: o.pollMs, readMs });
        q = await evm.quote(route, sender, to, amount);
        fees(q);
        leg.refused = await refusals(q);
        if (leg.refused.length) return core.legRecord(leg);
      }
      if (q.approval) throw new Error('the token permission still falls short after two approvals');
      // The balances first, so the status read is the last step before the signing call (DECISIONS 266 and 288).
      leg.before = await read();
      if (await gateStops(o, leg)) return core.legRecord(leg);
      leg.times.sentAt = ctx.now();
      ctx.log(`run ${o.run} in: sending ${core.show(amount, leg.units.source)} to ${recipient}`);
      const sendTx = q.send;
      const hash = await evm.send(ctx.wallet, sendTx);
      leg.references.send = hash;
      ctx.log(`run ${o.run} in: ${bridge.chainName} transaction ${hash}`);
      checkpoint();
      /** @type {string | null} */
      let commitment = null;
      const w = await watchDelivery({ now: ctx.now, sleep: ctx.sleep, log: ctx.log, deadline: leg.times.sentAt + o.watchMs, pollMs: o.pollMs, readMs, before: leg.before.destToken,
        confirmed: async () => {
          if (commitment === null) {
            commitment = await evm.sent(hash, sendTx);
            if (commitment === null) return false;
            leg.references.commitment = commitment;
            leg.times.sourceFinalAt = ctx.now();
            checkpoint();
            ctx.log(`run ${o.run} in: final on ${bridge.chainName}, delivery reference ${commitment}`);
          }
          return session.bridge.delivered(commitment);
        },
        balance: async () => (await session.balances(recipient)).usdt.balance });
      Object.assign(leg.times, w);
      if (w.arrivedAt === null || w.confirmedAt === null) leg.notes.push(`watching stopped after ${o.watchMs / 60000} minutes; the move has timeout 0 and may still arrive: do not send it again, check the references`);
    } catch (e) { leg.error = message(e); }
    try { leg.after = await read(); } catch (e) { leg.notes.push(`balances after could not be read: ${message(e)}`); }
  } catch (e) { leg.error = message(e); }
  return core.legRecord(leg);
}

/**
 * Every run, each direction in order, saving the evidence after each leg.
 * With --send the first leg that is not delivered stops the rest: nothing
 * more is sent while a move is unsettled. With --send and `status`, the
 * signed status file is read and verified again just before each send (the
 * leg's gate): a file that now refuses the move stops the run there, and the
 * refused leg is saved to the evidence.
 * @param {Ctx} ctx
 * @param {{ directions: ('out' | 'in')[], runs: number, send: boolean, amount: Record<'out' | 'in', string>, watchMinutes: number }} opts
 * @param {{ save: (legs: LegRecord[]) => void, legs?: { out: typeof outboundLeg, in: typeof inboundLeg }, pollMs?: number, readMs?: number,
 *   status?: (direction: 'out' | 'in') => Promise<string[]> }} deps
 * @returns {Promise<LegRecord[]>}
 */
export async function runLegs(ctx, opts, { save, legs: fns = { out: outboundLeg, in: inboundLeg }, pollMs = core.LIMITS.pollSeconds * 1000, readMs = READ_MS, status }) {
  /** @type {LegRecord[]} */
  const legs = [];
  for (let run = 1; run <= opts.runs; run++) {
    for (const d of opts.directions) {
      const checkpoint = (/** @type {LegRecord} */ partial) => save([...legs, partial]);
      const gate = opts.send && status ? { gate: () => status(d) } : {};
      const rec = await fns[d](ctx, { text: opts.amount[d], send: opts.send, run, watchMs: opts.watchMinutes * 60_000, pollMs, readMs, checkpoint, ...gate });
      legs.push(rec);
      save(legs);
      if (opts.send && rec.outcome !== 'delivered') {
        ctx.log(`stopping: run ${run} ${d} is ${rec.outcome}; nothing more is sent`);
        return legs;
      }
    }
  }
  return legs;
}

/**
 * Writes `text` to a temporary file next to `file` (owner only), then renames
 * it over `file`: a reader or an interrupted run never sees half a file.
 * @param {string} file @param {string} text
 * @param {{ writeFileSync: (f: string, t: string, o: { mode: number }) => void, renameSync: (a: string, b: string) => void }} [fs]
 */
export function atomicWrite(file, text, fs = { writeFileSync, renameSync }) {
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, text, { mode: 0o600 });
  fs.renameSync(temp, file);
}

/**
 * Writes the evidence, refusing when either secret would be in it.
 * @param {string} file @param {import('./lib/roundtrip.ts').Evidence} ev @param {readonly string[]} secrets
 * @param {(file: string, text: string) => void} [write]
 */
export function writeEvidence(file, ev, secrets, write = atomicWrite) {
  const text = `${JSON.stringify(ev, null, 2)}\n`;
  if (core.containsSecret(text, secrets)) throw new Error('refusing to write the evidence: it would contain a secret');
  write(file, text);
}

/**
 * Reads one visible line (the typed confirmation). Only from a terminal.
 * Resumes the input first: the hidden prompt leaves it paused (DECISIONS 261).
 * @param {string} question
 * @param {{ input: any, output: { write(s: string): unknown } }} [io]
 * @returns {Promise<string>}
 */
export function readLine(question, io = { input: process.stdin, output: process.stderr }) {
  const { input, output } = io;
  if (!input.isTTY) return Promise.reject(new Error('run this in a terminal: a live run needs the typed confirmation'));
  output.write(question);
  return new Promise((resolve) => {
    let value = '';
    /** @param {Buffer | string} chunk */
    function onData(chunk) {
      for (const ch of String(chunk)) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') {
          input.removeListener('data', onData);
          input.pause();
          resolve(value.trim());
          return;
        }
        value += ch;
      }
    }
    input.setEncoding('utf8');
    input.on('data', onData);
    input.resume();
  });
}

/**
 * The two secrets, asked for with `ask` (the hidden prompt). The fallback,
 * for a terminal where the prompt does not work: the environment variables
 * in core.SECRET_ENV, used instead when set (the run sheet sets them only in
 * a subshell). Both variables are removed from this process's environment
 * at once, set or not.
 * @param {Record<string, string | undefined>} env
 * @param {(question: string) => Promise<string>} ask
 * @returns {Promise<{ polkadex: string, sepolia: string, keys: 'environment' | 'prompt' | 'environment and prompt' }>}
 */
export async function readSecrets(env, ask) {
  const given = { polkadex: env[core.SECRET_ENV.polkadex], sepolia: env[core.SECRET_ENV.sepolia] };
  delete env[core.SECRET_ENV.polkadex];
  delete env[core.SECRET_ENV.sepolia];
  /** @param {string | undefined} v @param {string} q */
  const one = async (v, q) => (typeof v === 'string' && v.trim() !== '' ? { value: v.trim(), from: 'environment' } : { value: (await ask(q)).trim(), from: 'prompt' });
  const p = await one(given.polkadex, 'Polkadex throwaway account secret (mnemonic or URI, hidden): ');
  const s = await one(given.sepolia, 'Sepolia throwaway private key (hidden): ');
  return { polkadex: p.value, sepolia: s.value, keys: p.from === s.from ? /** @type {'environment' | 'prompt'} */ (p.from) : 'environment and prompt' };
}

/**
 * The configured Sepolia host and token contracts have code (the legs then
 * check each route contract's host, pause, underlying and decimals).
 * @param {any} evm @param {NonNullable<Net['bridge']>} bridge
 */
export async function contractCheck(evm, bridge) {
  /** @type {string[]} */
  const lines = [], problems = [];
  for (const [name, at] of /** @type {[string, string][]} */ ([['host', bridge.host], ['tUSDT token contract', bridge.tokens.USDT], ['PDEX token contract', bridge.tokens.PDEX]])) {
    const code = String(await evm.rpc('eth_getCode', [at, 'latest']));
    if (/^0x(?:[0-9a-fA-F]{2})+$/.test(code)) lines.push(`${bridge.chainName} ${name} ${at.toLowerCase()}: contract code present`);
    else problems.push(`no contract code at the configured ${bridge.chainName} ${name} ${at.toLowerCase()}`);
  }
  return { lines, problems };
}

/**
 * Why a file the app refuses as a rollback is one, in plain words: below the
 * build's minimum sequence, below the highest sequence read before in this
 * run, or a second signed body at that sequence.
 * @param {unknown} file a file that passed the signature check @param {Floor} floor @param {number} minSeq
 */
function rollbackDetail(file, floor, minSeq) {
  const seq = /** @type {import('../../src/core/status/statusFile.ts').StatusBody} */ (parseStatusBody(/** @type {{ body: string }} */ (file).body)).seq;
  if (seq < minSeq) return `sequence ${seq} is below this build's minimum sequence ${minSeq}`;
  if (seq < floor.seq) return `sequence ${seq} is lower than sequence ${floor.seq} read earlier in this run`;
  return `two different signed files carry sequence ${seq} in this run`;
}

/**
 * The signed status file as the app reads it, for one run (issue #204,
 * DECISIONS 288): 2 of 3 signatures, network, message key, not dated ahead,
 * not below the build's minimum sequence (status.minSeq, DECISIONS 264). The
 * reader keeps the app's floor across every read of the run, with the app's
 * own decision (judgeStatus in src/chain/statusClient.ts): the highest
 * authenticated sequence and its signed body, raised by a signed file even
 * when that file is refused for its date or message key. A file below the
 * floor, or a signed file with a different body at the floor's sequence, is a
 * rollback, and after such a conflict only a higher sequence is accepted. A
 * file that cannot be read changes nothing.
 * @param {Net} net
 * @param {{ fetchText: (url: string) => Promise<string>, verify: SigVerifier, now: () => number }} d
 */
export function statusReader(net, { fetchText, verify, now }) {
  /** @type {Floor | null} */
  let floor = null;
  const sigs = { keys: net.status.publicKeys, threshold: net.status.threshold, network: net.id, verify };
  return {
    /** The floor kept so far: the highest authenticated sequence and its signed file. */
    floor: () => floor,
    /** @returns {Promise<ReadState>} */
    async read() {
      /** @type {unknown} */
      let file;
      try { file = JSON.parse(await fetchText(net.status.url)); } catch { return { kind: 'unverified', reason: 'unreachable' }; }
      const minSeq = net.status.minSeq;
      const r = judgeStatus(file, floor, sigs, Math.floor(now() / 1000), minSeq);
      floor = r.floor;
      if (r.next.kind === 'unverified' && r.next.reason === 'rollback') return { ...r.next, detail: rollbackDetail(file, /** @type {Floor} */ (floor), minSeq) };
      return r.next;
    },
  };
}

/**
 * One read with no floor kept before it (a first visit), held to the build's
 * minimum sequence.
 * @param {Net} net
 * @param {{ fetchText: (url: string) => Promise<string>, verify: SigVerifier, nowS: number }} d
 * @returns {Promise<ReadState>}
 */
export function readStatus(net, { fetchText, verify, nowS }) {
  return statusReader(net, { fetchText, verify, now: () => nowS * 1000 }).read();
}

/**
 * What the status file says, and why the app would refuse a move in each
 * direction now (the kill switch: moveOut and moveIn).
 * @param {ReadState} state @param {readonly ('out' | 'in')[]} directions
 */
export function statusView(state, directions) {
  const feature = /** @type {const} */ ({ out: 'moveOut', in: 'moveIn' });
  if (state.kind !== 'verified') {
    const why = state.detail ? `${state.reason}: ${state.detail}` : state.reason;
    return { line: `status file: not verified (${why}); the app keeps new moves off`,
      refusals: directions.map((d) => `the signed status file is not verified (${why}), so the app would not start a move ${d}`) };
  }
  const b = state.body, { blockedCountries: _countries, ...open } = b, switches = { ...state, body: open };
  return {
    line: `status file: sequence ${b.seq}, mode ${b.mode}, switched off: ${b.off.length ? b.off.join(', ') : 'nothing'}${b.blockedCountries ? `, not offered in: ${b.blockedCountries.join(', ')}` : ''}`,
    // The switches only: the machine this runs on is no visitor, so its country says nothing (DECISIONS 315).
    refusals: directions.filter((d) => !mayStart(feature[d], switches))
      .map((d) => `the signed status file (sequence ${b.seq}, mode ${b.mode}) has ${feature[d]} off, so the app would not start a move ${d}`),
  };
}

/**
 * Every method of `o` with its answer bounded by `ms` (L5).
 * @template {object} T
 * @param {T} o @param {number} ms @param {string} label
 * @returns {T}
 */
export function boundedReader(o, ms, label) {
  return /** @type {T} */ (Object.fromEntries(Object.entries(o).map(([k, f]) => [k, (/** @type {any[]} */ ...a) => bounded(f(...a), ms, `the ${label} read (${k})`)])));
}

const ISMP_CHILD = asciiHex(':child_storage:default:ISMPv2');
const RECEIPTS = asciiHex('RequestReceipts');
/** @param {unknown} v */
const hexText = (v) => String(/** @type {any} */ (v).toHex()).toLowerCase();

/**
 * Final-block history on Polkadex for the relayer check, over raw JSON-RPC
 * (`call`, as bridge-394-check.mjs) with the connected api's storage keys and
 * event types. Reading old blocks needs a node that keeps their state.
 * @param {(method: string, params?: unknown[]) => Promise<any>} rpc @param {any} api
 * @returns {import('./lib/relayer.ts').PolkadexHistory}
 */
export function polkadexHistory(rpc, api) {
  /** @param {'nonce' | 'time' | 'events'} which @param {string} hash */
  const storage = async (which, hash) => {
    const key = which === 'nonce' ? api.query.ismp.nonce.key() : which === 'time' ? api.query.timestamp.now.key() : api.query.system.events.key();
    return rpc('state_getStorage', [key, hash]);
  };
  /** @param {{ hash: string }} b @returns {Promise<any[]>} */
  const events = async (b) => {
    const raw = await storage('events', b.hash);
    return raw ? [...api.registry.createType('Vec<FrameSystemEventRecord>', raw)] : [];
  };
  /** @param {any} r @param {string} method */
  const is = (r, method) => r.event.section === 'ismp' && r.event.method === method;
  return {
    async finalized() {
      const hash = String(await rpc('chain_getFinalizedHead', []));
      return { number: Number(BigInt((await rpc('chain_getHeader', [hash])).number)), hash };
    },
    async block(n) {
      const hash = await rpc('chain_getBlockHash', [n]);
      if (typeof hash !== 'string') throw new Error(`the Polkadex node has no block ${n}`);
      return { number: n, hash };
    },
    async nonce(b) { return relayer.leUint(await storage('nonce', b.hash)); },
    async time(b) { return Number(relayer.leUint(await storage('time', b.hash))); },
    async requests(b) {
      return (await events(b)).filter((r) => is(r, 'Request')).map((r) => {
        const [dest, , nonce, commitment] = r.event.data;
        return { destEvm: dest.isEvm ? Number(dest.asEvm.toString()) : null, nonce: BigInt(nonce.toString()), commitment: hexText(commitment) };
      });
    },
    async received(b, commitment) {
      const v = await rpc('childstate_getStorage', [ISMP_CHILD, RECEIPTS + commitment.slice(2), b.hash]);
      return typeof v === 'string' && v !== '0x';
    },
    async relayerOf(b, commitment) {
      const found = (await events(b)).find((r) => is(r, 'PostRequestHandled') && hexText(r.event.data[0].commitment) === commitment.toLowerCase());
      return found ? hexText(found.event.data[0].relayer) : null;
    },
  };
}

/**
 * Sepolia history for the relayer check: the route contracts' Sent logs to
 * Polkadex, the host's receipts (the app's read) and logs, blocks and senders.
 * @param {any} evm the app's EvmBridge @param {NonNullable<Net['bridge']>} bridge
 * @returns {import('./lib/relayer.ts').SepoliaHistory}
 */
export function sepoliaHistory(evm, bridge) {
  /** @param {number} n */
  const tag = (n) => `0x${n.toString(16)}`;
  /** @param {any} b */
  const ms = (b) => Number(BigInt(b.timestamp)) * 1000;
  return {
    async head() { const b = await evm.rpc('eth_getBlockByNumber', ['latest', false]); return { number: Number(BigInt(b.number)), time: ms(b) }; },
    async time(n) { return ms(await evm.rpc('eth_getBlockByNumber', [tag(n), false])); },
    async sent(from, to) {
      /** @type {any[]} */
      const logs = await evm.rpc('eth_getLogs', [{ address: [bridge.tokens.USDT, bridge.tokens.PDEX], topics: [SENT_TOPIC], fromBlock: tag(from), toBlock: tag(to) }]);
      return logs.flatMap((l) => {
        const d = relayer.sentData(String(l.data));
        if (d === null) throw new Error(`the Sent log in Sepolia transaction ${l.transactionHash} could not be decoded`);
        return d.dest === bridge.stateMachine ? [{ block: Number(BigInt(l.blockNumber)), tx: String(l.transactionHash), commitment: d.commitment }] : [];
      });
    },
    delivered: (commitment) => evm.delivered(commitment),
    async handled(commitment, from, to) {
      /** @type {any[]} */
      const logs = await evm.rpc('eth_getLogs', [{ address: bridge.host, topics: [null, commitment.toLowerCase()], fromBlock: tag(from), toBlock: tag(to) }]);
      return logs.map((l) => ({ block: Number(BigInt(l.blockNumber)), tx: String(l.transactionHash) }));
    },
    async sender(tx) { const t = await evm.rpc('eth_getTransactionByHash', [tx]); return t && typeof t.from === 'string' ? t.from.toLowerCase() : null; },
  };
}

/**
 * The relayer check (#168), both directions whatever --direction says; only
 * the directions being run can refuse a live run.
 * @param {import('./lib/relayer.ts').PolkadexHistory} px @param {import('./lib/relayer.ts').SepoliaHistory} sep
 * @param {{ directions: readonly ('out' | 'in')[], hours: number, maxAgeHours: number, polkadexBlockMs: number, chainId: number, now: () => number, sleep?: (ms: number) => Promise<void> }} o
 */
export async function relayerCheck(px, sep, o) {
  // One deadline for every read in both directions, inside the daily runner's 600 s kill (#335 review).
  const w = { hours: o.hours, chunk: relayer.RELAYER.widestChunk, polkadexBlockMs: o.polkadexBlockMs, chainId: o.chainId, sleep: o.sleep ?? sleep, now: o.now, deadline: o.now() + relayer.RELAYER.scanMs };
  // Both directions at once: the Sepolia transport still spaces every read, and the Polkadex searches run in its waits.
  // One after the other took 6 min 58 s over 336 h on 2026-12-23, close to the deadline (#157).
  const reports = await Promise.all([relayer.outboundReport(px, sep, w), relayer.inboundReport(px, sep, w)]);
  const now = o.now(), limits = { maxAgeHours: o.maxAgeHours };
  return {
    reports,
    lines: ['Relayer check (#168), read only, from final chain data:', ...reports.flatMap((r) => relayer.reportLines(r, now, limits))],
    refusals: relayer.relayerRefusals(reports, o.directions, now, limits),
  };
}

/**
 * After connecting: the chain is the configured testnet (L1). The app's own
 * genesis pin, chain id and contract pins stay the real guards; this makes
 * the script's refusal true instead of vacuous.
 * @param {{ genesisHash: { toHex(): string } }} api @param {Net} net
 */
export function assertTestnetChain(api, net) {
  if (!net.isTestnet) throw new Error('this script runs on the testnet only');
  const problem = core.genesisProblem(String(api.genesisHash.toHex()), net.genesisHash);
  if (problem) throw new Error(problem);
}

/** @typedef {NonNullable<Net['bridge']>} BridgeConfig */
/**
 * The keys of a run, behind one factory: hashing, the Polkadex keypair (and
 * its signer for the app's submit path) and the Sepolia account (and its
 * signature). A key never leaves the object `polkadex` or `sepolia` returns.
 * @typedef {{
 *   hash: (d: Uint8Array) => Uint8Array,
 *   keccak: (d: Uint8Array) => Uint8Array,
 *   polkadex: (secret: string, ss58: number) => { address: string, signer: (registry: any) => unknown },
 *   sepolia: (key: string) => { address: string, sign: (payload: Uint8Array) => { r: Uint8Array, s: Uint8Array, recovery: number } },
 * }} Keys
 */
/**
 * Everything main() reaches outside itself: realDeps() gives the real ones,
 * the tests hand in fakes, so each gate before a send is tested end to end.
 * @typedef {{
 *   env: Record<string, string | undefined>, cwd: string,
 *   print: (line: string) => void, printError: (line: string) => void,
 *   askHidden: (question: string) => Promise<string>, askLine: (question: string) => Promise<string>,
 *   now: () => number, sleep: (ms: number) => Promise<void>,
 *   liveCap: { perLeg: string | null },
 *   keys: () => Promise<Keys>,
 *   readiness: (endpoint: string, net: Net) => Promise<{ ok: boolean, lines: string[] }>,
 *   connect: (net: Net) => Promise<{ api: any, session: any }>,
 *   sepolia: (bridge: BridgeConfig, url: string, checksOnly?: boolean) => Promise<{ evm: any, rpc: Rpc }>,
 *   histories: (endpoint: string, api: any, evm: any, bridge: BridgeConfig) => Promise<{ polkadex: import('./lib/relayer.ts').PolkadexHistory, sepolia: import('./lib/relayer.ts').SepoliaHistory, close: () => void }>,
 *   fetchStatus: (url: string) => Promise<string>,
 *   statusVerifier: () => Promise<import('../../src/core/status/statusFile.ts').SigVerifier>,
 *   write: (file: string, text: string) => void,
 *   pollMs?: number, readMs?: number,
 * }} MainDeps
 */

/** The real keys: sr25519 for Polkadex, secp256k1 for Sepolia, from the pinned @polkadot packages. @returns {Promise<Keys>} */
export async function realKeys() {
  const [{ cryptoWaitReady, blake2AsU8a, keccakAsU8a, secp256k1Sign, secp256k1PairFromSeed, ethereumEncode }, { hexToU8a }, { Keyring }] = await Promise.all([
    import('@polkadot/util-crypto'), import('@polkadot/util'), import('@polkadot/keyring'),
  ]);
  await cryptoWaitReady();
  return {
    hash: (d) => blake2AsU8a(d, 512),
    keccak: (d) => keccakAsU8a(d, 256, true),
    polkadex(secret, ss58) {
      const pair = new Keyring({ type: 'sr25519', ss58Format: ss58 }).addFromUri(secret);
      return { address: pair.address, signer: (registry) => pairSigner(pair, registry) };
    },
    sepolia(key) {
      const secretKey = hexToU8a(key);
      return {
        address: ethereumEncode(secp256k1PairFromSeed(secretKey).publicKey).toLowerCase(),
        sign: (payload) => { const sg = secp256k1Sign(payload, { secretKey }, 'keccak', true); return { r: sg.slice(0, 32), s: sg.slice(32, 64), recovery: sg[64] ?? 0 }; },
      };
    },
  };
}

/** The real networks, terminal and clock. @returns {MainDeps} */
export function realDeps() {
  return {
    env: process.env, cwd: process.cwd(),
    print: (l) => console.log(l), printError: (l) => console.error(l),
    askHidden: (q) => readHidden(q), askLine: (q) => readLine(q),
    now: () => Date.now(), sleep,
    liveCap: core.LIVE_CAP, keys: realKeys,
    async readiness(endpoint, net) {
      const [{ rpcClient }, { run, verdict }] = await Promise.all([import('./rpc.mjs'), import('./bridge394.mjs')]);
      const rc = rpcClient(endpoint);
      try { const r = await run(rc.call, { endpoint, net }); return { ok: r.ok, lines: [...r.lines, verdict(r.ok)] }; } finally { rc.close(); }
    },
    async connect(net) {
      const [{ connectPolkadex, browserDeps }, { createChainSession }] = await Promise.all([import('../../src/chain/client.ts'), import('../../src/chain/swapSession.ts')]);
      const client = await connectPolkadex(net, browserDeps(() => {}));
      const session = createChainSession(client, {
        socket: (/** @type {string} */ u) => new WebSocket(u), setTimeout: (/** @type {() => void} */ f, /** @type {number} */ ms) => setTimeout(f, ms),
        clearTimeout: (/** @type {any} */ h) => clearTimeout(h), now: () => Date.now(),
      });
      return { api: client.api(), session };
    },
    async sepolia(bridge, url, checksOnly) {
      const { EvmBridge, publicRpc } = await import('../../src/bridge/evm.ts');
      if (checksOnly) {
        // A burst of historical reads can exhaust the public gateway's limit.
        // Space their starts and leave the single retry to the daily runner.
        const read = publicRpc(url);
        const methods = new Set(['eth_chainId', 'eth_getCode', 'eth_call', 'eth_getBlockByNumber', 'eth_getLogs', 'eth_getTransactionByHash']);
        let next = 0;
        /** @type {Rpc} */
        const rpc = async (method, params) => {
          if (!methods.has(method)) throw new Error('The daily Sepolia check is read-only');
          const now = Date.now(), start = Math.max(now, next);
          next = start + 2000;
          if (start > now) await sleep(start - now);
          return read(method, params);
        };
        return { evm: new EvmBridge(bridge, rpc), rpc };
      }
      // A public node's rate limit (HTTP 429) on a read is tried again 4 times, after its Retry-After or 1, 2, 4 and 8 s (issue #188).
      // A send is never tried again (review of #190). Each wait is one printed line, without the node's address.
      const rpc = publicRpc(url, {
        retries: 4,
        wait: (ms, method, tried) => {
          console.log(`The Sepolia node is rate limiting (HTTP 429): waiting ${ms / 1000} s before trying ${method} again (try ${tried + 1} of 5).`);
          return sleep(ms);
        },
      });
      return { evm: new EvmBridge(bridge, rpc), rpc };
    },
    async histories(endpoint, api, evm, bridge) {
      const { rpcClient } = await import('./rpc.mjs');
      const hist = rpcClient(endpoint, { timeoutMs: READ_MS });
      return {
        polkadex: boundedReader(polkadexHistory(hist.call, api), READ_MS, 'Polkadex history'),
        sepolia: boundedReader(sepoliaHistory(evm, bridge), READ_MS, `${bridge.chainName} history`),
        close: () => hist.close(),
      };
    },
    async fetchStatus(u) {
      const r = await fetch(u, { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
      if (!r.ok) throw new Error(`status ${r.status}`);
      return (await r.text()).slice(0, 65_536);
    },
    async statusVerifier() { return (await import('../../src/chain/statusVerify.ts')).statusVerifier(); },
    write: (file, text) => atomicWrite(file, text),
  };
}

/**
 * The whole run. Gates, in order: the live cap (before anything is read);
 * every check, the signed status file and the relayer (a live run is not
 * allowed unless all pass); the typed confirmation; then the status file
 * again just before each send (runLegs).
 * @param {readonly string[]} argv @param {MainDeps} [d]
 * @returns {Promise<number>} the exit code
 */
export async function main(argv, d = realDeps()) {
  const net0 = TESTNET;
  const defaults = { rpc: net0.rpc.endpoints[0] ?? '', sepoliaRpc: net0.bridge?.rpcUrl ?? '' };
  const opts = core.parseArgs(argv, defaults);
  if (opts.help) { d.print(core.USAGE); return 0; }
  if (opts.errors.length) { for (const e of opts.errors) d.printError(e); d.printError(core.USAGE); return 2; }
  if (!net0.bridge || !net0.assets.USDT) { d.printError('The testnet config has no bridge or no USDT asset.'); return 1; }
  const net = Object.freeze({ ...net0, rpc: { ...net0.rpc, endpoints: [opts.rpc], userSelectable: [opts.rpc] }, bridge: Object.freeze({ ...net0.bridge, rpcUrl: opts.sepoliaRpc }) });
  const bridge = net.bridge, usdt = { symbol: net0.assets.USDT.symbol, decimals: net0.assets.USDT.decimals };
  d.print(opts.send ? '--send given: after every check passes and you type the confirmation, each leg that passes its checks SENDS testnet funds.' : 'Dry run: nothing is signed or sent (add --send to send).');
  d.print(core.bannerLine(opts, bridge.chainName));
  const cap = core.capRefusals(opts, usdt, d.liveCap);
  if (cap.length) { for (const c of cap) d.printError(`refused: ${c}`); d.printError('Nothing was read, signed or sent.'); return 1; }
  d.print(d.liveCap.perLeg === null ? 'live cap: not set, so a live run is refused (DECISIONS 274)' : `live cap: ${d.liveCap.perLeg} ${usdt.symbol} per leg`);

  const keys = opts.checksOnly ? null : await d.keys();
  /** @type {string[]} */
  let secrets = [];
  /** @type {import('./lib/roundtrip.ts').Checks['keys']} */
  let keySource = 'none';
  /** @type {ReturnType<Keys['polkadex']> | null} */
  let polkadexKey = null;
  /** @type {ReturnType<Keys['sepolia']> | null} */
  let sepoliaKey = null;
  let polkadexAddress = opts.polkadexAddress ?? '', sepoliaAddress = opts.sepoliaAddress ?? '';
  if (keys && (opts.send || !opts.polkadexAddress || !opts.sepoliaAddress)) {
    const read = await readSecrets(d.env, d.askHidden);
    keySource = read.keys;
    const key = core.evmKeyProblem(read.sepolia);
    if ('problem' in key) { d.printError(key.problem); return 2; }
    if (!read.polkadex) { d.printError('the Polkadex secret is empty'); return 2; }
    secrets = [read.polkadex, key.key];
    try { polkadexKey = keys.polkadex(read.polkadex, net.ss58Prefix); } catch { d.printError('the Polkadex secret is not a mnemonic, seed or URI that can be read'); return 2; }
    sepoliaKey = keys.sepolia(key.key);
    if (opts.polkadexAddress && opts.polkadexAddress !== polkadexKey.address) { d.printError(`the Polkadex secret is for ${polkadexKey.address}, not --polkadex-address ${opts.polkadexAddress}`); return 2; }
    if (opts.sepoliaAddress && opts.sepoliaAddress !== sepoliaKey.address) { d.printError(`the Sepolia key is for ${sepoliaKey.address}, not --sepolia-address ${opts.sepoliaAddress}`); return 2; }
    polkadexAddress = polkadexKey.address; sepoliaAddress = sepoliaKey.address;
  }
  if (keys && !checkSs58(polkadexAddress, keys.hash, net.ss58Prefix).ok) { d.printError(`${polkadexAddress} is not a ${net.label} address (SS58 prefix ${net.ss58Prefix})`); return 2; }
  if (keys) d.print(`Polkadex account ${polkadexAddress}\n${bridge.chainName} account ${sepoliaAddress}\nsecrets: ${keySource === 'none' ? 'none read (dry run with addresses)' : `from ${keySource}`}`);

  /** @type {{ ok: boolean, lines: string[] }} */
  let ready;
  try { const r = await d.readiness(opts.rpc, net); ready = { ok: r.ok, lines: r.lines.map(core.redactUrls) }; }
  catch (e) { ready = { ok: false, lines: [`readiness check failed: ${core.redactUrls(message(e))}`] }; }
  for (const l of ready.lines) d.print(l);

  const { api, session } = await d.connect(net);
  /** @type {{ close: () => void } | null} */
  let hist = null;
  let code = 1;
  try {
    assertTestnetChain(api, net);
    const createdAt = d.now(), file = join(d.cwd, core.evidenceFileName(createdAt));
    /** @type {string[]} */
    const lines = [], problems = [], liveOnly = [];
    const chain = { name: String(await api.rpc.system.chain()), spec: Number(api.runtimeVersion.specVersion.toString()) };
    const chainProblems = core.chainProblems(chain);
    lines.push(`Polkadex chain "${chain.name}", runtime ${chain.spec}, genesis ${String(api.genesisHash.toHex())} (the configured testnet genesis)`);
    problems.push(...chainProblems);
    const self = await session.selfCheck();
    problems.push(...self.map((/** @type {string} */ p) => `self-check: ${p}`));
    if (!ready.ok) problems.push('the readiness check did not say READY');
    const { evm, rpc: evmRpc } = await d.sepolia(bridge, opts.sepoliaRpc, opts.checksOnly);
    try { await evm.identity(); lines.push(`${bridge.chainName} chain id ${BigInt(await evmRpc('eth_chainId', []))} (as configured)`); }
    catch (e) { problems.push(`${bridge.chainName} chain id: ${message(e)} (expected ${bridge.chainId})`); }
    const contracts = await contractCheck(evm, bridge).catch((e) => ({ lines: [], problems: [`contract check failed: ${message(e)}`] }));
    lines.push(...contracts.lines);
    problems.push(...contracts.problems);
    const verify = await d.statusVerifier();
    // One reader, so one floor, for every read of this run: this first one and the one before each signing call (DECISIONS 288).
    const statusFile = statusReader(net, { fetchText: d.fetchStatus, verify, now: d.now });
    const state = await statusFile.read();
    const status = statusView(state, opts.directions);
    lines.push(status.line);
    liveOnly.push(...status.refusals);
    if (opts.checksOnly) {
      if (state.kind !== 'verified') problems.push(status.line);
      try { await evm.checkRoute(await session.bridge.route('USDT')); }
      catch (e) { problems.push(`tUSDT route check failed: ${message(e)}`); }
    }
    const h = hist = await d.histories(opts.rpc, api, evm, bridge);
    const rel = await relayerCheck(h.polkadex, h.sepolia, {
      directions: opts.directions, hours: opts.relayerHours, maxAgeHours: opts.relayerMaxAgeHours, polkadexBlockMs: net.limits.blockTimeMs, chainId: bridge.chainId, now: d.now,
    });
    lines.push(...rel.lines);
    problems.push(...rel.refusals);
    liveOnly.push(...cap);
    for (const l of lines) d.print(core.redactUrls(l));
    for (const p of problems) d.print(`problem: ${core.redactUrls(p)}`);
    // Daily monitoring ends before constructing a wallet, prompting or preparing a transfer.
    if (!keys) return problems.length ? 1 : 0;
    const confirmation = core.confirmPhrase(opts, usdt);
    const checked = core.checks({ lines, problems, liveOnly, confirmation, relayer: rel.reports, keys: keySource });

    const sk = sepoliaKey;
    const ctx = /** @type {Ctx} */ ({
      net, session, evm,
      wallet: sk === null ? { request: async () => { throw new Error('no Sepolia key was read (dry run with addresses)'); } }
        : localEvmWallet({ address: sepoliaAddress, rpc: evmRpc, chainId: bridge.chainId, keccak: keys.keccak, sign: sk.sign }),
      polkadex: { address: polkadexAddress, signer: polkadexKey ? polkadexKey.signer(api.registry) : null }, sepolia: { address: sepoliaAddress },
      ready: ready.ok && chainProblems.length === 0 && self.length === 0, hash: keys.hash, now: d.now, sleep: d.sleep, log: d.print,
    });
    /** @type {import('./lib/roundtrip.ts').EvidenceMeta} */
    const meta = {
      createdAt, mode: opts.send ? 'send' : 'dryRun', script: 'scripts/spikes/bridge-live-roundtrip.mjs',
      network: { label: net.label, genesis: String(api.genesisHash.toHex()), spec: chain.spec, polkadexRpc: core.originOf(opts.rpc), sepoliaRpc: core.originOf(opts.sepoliaRpc), sepoliaChainId: bridge.chainId },
      accounts: { polkadex: polkadexAddress, sepolia: sepoliaAddress }, readiness: ready,
      options: { directions: opts.directions, runs: opts.runs, amount: opts.amount, watchMinutes: opts.watchMinutes }, checks: checked,
    };
    const save = (/** @type {LegRecord[]} */ l) => writeEvidence(file, core.evidence(meta, l), secrets, d.write);
    if (opts.send) {
      if (!checked.live.allowed) {
        save([]);
        d.print(`\nNOT SENT: ${checked.live.refusals.map(core.redactUrls).join('; ')}\nevidence in ${file}`);
        return 1;
      }
      for (const dir of opts.directions) d.print(`will send ${opts.amount[dir]} ${usdt.symbol} ${dir === 'out' ? `from Polkadex ${polkadexAddress} to ${bridge.chainName} ${sepoliaAddress}` : `from ${bridge.chainName} ${sepoliaAddress} to Polkadex ${polkadexAddress}`}, ${opts.runs} time(s)`);
      const typed = await d.askLine(`Type ${confirmation} to send, anything else to stop: `);
      if (typed !== confirmation) { save([]); d.print('Not confirmed; nothing was sent.'); return 1; }
    }
    // The app keeps the highest signed sequence and body it has seen: a file read again may not go below it or differ at it.
    const legs = await runLegs(ctx, opts, {
      save, status: async (dir) => statusView(await statusFile.read(), [dir]).refusals,
      ...(d.pollMs === undefined ? {} : { pollMs: d.pollMs }), ...(d.readMs === undefined ? {} : { readMs: d.readMs }),
    });
    const ev = core.evidence(meta, legs);
    writeEvidence(file, ev, secrets, d.write);
    d.print('');
    for (const l of core.summaryLines(ev, file)) d.print(l);
    code = ev.ok ? 0 : 1;
  } finally {
    if (hist) hist.close();
    await session.close().catch(() => {});
  }
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(`FAILED: ${core.redactUrls(message(e))}`); process.exit(1); });
}
