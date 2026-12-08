#!/usr/bin/env node
// Sprint 7 live evidence without the UI (docs/ROADMAP.md S7-2, S7-3, S7-4,
// S7-9): moves tUSDT Polkadex testnet to Sepolia and back through the app's
// own code (src/bridge, src/core/bridge, src/config), so a delivered move
// proves the app's encoding of HyperFungibleToken.send on Polkadex and of the
// approve and send on the Sepolia token gateway contract.
//
//   node --experimental-strip-types scripts/spikes/bridge-live-roundtrip.mjs [--direction out|in|both]
//     [--amount 2 | --amount-out 2 --amount-in 1] [--runs 1] [--watch-minutes 90]
//     [--rpc <wss url>] [--sepolia-rpc <https url>] [--send]
//
// Without --send it is a dry run: readiness (as bridge-394-check.mjs),
// balances on both sides, the BridgeFees value, the minimums and every
// refusal rule; nothing is signed or sent. With --send each leg that passes
// every check is sent and watched until delivery (receiving balance and
// destination receipt) or until --watch-minutes, which bounds only the
// watching: the transfer itself has timeout 0 and never expires.
//
// Two secrets, a Polkadex throwaway account secret and a Sepolia throwaway
// private key, are read from a hidden prompt only: never from arguments, the
// environment or a file, never printed and never written. The evidence file
// (bridge-roundtrip-<time>.json, in the current directory) holds addresses,
// references, balances, fees and times, and is checked for both secrets
// before it is written. The pure parts are scripts/spikes/lib/roundtrip.ts.
// Exit 0 = dry run with nothing refused, or every leg delivered; 1 otherwise; 2 = bad arguments.

import { renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { TESTNET } from '../../src/config/networks.ts';
import { parseAmount } from '../../src/core/amounts/parse.ts';
import { spendableAsset, spendableNative } from '../../src/core/amounts/balances.ts';
import { bridgeBudget, convertAmount, roundDownForDestination } from '../../src/core/bridge/amount.ts';
import { capVerdict } from '../../src/core/bridge/caps.ts';
import { checkSs58 } from '../../src/core/encoding/ss58.ts';
import { addressWord, call, uint } from '../../src/bridge/abi.ts';
import * as core from './lib/roundtrip.ts';

/** @typedef {import('./lib/roundtrip.ts').LegInput} LegInput */
/** @typedef {import('./lib/roundtrip.ts').LegRecord} LegRecord */
/** @typedef {import('./lib/roundtrip.ts').Balances} Balances */
/** @typedef {import('./lib/roundtrip.ts').Unit} Unit */
/** @typedef {import('../../src/bridge/polkadex.ts').Route} Route */
/** @typedef {import('../../src/bridge/evm.ts').Eip1193} Eip1193 */
/** @typedef {import('../../src/bridge/evm.ts').Rpc} Rpc */
/** @typedef {Readonly<import('../../src/config/networks.ts').PolkadexNetworkConfig>} Net */
/**
 * Everything a leg uses. session and evm are the app's ChainSession and
 * EvmBridge (fakes in the tests); they stay loosely typed here, as the
 * polkadot.js objects do in src/chain.
 * @typedef {{ net: Net, session: any, evm: any, wallet: Eip1193, polkadex: { address: string, signer: unknown },
 *   sepolia: { address: string }, ready: boolean, hash: (d: Uint8Array) => Uint8Array,
 *   now: () => number, sleep: (ms: number) => Promise<void>, log: (line: string) => void }} Ctx
 */
/** @typedef {{ text: string, send: boolean, run: number, watchMs: number, pollMs: number, readMs?: number, checkpoint?: (partial: LegRecord) => void }} LegOptions */

/** @param {unknown} e */
export const message = (e) => (e instanceof Error ? e.message : String(e));
/** The longest one network read may take before it counts as not answered (L5). */
const READ_MS = 60_000;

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
    return Promise.reject(new Error('run this in a terminal: the secrets are read from a hidden prompt only'));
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
      leg.before = await read();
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
 * more is sent while a move is unsettled.
 * @param {Ctx} ctx
 * @param {{ directions: ('out' | 'in')[], runs: number, send: boolean, amount: Record<'out' | 'in', string>, watchMinutes: number }} opts
 * @param {{ save: (legs: LegRecord[]) => void, legs?: { out: typeof outboundLeg, in: typeof inboundLeg }, pollMs?: number, readMs?: number }} deps
 * @returns {Promise<LegRecord[]>}
 */
export async function runLegs(ctx, opts, { save, legs: fns = { out: outboundLeg, in: inboundLeg }, pollMs = core.LIMITS.pollSeconds * 1000, readMs = READ_MS }) {
  /** @type {LegRecord[]} */
  const legs = [];
  for (let run = 1; run <= opts.runs; run++) {
    for (const d of opts.directions) {
      const checkpoint = (/** @type {LegRecord} */ partial) => save([...legs, partial]);
      const rec = await fns[d](ctx, { text: opts.amount[d], send: opts.send, run, watchMs: opts.watchMinutes * 60_000, pollMs, readMs, checkpoint });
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

async function main() {
  const net0 = TESTNET;
  const defaults = { rpc: net0.rpc.endpoints[0] ?? '', sepoliaRpc: net0.bridge?.rpcUrl ?? '' };
  const opts = core.parseArgs(process.argv.slice(2), defaults);
  if (opts.help) { console.log(core.USAGE); return 0; }
  if (opts.errors.length) { for (const e of opts.errors) console.error(e); console.error(core.USAGE); return 2; }
  if (!net0.bridge || !net0.assets.USDT) { console.error('The testnet config has no bridge or no USDT asset.'); return 1; }
  const net = Object.freeze({ ...net0, rpc: { ...net0.rpc, endpoints: [opts.rpc], userSelectable: [opts.rpc] }, bridge: Object.freeze({ ...net0.bridge, rpcUrl: opts.sepoliaRpc }) });
  const bridge = net.bridge;
  console.log(opts.send ? '--send given: every leg that passes its checks SENDS testnet funds.' : 'Dry run: nothing is signed or sent (add --send to send).');
  console.log(core.bannerLine(opts, bridge.chainName));
  const suri = (await readHidden('Polkadex throwaway account secret (mnemonic or URI, hidden): ')).trim();
  const keyText = await readHidden(`${bridge.chainName} throwaway private key (hidden): `);
  const key = core.evmKeyProblem(keyText);
  if ('problem' in key) { console.error(key.problem); return 2; }
  if (!suri) { console.error('the Polkadex secret is empty'); return 2; }
  const secrets = [suri, key.key];
  const [{ cryptoWaitReady, blake2AsU8a, keccakAsU8a, secp256k1Sign, secp256k1PairFromSeed, ethereumEncode }, { hexToU8a }, { Keyring }] = await Promise.all([
    import('@polkadot/util-crypto'), import('@polkadot/util'), import('@polkadot/keyring'),
  ]);
  await cryptoWaitReady();
  /** @type {any} */
  let pair;
  try { pair = new Keyring({ type: 'sr25519', ss58Format: net.ss58Prefix }).addFromUri(suri); } catch { console.error('the Polkadex secret is not a mnemonic, seed or URI that can be read'); return 2; }
  const secretKey = hexToU8a(key.key);
  const sepoliaAddress = ethereumEncode(secp256k1PairFromSeed(secretKey).publicKey).toLowerCase();
  console.log(`Polkadex account ${pair.address}\n${bridge.chainName} account ${sepoliaAddress}`);

  const [{ rpcClient }, { run: readiness, verdict }, { connectPolkadex, browserDeps }, { createChainSession }, { EvmBridge, publicRpc }] = await Promise.all([
    import('./rpc.mjs'), import('./bridge394.mjs'), import('../../src/chain/client.ts'), import('../../src/chain/swapSession.ts'), import('../../src/bridge/evm.ts'),
  ]);
  /** @type {{ ok: boolean, lines: string[] }} */
  let ready = { ok: false, lines: [] };
  const rc = rpcClient(opts.rpc);
  try { const r = await readiness(rc.call, { endpoint: opts.rpc, net }); ready = { ok: r.ok, lines: [...r.lines, verdict(r.ok)].map(core.redactUrls) }; }
  catch (e) { ready = { ok: false, lines: [`readiness check failed: ${core.redactUrls(message(e))}`] }; }
  finally { rc.close(); }
  for (const l of ready.lines) console.log(l);

  const client = await connectPolkadex(net, browserDeps(() => {}));
  assertTestnetChain(/** @type {any} */ (client.api()), net);
  const session = createChainSession(client, {
    socket: (/** @type {string} */ u) => new WebSocket(u), setTimeout: (/** @type {() => void} */ f, /** @type {number} */ ms) => setTimeout(f, ms),
    clearTimeout: (/** @type {any} */ h) => clearTimeout(h), now: () => Date.now(),
  });
  const createdAt = Date.now(), file = join(process.cwd(), core.evidenceFileName(createdAt));
  let code = 1;
  try {
    const problems = await session.selfCheck();
    if (problems.length) ready = { ok: false, lines: [...ready.lines, ...problems.map((/** @type {string} */ p) => `self-check: ${p}`)] };
    for (const p of problems) console.log(`self-check: ${p}`);
    const evmRpc = publicRpc(opts.sepoliaRpc), evm = new EvmBridge(bridge, evmRpc);
    await evm.identity();
    const api = /** @type {any} */ (client.api());
    const wallet = localEvmWallet({
      address: sepoliaAddress, rpc: evmRpc, chainId: bridge.chainId, keccak: (d) => keccakAsU8a(d, 256, true),
      sign: (payload) => { const s = secp256k1Sign(payload, { secretKey }, 'keccak', true); return { r: s.slice(0, 32), s: s.slice(32, 64), recovery: s[64] ?? 0 }; },
    });
    /** @type {Ctx} */
    const ctx = {
      net, session, evm, wallet, polkadex: { address: pair.address, signer: pairSigner(pair, api.registry) }, sepolia: { address: sepoliaAddress },
      ready: ready.ok, hash: (d) => blake2AsU8a(d, 512), now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      log: (l) => console.log(l),
    };
    /** @type {import('./lib/roundtrip.ts').EvidenceMeta} */
    const meta = {
      createdAt, mode: opts.send ? 'send' : 'dryRun', script: 'scripts/spikes/bridge-live-roundtrip.mjs',
      network: { label: net.label, genesis: String(api.genesisHash.toHex()), spec: Number(api.runtimeVersion.specVersion.toString()), polkadexRpc: core.originOf(opts.rpc), sepoliaRpc: core.originOf(opts.sepoliaRpc), sepoliaChainId: bridge.chainId },
      accounts: { polkadex: pair.address, sepolia: sepoliaAddress }, readiness: ready,
      options: { directions: opts.directions, runs: opts.runs, amount: opts.amount, watchMinutes: opts.watchMinutes },
    };
    const legs = await runLegs(ctx, opts, { save: (l) => writeEvidence(file, core.evidence(meta, l), secrets) });
    const ev = core.evidence(meta, legs);
    writeEvidence(file, ev, secrets);
    console.log('');
    for (const l of core.summaryLines(ev, file)) console.log(l);
    code = ev.ok ? 0 : 1;
  } finally {
    await session.close().catch(() => {});
  }
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((c) => process.exit(c), (e) => { console.error(`FAILED: ${core.redactUrls(message(e))}`); process.exit(1); });
}
