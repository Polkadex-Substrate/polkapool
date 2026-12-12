// The stateful fake chain the e2e flows run on (e2e/support/fakeNode.ts),
// proved without a browser: the REAL @polkadot/api and the app's own chain
// session connect to it, read the seeded pool and balances, quote, and send
// transactions signed by the e2e wallet through the injected-extension path
// the browser uses. Each test checks what the chain did (its ledger and
// events) against an independent expectation, not against the fake's output.
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TESTNET } from '../../src/config/networks.ts';
import { getAmountIn, getAmountOut } from '../../src/core/amm/formula.ts';
import { addLiquidityAmounts, removeLiquidityAmounts } from '../../src/core/amm/liquidity.ts';
import { maxSold, minReceived } from '../../src/core/amm/protection.ts';
import { planAdd, planRemove } from '../../src/core/pool/plan.ts';
import { replay, type TxEvent } from '../../src/core/lifecycle/txMachine.ts';
import type { IncludedInfo } from '../../src/chain/submit.ts';
import { readFeePaid, readLiquidity, readSwapExecuted } from '../../src/chain/events.ts';
import { enableExtension, type PolkadexAccount } from '../../src/wallets/injected.ts';
import { blake2AsHex, blake2AsU8a, decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import { Keyring } from '@polkadot/keyring';
import { parseActivity, exportActivity } from '../../src/core/activity/activity.ts';
import { hexToU8a, u8aToHex } from '@polkadot/util';
import { expandMetadata, Metadata, TypeRegistry } from '@polkadot/types';
import type { SignerPayloadJSON } from '@polkadot/types/types';
import { loadFixture } from '../../e2e/support/fakeChain.ts';
import * as ref from '../../e2e/support/amm.ts';
import { defaultSeed, ED, FEE, FakeNode, LP_ID, MOVER, PDEX_UNIT, USDT_UNIT, type Seed } from '../../e2e/support/fakeNode.ts';
import { e2eWallet, E2E_WALLET_URI, EXTENSION_KEY, injectWallet, SIGN_BRIDGE, type E2eWallet } from '../../e2e/support/wallet.ts';
import { mulberry32 as prng } from '../helpers/prng.ts';
import type { ChainSession, Head } from '../../src/chain/swapSession.ts';
import type { SwapPlan } from '../../src/chain/swapTx.ts';
import type { AnyPlan } from '../../src/chain/liquidityTx.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// Only the dedicated matrix command sets these in its Vitest child process.
const matrixSpec = process.env.POLKAPOOL_MATRIX_SPEC;
const FIX = loadFixture(REPO, matrixSpec === '393' ? 393 : 394, process.env.POLKAPOOL_MATRIX_CAPTURE);
const PAIR: [typeof TESTNET.assets.PDEX.kind, { WithId: string }] = ['Native', { WithId: '777001' }];
const hash512 = (d: Uint8Array) => blake2AsU8a(d, 512);

let node: FakeNode;
const sockets: NodeSocket[] = [];

/** WebSocket for @polkadot/api's WsProvider, wired to the current fake node in memory. */
class NodeSocket {
  onopen: (() => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  readyState = 0;
  private served = node.connect((m) => queueMicrotask(() => { if (this.readyState === 1) this.onmessage?.({ data: m }); }));
  constructor() { sockets.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.(); }); }
  close() { this.readyState = 3; this.served.close(); queueMicrotask(() => this.onclose?.({ code: 1000, reason: '' })); }
  send(body: string) { this.served.message(body); }
}

describe('the reference maths (e2e/support/amm.ts) agrees with the app maths it was written apart from', () => {
  const rnd = prng(20261103);
  const big = (digits: number): bigint => BigInt(Math.floor(rnd() * 10 ** Math.min(digits, 15))) * 10n ** BigInt(Math.max(0, digits - 15)) + 1n;
  test('swap in and out, on 2000 random pools and amounts, to the base unit, errors included', () => {
    for (let i = 0; i < 2000; i++) {
      const rIn = big(6 + Math.floor(rnd() * 20)); const rOut = big(6 + Math.floor(rnd() * 20)); const x = big(1 + Math.floor(rnd() * 24));
      const a = getAmountOut(x, rIn, rOut); const b = ref.amountOut(x, rIn, rOut);
      expect(b.ok ? { ok: true, value: b.v } : { ok: false, error: b.e }).toEqual(a);
      const c = getAmountIn(x, rIn, rOut); const d = ref.amountIn(x, rIn, rOut);
      expect(d.ok ? { ok: true, value: d.v } : { ok: false, error: d.e }).toEqual(c);
    }
  });
  test('deposits and withdrawals on 1000 random pools', () => {
    for (let i = 0; i < 1000; i++) {
      const r1 = big(12 + Math.floor(rnd() * 10)); const r2 = big(6 + Math.floor(rnd() * 10)); const s = big(10 + Math.floor(rnd() * 8));
      const d1 = big(6 + Math.floor(rnd() * 14)); const d2 = big(3 + Math.floor(rnd() * 12));
      const app = addLiquidityAmounts(d1, d2, r1, r2, s);
      const mine = ref.addLiquidity({ desired1: d1, desired2: d2, min1: 0n, min2: 0n, reserve1: r1, reserve2: r2, supply: s, minBalance1: 0n, minBalance2: 0n });
      if (app.ok) expect(mine).toEqual({ ok: true, v: { amount1: app.amount1, amount2: app.amount2, minted: app.lpMinted } });
      else expect(mine).toEqual({ ok: false, e: app.error });
      const burn = s / BigInt(2 + Math.floor(rnd() * 50));
      const out = removeLiquidityAmounts(burn, r1, r2, s);
      const rm = ref.removeLiquidity({ burn, min1: 0n, min2: 0n, reserve1: r1, reserve2: r2, supply: s, minBalance1: 0n, minBalance2: 0n });
      if (out.amount1 > 0n && out.amount2 > 0n && burn > 0n) expect(rm).toEqual({ ok: true, v: out });
    }
  });
  test('the pallet checks the app does not model: minimums, zero amounts, the first deposit', () => {
    const base = { desired1: 10n, desired2: 10n, min1: 0n, min2: 0n, reserve1: 1000n, reserve2: 1000n, supply: 1000n, minBalance1: 0n, minBalance2: 0n };
    expect(ref.addLiquidity({ ...base, desired1: 0n })).toEqual({ ok: false, e: 'WrongDesiredAmount' });
    expect(ref.addLiquidity({ ...base, desired1: 200n, desired2: 300n, min2: 201n })).toEqual({ ok: false, e: 'AssetTwoDepositDidNotMeetMinimum' });
    expect(ref.addLiquidity({ ...base, desired1: 300n, desired2: 200n, min1: 201n })).toEqual({ ok: false, e: 'AssetOneDepositDidNotMeetMinimum' });
    expect(ref.addLiquidity({ ...base, desired1: 300n, desired2: 200n })).toEqual({ ok: true, v: { amount1: 200n, amount2: 200n, minted: 200n } });
    expect(ref.addLiquidity({ ...base, desired1: 101n, desired2: 101n, minBalance1: 2000n })).toEqual({ ok: false, e: 'AmountOneLessThanMinimal' });
    expect(ref.addLiquidity({ ...base, desired1: 101n, desired2: 101n, minBalance2: 2000n })).toEqual({ ok: false, e: 'AmountTwoLessThanMinimal' });
    expect(ref.addLiquidity({ ...base, reserve1: 0n, reserve2: 0n, supply: 0n, desired1: 99n, desired2: 99n })).toEqual({ ok: false, e: 'Overflow' });
    expect(ref.addLiquidity({ ...base, reserve1: 0n, reserve2: 0n, supply: 0n, desired1: 150n, desired2: 150n })).toEqual({ ok: false, e: 'InsufficientLiquidityMinted' });
    expect(ref.addLiquidity({ ...base, reserve1: 0n, reserve2: 0n, supply: 0n, desired1: 400n, desired2: 400n })).toEqual({ ok: true, v: { amount1: 400n, amount2: 400n, minted: 300n } });
    expect(ref.addLiquidity({ ...base, desired1: 2n ** 127n, desired2: 2n ** 127n })).toEqual({ ok: false, e: 'Overflow' });
    const rm = { burn: 100n, min1: 0n, min2: 0n, reserve1: 1000n, reserve2: 1000n, supply: 1000n, minBalance1: 0n, minBalance2: 0n };
    expect(ref.removeLiquidity({ ...rm, burn: 0n })).toEqual({ ok: false, e: 'ZeroLiquidity' });
    expect(ref.removeLiquidity({ ...rm, min1: 101n })).toEqual({ ok: false, e: 'AssetOneWithdrawalDidNotMeetMinimum' });
    expect(ref.removeLiquidity({ ...rm, min2: 101n })).toEqual({ ok: false, e: 'AssetTwoWithdrawalDidNotMeetMinimum' });
    expect(ref.removeLiquidity({ ...rm, minBalance1: 901n })).toEqual({ ok: false, e: 'ReserveLeftLessThanMinimal' });
    expect(ref.removeLiquidity({ ...rm, minBalance2: 901n })).toEqual({ ok: false, e: 'ReserveLeftLessThanMinimal' });
    expect(ref.quote(5n, 0n, 1n)).toEqual({ ok: false, e: 'ZeroLiquidity' });
    expect(ref.quote(2n ** 127n, 1n, 4n)).toEqual({ ok: false, e: 'Overflow' });
  });
});

// One chain for the whole scenario: each step starts from the ledger, nonce and pool the step
// before it left (the seeded balances first, the replayed nonce after a send). The order is part
// of the test, so it is kept under vitest --sequence.shuffle.
describe('the app, the real api and the injected e2e wallet against the fake node', { shuffle: false }, () => {
  let wallet: E2eWallet;
  let session: ChainSession;
  let account: PolkadexAccount;
  let seed: Seed;
  let closeClient: () => Promise<void>;
  let clientRef: { api(): unknown } | null = null;

  beforeAll(async () => {
    vi.stubGlobal('WebSocket', NodeSocket);
    wallet = await e2eWallet(FIX);
    seed = defaultSeed(wallet.publicKey);
    node = new FakeNode(FIX, { seed, blockTimeMs: 0, inclusionDelayMs: 5, finalityDelayMs: 5 });
    // The page side, as the browser runs it: the init script on a window, the bridge to the test process.
    const win: Record<string, unknown> = { [SIGN_BRIDGE]: async (p: never) => wallet.signPayload(p) };
    vi.stubGlobal('window', win);
    injectWallet({ address: wallet.address, name: 'E2E', bridge: SIGN_BRIDGE, key: EXTENSION_KEY });
    const enabled = await enableExtension(win as never, EXTENSION_KEY, { hash: hash512, genesisHash: TESTNET.genesisHash });
    account = enabled.accounts[0]!;
    const { connectPolkadex, browserDeps } = await import('../../src/chain/client.ts');
    const { createChainSession } = await import('../../src/chain/swapSession.ts');
    const client = await connectPolkadex(TESTNET, browserDeps());
    closeClient = () => client.close();
    clientRef = client;
    session = createChainSession(client, { socket: () => { throw new Error('no cross-check endpoints on testnet'); }, setTimeout, clearTimeout, now: () => Date.now() });
  }, 60_000);
  afterAll(async () => { await closeClient?.(); node?.stop(); vi.unstubAllGlobals(); });

  const head = (): Head => ({ number: node.best().number, hash: node.best().hash });

  /** Sends a plan the way the Swap and Pool screens do and waits for the final state. */
  async function send(plan: AnyPlan, from: PolkadexAccount = account): Promise<{ events: TxEvent[]; included: IncludedInfo[]; txHash: string; sentBlock: number }> {
    const events: TxEvent[] = []; const included: IncludedInfo[] = []; let txHash = ''; let sentBlock = -1;
    const done = new Promise<void>((resolve) => {
      session.send(plan, session.describe(plan).callHex, from, {
        emit: (e) => { events.push(e); if (e.type === 'finalized' || (e.type === 'inBlock' && e.outcome.ok === false) || e.type === 'thrown') resolve(); },
        onIncluded: (i) => included.push(i), onTxHash: (h) => { txHash = h; }, onSentBlock: (n) => { sentBlock = n; },
      });
    });
    await done;
    return { events, included, txHash, sentBlock };
  }

  const swapPlan = (p: Partial<SwapPlan> & Pick<SwapPlan, 'kind'>): SwapPlan => ({
    path: ['Native', { WithId: '777001' }], amountIn: 0n, amountOutMin: 0n, amountOut: 0n, amountInMax: 0n, sendTo: account.address, keepAlive: true, ...p,
  });

  test('the account comes through the injected extension as a Polkadex address with the e2e signer', () => {
    expect(account).toMatchObject({ address: wallet.address, source: EXTENSION_KEY, name: 'E2E' });
    expect(wallet.address.startsWith('e')).toBe(true);
  });

  test('the start-up self-check finds the chain it was written for (decimals, minimums, pool token, constants)', async () => {
    expect(await session.selfCheck()).toEqual([]);
  });

  test('seeded balances, pool and position read through the app', async () => {
    expect(await session.balances(account.address)).toEqual({
      native: { free: 1000n * PDEX_UNIT, reserved: 0n, frozen: 0n, consumers: 1 }, usdt: { balance: 500n * USDT_UNIT, status: 'Liquid' },
    });
    expect(await session.poolState(head(), account.address)).toEqual({ reserves: seed.reserves, lpSupply: seed.lpSupply, held: seed.lpSupply / 100n });
  });

  test('quotes come from the runtime API at the block asked and match the app recompute', async () => {
    const [rP, rU] = seed.reserves!;
    const qIn = await session.quote({ kind: 'exactIn', from: 'Native', to: { WithId: '777001' }, amount: 10n * PDEX_UNIT }, head());
    expect(qIn).toMatchObject({ amountOut: (getAmountOut(10n * PDEX_UNIT, rP, rU) as { value: bigint }).value, consistency: 'match', reserveIn: rP, reserveOut: rU });
    const qOut = await session.quote({ kind: 'exactOut', from: { WithId: '777001' }, to: 'Native', amount: 3n * PDEX_UNIT }, head());
    expect(qOut).toMatchObject({ amountIn: (getAmountIn(3n * PDEX_UNIT, rU, rP) as { value: bigint }).value, consistency: 'match', reserveIn: rU, reserveOut: rP });
    expect(await session.estimateFee(swapPlan({ kind: 'exactIn', amountIn: PDEX_UNIT, amountOutMin: 1n, amountOut: 1n }), account.address)).toBe(FEE);
  });

  test('swap exact in: signed by the e2e wallet, ready, in a block with SwapExecuted, finalized; the ledger moves by the pallet maths', async () => {
    const before = node.account(wallet.publicKey); const [rP, rU] = node.reserves()!;
    const amountIn = 10n * PDEX_UNIT;
    const out = ref.amountOut(amountIn, rP, rU) as { v: bigint };
    const r = await send(swapPlan({ kind: 'exactIn', amountIn, amountOut: out.v, amountOutMin: minReceived(out.v, 50) }));
    expect(r.events.map((e) => (e.type === 'pool' ? `pool:${e.status}` : e.type))).toEqual(['openWallet', 'pool:Ready', 'inBlock', 'finalized']);
    expect(r.events[2]).toMatchObject({ type: 'inBlock', outcome: { ok: true } });
    expect(readSwapExecuted(r.included[0]!.events)).toEqual({ amountIn, amountOut: out.v, pathFirst: 'Native', pathLast: { WithId: '777001' } });
    // S8-2: the decoded AccountId32 of `who` and `send_to` match the signer's key; another key matches nothing.
    const path = ['Native', { WithId: '777001' }] as const;
    expect(readSwapExecuted(r.included[0]!.events, { kind: 'exactIn', amount: amountIn, account: decodeAddress(wallet.address), path })).toEqual({ amountIn, amountOut: out.v, pathFirst: 'Native', pathLast: { WithId: '777001' } });
    expect(readSwapExecuted(r.included[0]!.events, { kind: 'exactIn', amount: amountIn, account: new Uint8Array(32).fill(1), path })).toBeNull();
    expect(readFeePaid(r.included[0]!.events)).toEqual({ fee: FEE, inAsset: false });
    const after = node.account(wallet.publicKey);
    expect(after.free).toBe(before.free - amountIn - FEE);
    expect(after.usdt).toBe(before.usdt + out.v);
    expect(after.nonce).toBe(before.nonce + 1);
    expect(node.reserves()).toEqual([rP + amountIn, rU - out.v]);
    expect(await session.balances(account.address)).toMatchObject({ native: { free: after.free }, usdt: { balance: after.usdt } });
    expect(node.included.at(-1)).toMatchObject({ call: 'assetConversion.swapExactTokensForTokens', ok: true, index: 1, args: { amountIn, amountOutMin: minReceived(out.v, 50), keepAlive: true, path: ['PDEX', 'USDT'] } });
    expect(wallet.signed.at(-1)!.address).toBe(wallet.address);
    const v = await session.verify(r.txHash, r.sentBlock);
    expect(v).toMatchObject({ found: true, finalized: true, outcome: { ok: true }, swap: { amountIn, amountOut: out.v }, feePaid: FEE });
  });

  test('swap exact out (tUSDT to PDEX): pays what the pallet asks, at most the maximum', async () => {
    const before = node.account(wallet.publicKey); const [rP, rU] = node.reserves()!;
    const amountOut = 4n * PDEX_UNIT;
    const inNeeded = (ref.amountIn(amountOut, rU, rP) as { v: bigint }).v;
    const r = await send(swapPlan({ kind: 'exactOut', path: [{ WithId: '777001' }, 'Native'], amountOut, amountIn: inNeeded, amountInMax: maxSold(inNeeded, 50) }));
    expect(r.events.at(-1)).toMatchObject({ type: 'finalized', outcome: { ok: true } });
    expect(readSwapExecuted(r.included[0]!.events)).toMatchObject({ amountIn: inNeeded, amountOut });
    const after = node.account(wallet.publicKey);
    expect(after.usdt).toBe(before.usdt - inNeeded);
    expect(after.free).toBe(before.free + amountOut - FEE);
  });

  test('price protection: a price move between quote and inclusion fails the swap with the pallet error and spends only the fee', async () => {
    const before = node.account(wallet.publicKey); const [rP, rU] = node.reserves()!;
    const amountIn = 10n * PDEX_UNIT;
    const out = (ref.amountOut(amountIn, rP, rU) as { v: bigint }).v;
    node.armFrontRun('PDEX', 50_000n * PDEX_UNIT);
    const r = await send(swapPlan({ kind: 'exactIn', amountIn, amountOut: out, amountOutMin: minReceived(out, 50) }));
    expect(r.events.at(-1)).toMatchObject({ type: 'inBlock', outcome: { ok: false, failure: { code: 'assetConversion.ProvidedMinimumNotSufficientForSwap' } } });
    expect(readSwapExecuted(r.included[0]!.events)).toBeNull(); // the mover's SwapExecuted is in the block, not in ours
    expect(readFeePaid(r.included[0]!.events)).toEqual({ fee: FEE, inAsset: false });
    const after = node.account(wallet.publicKey);
    expect(after).toEqual({ ...before, free: before.free - FEE, nonce: before.nonce + 1 });
    const blockRecords = node.included.filter((x) => x.block === node.included.at(-1)!.block);
    expect(blockRecords.map((x) => [x.who, x.ok, x.index])).toEqual([[MOVER, true, 1], [wallet.publicKey, false, 2]]);
  });

  test('exact out protection: the maximum is enforced the same way', async () => {
    const before = node.account(wallet.publicKey); const [rP, rU] = node.reserves()!;
    const amountOut = 2n * USDT_UNIT;
    const inNeeded = (ref.amountIn(amountOut, rP, rU) as { v: bigint }).v;
    node.armFrontRun('PDEX', 40_000n * PDEX_UNIT);
    const r = await send(swapPlan({ kind: 'exactOut', amountOut, amountIn: inNeeded, amountInMax: maxSold(inNeeded, 50) }));
    expect(r.events.at(-1)).toMatchObject({ type: 'inBlock', outcome: { ok: false, failure: { code: 'assetConversion.ProvidedMaximumNotSufficientForSwap' } } });
    expect(node.account(wallet.publicKey)).toEqual({ ...before, free: before.free - FEE, nonce: before.nonce + 1 });
  });

  test('the pool keeps the out token minimum: a swap that would take it below fails as NotExpendable, like the pallet (DECISIONS 256)', async () => {
    // pallet-asset-conversion 27.0.0: credit_swap pays the output with withdraw(pool, amount_out, keep_alive = true).
    const [rP, rU] = node.reserves()!;
    node.armFrontRun('USDT', rP - ED + 1n, 'exactOut'); // all the pool's PDEX but one base unit less than 1 PDEX
    const amountIn = PDEX_UNIT;
    const out = (ref.amountOut(amountIn, rP, rU) as { v: bigint }).v;
    const r = await send(swapPlan({ kind: 'exactIn', amountIn, amountOut: out, amountOutMin: 1n }));
    expect(r.events.at(-1)).toMatchObject({ type: 'finalized', outcome: { ok: true } });
    const block = node.included.filter((x) => x.block === node.included.at(-1)!.block);
    expect(block.map((x) => [x.who, x.call, x.ok, x.error])).toEqual([
      [MOVER, 'assetConversion.swapTokensForExactTokens', false, 'token.NotExpendable'],
      [wallet.publicKey, 'assetConversion.swapExactTokensForTokens', true, null],
    ]);
    expect(node.reserves()).toEqual([rP + amountIn, rU - out]); // the refused swap moved nothing
  });

  test('keep-alive: spending into the existential deposit fails as NotExpendable; everything else in the account stays', async () => {
    const before = node.account(wallet.publicKey);
    const amountIn = before.free - FEE - ED + 1n; // one base unit too many
    const r = await send(swapPlan({ kind: 'exactIn', amountIn, amountOut: 1n, amountOutMin: 1n }));
    expect(r.events.at(-1)).toMatchObject({ type: 'inBlock', outcome: { ok: false } });
    expect(node.included.at(-1)!.error).toBe('token.NotExpendable');
    expect(node.account(wallet.publicKey).free).toBe(before.free - FEE);
  });

  test('add liquidity: LiquidityAdded with the minted shares; reserves, supply and the position move', async () => {
    const before = node.account(wallet.publicKey); const [rP, rU] = node.reserves()!; const supply = node.lpSupply();
    const res = planAdd({ reservePdex: rP, reserveUsdt: rU, lpSupply: supply }, 'PDEX', 20n * PDEX_UNIT, 50, account.address, PAIR);
    if (!res.ok) throw new Error('plan');
    const expected = ref.addLiquidity({ desired1: res.plan.pdexDesired, desired2: res.plan.usdtDesired, min1: res.plan.pdexMin, min2: res.plan.usdtMin, reserve1: rP, reserve2: rU, supply, minBalance1: ED, minBalance2: 1n }) as { v: { amount1: bigint; amount2: bigint; minted: bigint } };
    const r = await send(res.plan);
    expect(r.events.at(-1)).toMatchObject({ type: 'finalized', outcome: { ok: true } });
    expect(readLiquidity(r.included[0]!.events)).toEqual({ kind: 'added', amount1: expected.v.amount1, amount2: expected.v.amount2, shares: expected.v.minted, pool: ['Native', { WithId: '777001' }], lpToken: String(LP_ID) });
    const after = node.account(wallet.publicKey);
    expect(after).toMatchObject({ free: before.free - expected.v.amount1 - FEE, usdt: before.usdt - expected.v.amount2, lp: before.lp + expected.v.minted });
    expect(await session.poolState(head(), account.address)).toEqual({ reserves: [rP + expected.v.amount1, rU + expected.v.amount2], lpSupply: supply + expected.v.minted, held: after.lp });
  });

  test('remove liquidity: LiquidityRemoved, both tokens back, shares burned', async () => {
    const before = node.account(wallet.publicKey); const [rP, rU] = node.reserves()!; const supply = node.lpSupply();
    const shares = before.lp / 2n;
    const plan = planRemove({ reservePdex: rP, reserveUsdt: rU, lpSupply: supply }, shares, 50, account.address, PAIR);
    const r = await send(plan);
    expect(r.events.at(-1)).toMatchObject({ type: 'finalized', outcome: { ok: true } });
    const back = ref.removeLiquidity({ burn: shares, min1: 0n, min2: 0n, reserve1: rP, reserve2: rU, supply, minBalance1: ED, minBalance2: 1n }) as { v: { amount1: bigint; amount2: bigint } };
    expect(readLiquidity(r.included[0]!.events)).toMatchObject({ kind: 'removed', amount1: back.v.amount1, amount2: back.v.amount2, shares });
    expect(node.account(wallet.publicKey)).toMatchObject({ free: before.free + back.v.amount1 - FEE, usdt: before.usdt + back.v.amount2, lp: before.lp - shares });
    expect(node.lpSupply()).toBe(supply - shares);
  });

  test('a deposit whose minimum is no longer met fails with the pallet error', async () => {
    const [rP, rU] = node.reserves()!; const supply = node.lpSupply();
    const res = planAdd({ reservePdex: rP, reserveUsdt: rU, lpSupply: supply }, 'PDEX', 20n * PDEX_UNIT, 10, account.address, PAIR);
    if (!res.ok) throw new Error('plan');
    node.armFrontRun('USDT', 100_000n * USDT_UNIT);
    const r = await send(res.plan);
    expect(r.events.at(-1)).toMatchObject({ type: 'inBlock', outcome: { ok: false, failure: { code: expect.stringMatching(/^assetConversion\.Asset(One|Two)DepositDidNotMeetMinimum$/) } } });
  });

  test('a storage subscription sees the balance change in the block that changed it', async () => {
    const api = clientApi();
    const seen: bigint[] = [];
    const unsub = await api.query.system.account(account.address, (info: { data: { free: { toBigInt(): bigint } } }) => { seen.push(info.data.free.toBigInt()); });
    const before = node.account(wallet.publicKey).free;
    const out = (ref.amountOut(PDEX_UNIT, ...node.reserves()!) as { v: bigint }).v;
    await send(swapPlan({ kind: 'exactIn', amountIn: PDEX_UNIT, amountOut: out, amountOutMin: 1n }));
    unsub();
    expect(seen[0]).toBe(before);
    expect(seen.at(-1)).toBe(before - PDEX_UNIT - FEE);
  });

  test('the node refuses what a node refuses: a bad signature, a replayed nonce', async () => {
    const api = await clientApi();
    const tx = api.tx.assetConversion.swapExactTokensForTokens(['Native', { WithId: '777001' }], PDEX_UNIT, 1n, account.address, true);
    const badSigner = { signPayload: async (p: never) => { const r = wallet.signPayload(p); return { ...r, signature: `${r.signature.slice(0, -2)}${r.signature.endsWith('00') ? '01' : '00'}` }; } };
    await expect(tx.signAndSend(account.address, { signer: badSigner, era: 64 })).rejects.toThrow(/bad signature/);
    const nonce = node.account(wallet.publicKey).nonce;
    const stale = api.tx.assetConversion.swapExactTokensForTokens(['Native', { WithId: '777001' }], PDEX_UNIT, 1n, account.address, true);
    await expect(stale.signAndSend(account.address, { signer: account.signer as never, nonce: nonce - 1, era: 64 })).rejects.toThrow(/outdated/);
  });

  /** The e2e account, signing through a wallet that hands back its own signed transaction. */
  const walletMade = (sign: (p: SignerPayloadJSON) => ReturnType<E2eWallet['signTransaction']>): PolkadexAccount => ({ ...account, signer: { signPayload: async (p: SignerPayloadJSON) => sign(p) } });

  // Test gap 1 (review of 25 Nov 2026): signed with no expiry, held by the node. The app used to send it,
  // call it dropped once 64 blocks had passed ("nothing happened, try again"), and it landed afterwards.
  test('a wallet-made transaction held past 64 blocks is never called dropped while its own era is open', async () => {
    const before = node.account(wallet.publicKey); const landed = node.included.length; const [rP, rU] = node.reserves()!;
    const out = (ref.amountOut(10n * PDEX_UNIT, rP, rU) as { v: bigint }).v;
    const plan = swapPlan({ kind: 'exactIn', amountIn: 10n * PDEX_UNIT, amountOut: out, amountOutMin: minReceived(out, 50) });
    const noExpiry = walletMade((p) => wallet.signTransaction(p, { era: '0x00', blockHash: FIX.genesisHash as `0x${string}` }));
    const events: TxEvent[] = []; let txHash = ''; let sentBlock = -1;
    const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
    node.hold(true);
    await session.send(plan, session.describe(plan).callHex, noExpiry, { emit: (e) => events.push(e), onTxHash: (h) => { txHash = h; }, onSentBlock: (n) => { sentBlock = n; } }).done;
    const said = [replay(events).name];
    for (let i = 0; i < 70; i++) { node.tick(); await settle(); said.push(replay(events).name); }
    // Past the window the screen checks once by hash on final blocks (audit MON-14).
    if (txHash) said.push(replay([...events, { type: 'recheck', result: await session.verify(txHash, sentBlock) }]).name);
    node.hold(false); await settle(50);
    expect(said).not.toContain('dropped');
    expect(replay(events)).toEqual({ name: 'failed', failure: { code: 'sign.WalletChanged' } });
    expect(node.included.length).toBe(landed);
    expect(node.account(wallet.publicKey)).toEqual(before);
  });

  // Review of #86, third round: blocks produced between the app reading the head and the library reading its signing
  // header start the transaction's era later. Counted from the app's read, "dropped" came while it could still land.
  test.each(['signPayload', 'signRaw'])('%s uses the signed era for the live watch and a reloaded Activity record', async (method) => {
    const key = new Keyring({ type: 'sr25519' }).addFromUri(E2E_WALLET_URI);
    const rawWallet = {
      async signRaw({ data }: { data: string }) {
        const bytes = hexToU8a(data);
        const message = bytes.length > 256 ? blake2AsU8a(bytes) : bytes;
        return { id: 1, signature: u8aToHex(key.sign(message, { withType: true })) };
      },
    };
    const from = method === 'signRaw' ? { ...account, signer: rawWallet } : account;
    const before = node.account(wallet.publicKey); const landed = node.included.length; const [rP, rU] = node.reserves()!;
    const out = (ref.amountOut(PDEX_UNIT, rP, rU) as { v: bigint }).v;
    const plan = swapPlan({ kind: 'exactIn', amountIn: PDEX_UNIT, amountOut: out, amountOutMin: minReceived(out, 50) });
    const events: TxEvent[] = []; let txHash = ''; let sentBlock = -1; let ticked = false;
    const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
    node.hold(true);
    try {
      const read = node.best().number;
      await session.send(plan, session.describe(plan).callHex, from, {
        emit: (e) => events.push(e), onTxHash: (h) => { txHash = h; }, onSentBlock: (n) => { sentBlock = n; },
        // Ten blocks after the app's read and before the library reads its signing header. The last check runs
        // there and again when the extension is asked (issue #202); the blocks come only the first time.
        beforeWallet: () => { if (!ticked) { ticked = true; for (let i = 0; i < 10; i++) node.tick(); } },
      }).done;
      await vi.waitFor(() => expect(txHash).toMatch(/^0x[0-9a-f]{64}$/));
      const saved = exportActivity([{
        v: 1, id: txHash.slice(2), account: from.address, network: 'polkadex-testnet', kind: 'swap', createdMs: 0, updatedMs: 0,
        state: 'broadcast', legs: [{ chain: 'polkadex', kind: 'swap', txHash, sentBlock, state: 'broadcast' }],
        pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' }, amounts: {}, appCommit: '', supportCode: txHash.slice(0, 10),
      }]);
      const leg = parseActivity(saved).records[0]!.legs[0];
      const recheck = () => session.verify(leg.txHash!, leg.sentBlock!);
      // Past the app's own read plus 64 blocks, inside the transaction's era: no retry, the check by hash is not conclusive.
      while (node.best().number < read + 66) { node.tick(); await settle(); }
      expect(replay(events).name).toBe('broadcast');
      expect(await recheck()).toMatchObject({ found: false, eraExpired: false });
      expect(leg.sentBlock).toBe(read + 10);
      // Past the era: the check by hash is conclusive, and only now a retry is offered.
      while (node.best().number < sentBlock + 66) { node.tick(); await settle(); }
      const expired = await recheck();
      expect(expired).toMatchObject({ found: false, eraExpired: true });
      expect(replay([...events, { type: 'recheck', result: expired }]).name).toBe('dropped');
    } finally { node.hold(false); await settle(50); }
    expect(node.included.length).toBe(landed);
    expect(node.account(wallet.publicKey)).toEqual(before);
  });

  test('a wallet whose transaction carries another signature than it reports: the hash on record is the hash of the bytes sent, and the check by hash finds the swap', async () => {
    const [rP, rU] = node.reserves()!; const out = (ref.amountOut(PDEX_UNIT, rP, rU) as { v: bigint }).v;
    let sent = '';
    // sr25519 signs differently each time: the reported signature is a second one, also valid.
    const twice = walletMade((p) => { const made = wallet.signTransaction(p); sent = String(made.signedTransaction); return { ...made, signature: wallet.signPayload(p).signature }; });
    const r = await send(swapPlan({ kind: 'exactIn', amountIn: PDEX_UNIT, amountOut: out, amountOutMin: 1n }), twice);
    expect(r.txHash).toBe(blake2AsHex(hexToU8a(sent)));
    expect(node.included.at(-1)).toMatchObject({ txHash: r.txHash, ok: true });
    expect(await session.verify(r.txHash, r.sentBlock)).toMatchObject({ found: true, finalized: true, outcome: { ok: true }, swap: { amountIn: PDEX_UNIT, amountOut: out } });
  });

  test('a wallet that returns a signed transaction: the recorded hash is the hash of the bytes sent, the swap ends Done and is found again by hash', async () => {
    const before = node.account(wallet.publicKey); const [rP, rU] = node.reserves()!; const out = (ref.amountOut(PDEX_UNIT, rP, rU) as { v: bigint }).v;
    const own = await e2eWallet(FIX, { returnsSignedTransaction: true }); // the same key
    let sent = '';
    const r = await send(swapPlan({ kind: 'exactIn', amountIn: PDEX_UNIT, amountOut: out, amountOutMin: 1n }), walletMade((p) => {
      const made = own.signPayload(p); sent = String(made.signedTransaction); return made;
    }));
    expect(r.txHash).toBe(blake2AsHex(hexToU8a(sent)));
    expect(replay(r.events)).toMatchObject({ name: 'finalized' });
    expect(readSwapExecuted(r.included.at(-1)!.events)).toMatchObject({ amountIn: PDEX_UNIT, amountOut: out });
    expect(node.included.at(-1)).toMatchObject({ txHash: r.txHash, ok: true, who: wallet.publicKey });
    expect(node.account(wallet.publicKey)).toMatchObject({ free: before.free - PDEX_UNIT - FEE, usdt: before.usdt + out });
    expect(await session.verify(r.txHash, r.sentBlock)).toMatchObject({ found: true, finalized: true, outcome: { ok: true }, swap: { amountIn: PDEX_UNIT, amountOut: out } });
  });

  // keep_alive = false (review M2), last because it empties the account. pallet_balances keeps the
  // existential deposit untouchable under Expendable while the account cannot drop its provider (the
  // pool share token is non-sufficient, so holding it is a consumer); without a consumer the account is
  // reaped instead: free goes to 0 (the dust is lost) and, holding nothing else, the account is removed
  // and its nonce starts again from 0. tUSDT is sufficient, so emptying it is allowed.
  test('keep-alive off, while holding pool shares: spending into the existential deposit fails as FundsUnavailable', async () => {
    const before = node.account(wallet.publicKey);
    expect(before.lp).toBeGreaterThan(0n);
    const amountIn = before.free - FEE - ED + 1n;
    const r = await send(swapPlan({ kind: 'exactIn', amountIn, amountOut: 1n, amountOutMin: 1n, keepAlive: false }));
    expect(r.events.at(-1)).toMatchObject({ type: 'inBlock', outcome: { ok: false } });
    expect(node.included.at(-1)!.error).toBe('token.FundsUnavailable');
    expect(node.account(wallet.publicKey)).toEqual({ ...before, free: before.free - FEE, nonce: before.nonce + 1 });
  });

  test('keep-alive off, without shares: all tUSDT can go, then spending into the existential deposit reaps the account', async () => {
    let a = node.account(wallet.publicKey); let [rP, rU] = node.reserves()!;
    const exit = await send(planRemove({ reservePdex: rP, reserveUsdt: rU, lpSupply: node.lpSupply() }, a.lp, 50, account.address, PAIR));
    expect(exit.events.at(-1)).toMatchObject({ type: 'finalized', outcome: { ok: true } });
    a = node.account(wallet.publicKey); [rP, rU] = node.reserves()!;
    expect(a.lp).toBe(0n);
    const usdtOut = (ref.amountOut(a.usdt, rU, rP) as { v: bigint }).v;
    const sold = await send(swapPlan({ kind: 'exactIn', path: [{ WithId: '777001' }, 'Native'], amountIn: a.usdt, amountOut: usdtOut, amountOutMin: 1n, keepAlive: false }));
    expect(sold.events.at(-1)).toMatchObject({ type: 'finalized', outcome: { ok: true } });
    a = node.account(wallet.publicKey); [rP, rU] = node.reserves()!;
    expect(a).toMatchObject({ usdt: 0n, free: expect.any(BigInt) });
    const amountIn = a.free - FEE - ED + 1n; // leaves ED - 1: dust
    const out = (ref.amountOut(amountIn, rP, rU) as { v: bigint }).v;
    const other = encodeAddress(new Uint8Array(32).fill(9), 88);
    const r = await send(swapPlan({ kind: 'exactIn', amountIn, amountOut: out, amountOutMin: 1n, sendTo: other, keepAlive: false }));
    expect(r.events.at(-1)).toMatchObject({ type: 'finalized', outcome: { ok: true } });
    expect(node.reserves()).toEqual([rP + amountIn, rU - out]);
    expect(node.account(u8aToHex(decodeAddress(other)))).toMatchObject({ usdt: out });
    expect(node.account(wallet.publicKey)).toEqual({ nonce: 0, free: 0n, reserved: 0n, frozen: 0n, usdt: 0n, lp: 0n });
    expect(await session.balances(account.address)).toMatchObject({ native: { free: 0n, consumers: 0 }, usdt: { balance: 0n, status: 'none' } });
  });

  test('the api keep-alive ping (system_health) is answered like a node, and is not an unknown call', () => {
    const got: string[] = [];
    const conn = node.connect((m) => got.push(m));
    conn.message(JSON.stringify({ jsonrpc: '2.0', id: 9001, method: 'system_health', params: [] }));
    conn.close();
    expect(got.map((m) => JSON.parse(m))).toEqual([{ jsonrpc: '2.0', id: 9001, result: { peers: 1, isSyncing: false, shouldHavePeers: true } }]);
    expect(node.unknownCalls).toEqual([]);
  });

  test('every method the app called was served: none unknown', () => {
    expect(node.unknownCalls).toEqual([]);
    for (const m of ['state_queryStorageAt', 'chain_subscribeNewHead', 'state_call:AssetConversionApi_quote_price_exact_tokens_for_tokens', 'state_call:TransactionPaymentApi_query_info', 'author_submitAndWatchExtrinsic', 'chain_getBlock']) {
      expect(node.calls, m).toContain(m);
    }
  });

  function clientApi(): any { return clientRef!.api(); }
});

// Review of #86, P3: a hold that starts after a transaction was queued holds it too. The node's
// timers are a list the test runs, so the order is exact.
describe('holding a transaction the fake node had already queued', () => {
  test.each([
    { era: 'immortal', nextBlockOffset: 65, include: true },
    { era: 'mortal', nextBlockOffset: 63, include: true },
    { era: 'mortal', nextBlockOffset: 64, include: false },
  ])('releasing a queued $era transaction for birth + $nextBlockOffset gives inclusion = $include', async ({ era, nextBlockOffset, include }) => {
    const wallet = await e2eWallet(FIX);
    const due: Array<() => void> = [];
    const run = () => { while (due.length > 0) due.shift()!(); };
    const n = new FakeNode(FIX, { seed: defaultSeed(wallet.publicKey), inclusionDelayMs: 5, finalityDelayMs: 5, timers: { setTimeout: (fn) => due.push(fn), clearTimeout: () => {} } });
    const reg = new TypeRegistry();
    const md = new Metadata(reg, (FIX.metadataAtVersion['16'] ?? FIX.metadata) as `0x${string}`);
    reg.setMetadata(md);
    const birth = n.best();
    const before = n.account(wallet.publicKey);
    const payload = reg.createType('SignerPayload', {
      address: wallet.address, blockHash: era === 'immortal' ? FIX.genesisHash : birth.hash, blockNumber: birth.number,
      era: era === 'immortal' ? '0x00' : { current: birth.number, period: 64 }, genesisHash: FIX.genesisHash,
      method: (expandMetadata(reg, md).tx as any).system.remark('0x00'), nonce: n.account(wallet.publicKey).nonce,
      runtimeVersion: { specVersion: FIX.specVersion, transactionVersion: 3 }, signedExtensions: reg.signedExtensions, tip: 0, version: 4,
    }).toPayload();
    const replies: string[] = [];
    const conn = n.connect((m) => replies.push(m));
    conn.message(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'author_submitExtrinsic', params: [wallet.signTransaction(payload).signedTransaction] }));
    expect(JSON.parse(replies[0]!)).toMatchObject({ id: 1, result: expect.stringMatching(/^0x/) });
    n.hold(true); run();
    expect(n.included).toHaveLength(0);
    while (n.best().number + 1 < birth.number + nextBlockOffset) n.tick();
    n.hold(false); run(); n.hold(false); run();
    expect(n.included.map((tx) => tx.block)).toEqual(include ? [birth.number + nextBlockOffset] : []);
    if (!include) expect(n.account(wallet.publicKey)).toEqual(before);
    conn.close(); n.stop();
  });
});
