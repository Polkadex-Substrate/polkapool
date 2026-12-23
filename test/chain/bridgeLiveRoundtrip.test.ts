// The scripted bridge round trip (scripts/spikes/bridge-live-roundtrip.mjs),
// offline: the hidden prompt, the local Sepolia wallet (the EIP-155 example
// signed through the same secp256k1 call the script makes), the polkadot.js
// signer, both legs against fakes of the app's ChainSession and EvmBridge
// (dry runs send nothing; refusals stop before anything is signed; a sent leg
// is watched to delivery and its fee placement read), the run loop and the
// evidence writer. The live run is the CEO's (docs/TESTING-BRIDGE.md, Scripted round trip).

import { EventEmitter } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { hexToU8a, u8aToHex } from '@polkadot/util';
import { blake2AsU8a, encodeAddress, ethereumEncode, keccakAsU8a, secp256k1PairFromSeed, secp256k1Sign } from '@polkadot/util-crypto';
import {
  assertTestnetChain, atomicWrite, bounded, boundedReader, contractCheck, inboundLeg, localEvmWallet, main, outboundLeg, pairSigner, polkadexHistory, readHidden, readLine, readSecrets,
  readStatus, realDeps, realKeys, relayerCheck, runLegs, sepoliaHistory, STATUS_AGAIN, statusReader, statusView, submitAndWait, unitsFor, untilMined, watchDelivery, writeEvidence,
} from '../../scripts/spikes/bridge-live-roundtrip.mjs';
import { statusVerifier } from '../../src/chain/statusVerify.ts';
import { generateKeyPair, loadPrivateKey, signBody } from '../../scripts/release/lib/status.ts';
import { SENT_TOPIC } from '../../src/bridge/abi.ts';
import * as core from '../../scripts/spikes/lib/roundtrip.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { EvmBridge, publicRpc } from '../../src/bridge/evm.ts';
import * as relayer from '../../scripts/spikes/lib/relayer.ts';

// The build's minimum status sequence (status.minSeq of the testnet config, DECISIONS 264) is 0 in this checkout. The
// tests of issue #204 raise it for one test through this mock; every other test sees the shipped value.
const build = vi.hoisted(() => ({ minSeq: null as number | null }));
vi.mock('../../src/config/networks.ts', async (importOriginal) => {
  const m = await importOriginal<typeof import('../../src/config/networks.ts')>();
  const status = Object.freeze({ ...m.TESTNET.status, get minSeq() { return build.minSeq ?? m.TESTNET.status.minSeq; } });
  return { ...m, TESTNET: Object.freeze({ ...m.TESTNET, status }) };
});
afterEach(() => { build.minSeq = null; });

const KEY = `0x${'46'.repeat(32)}`; // secret-scan: test-fixture (the EIP-155 example key)
const U = 1_000_000n;
const C = `0x${'cd'.repeat(32)}`;

class FakeTty extends EventEmitter {
  isTTY = true;
  raw: boolean[] = [];
  setRawMode(v: boolean) { this.raw.push(v); }
  setEncoding() {}
  resume() {}
  pause() {}
}
const sink = () => { const written: string[] = []; return { written, write: (s: string) => { written.push(s); } }; };

describe('readHidden', () => {
  test('a terminal only; a pipe or file is refused', async () => {
    await expect(readHidden('Q: ', { input: { isTTY: false }, output: sink() })).rejects.toThrow('run this in a terminal, or set POLKAPOOL_RT_POLKADEX_SECRET and POLKAPOOL_RT_SEPOLIA_KEY: the secrets come from a hidden prompt or those variables only');
  });
  test('reads without echo, with backspace, and restores the terminal', async () => {
    const input = new FakeTty(), output = sink();
    const p = readHidden('Q: ', { input, output });
    input.emit('data', 'word one\u007f\u007f\u007fne two\u001b');
    input.emit('data', 'x\r');
    expect(await p).toBe('word ne twox');
    expect(output.written).toEqual(['Q: ', '\n']);
    expect(input.raw).toEqual([true, false]);
    expect(input.listenerCount('data')).toBe(0);
  });
  test('Ctrl-C cancels; Ctrl-D and a newline end the line', async () => {
    const a = new FakeTty();
    const pa = readHidden('Q: ', { input: a, output: sink() });
    a.emit('data', 'ab\u0003');
    await expect(pa).rejects.toThrow('cancelled');
    const b = new FakeTty();
    const pb = readHidden('Q: ', { input: b, output: sink() });
    b.emit('data', 'ab\u0004cd');
    expect(await pb).toBe('ab');
    const c = new FakeTty();
    const pc = readHidden('Q: ', { input: c, output: sink() });
    c.emit('data', Buffer.from('pasted\n'));
    expect(await pc).toBe('pasted');
  });
});

describe('the local Sepolia wallet', () => {
  const secretKey = hexToU8a(KEY);
  const address = ethereumEncode(secp256k1PairFromSeed(secretKey).publicKey).toLowerCase();
  const sign = (payload: Uint8Array) => { const s = secp256k1Sign(payload, { secretKey }, 'keccak', true); return { r: s.slice(0, 32), s: s.slice(32, 64), recovery: s[64]! }; };
  const keccak = (d: Uint8Array) => keccakAsU8a(d, 256, true);
  const node = (over: Record<string, unknown> = {}) => {
    const calls: [string, unknown[]][] = [];
    const rpc = vi.fn(async (method: string, params: unknown[]) => {
      calls.push([method, params]);
      if (method in over) { const v = over[method]; return typeof v === 'function' ? (v as (p: unknown[]) => unknown)(params) : v; }
      switch (method) {
        case 'eth_chainId': return '0x1';
        case 'eth_getTransactionCount': return '0x9';
        // 16 gwei and 16,800 gas: with the 25% headroom, the EIP's 20 gwei and 21,000.
        case 'eth_gasPrice': return `0x${(16_000_000_000n).toString(16)}`;
        case 'eth_estimateGas': return `0x${(16_800).toString(16)}`;
        case 'eth_getBalance': return `0x${(10n ** 19n).toString(16)}`;
        case 'eth_sendRawTransaction': return u8aToHex(keccak(hexToU8a(params[0] as string)));
        default: throw new Error(method);
      }
    });
    return { rpc, calls };
  };
  const TX = { from: address, to: `0x${'35'.repeat(20)}`, data: '0x', value: '0xde0b6b3a7640000', chainId: '0x1' };
  const SIGNED = '0xf86c098504a817c800825208943535353535353535353535353535353535353535880de0b6b3a76400008025a028ef61340bd939bc2195fe537567866003e1a15d3c71ff63e1590620aa636276a067cbe9d8997f761aecb703304b3800ccf555c9f3dc64214b297fb1966a3b6d83';

  test('the key gives the EIP-155 example sender, and the example transaction is signed byte for byte', async () => {
    expect(address).toBe('0x9d8a62f656a8d1615c1294fd71e9cfb3e4855a4f');
    const n = node();
    const wallet = localEvmWallet({ address, rpc: n.rpc, chainId: 1, sign, keccak });
    const hash = await wallet.request({ method: 'eth_sendTransaction', params: [TX] });
    const raw = n.calls.find(([m]) => m === 'eth_sendRawTransaction')![1][0];
    expect(raw).toBe(SIGNED);
    expect(hash).toBe(u8aToHex(keccak(hexToU8a(SIGNED))));
    expect(n.calls.find(([m]) => m === 'eth_getTransactionCount')![1]).toEqual([address, 'pending']);
    expect(await wallet.request({ method: 'eth_chainId' })).toBe('0x1');
    expect(await wallet.request({ method: 'eth_accounts' })).toEqual([address]);
    await expect(wallet.request({ method: 'personal_sign', params: [] })).rejects.toThrow('the local wallet does not answer personal_sign');
  });
  test('a transaction without value is sent with value 0', async () => {
    const n = node();
    await localEvmWallet({ address, rpc: n.rpc, chainId: 1, sign, keccak }).request({ method: 'eth_sendTransaction', params: [{ from: address, to: TX.to, data: '0x1234' }] });
    expect(n.calls.find(([m]) => m === 'eth_estimateGas')![1]).toEqual([{ from: address, to: TX.to, data: '0x1234', value: '0x0' }]);
  });
  test('refuses another account, another chain, too little ETH, or a reference that is not its own; nothing is sent', async () => {
    const n = node({ eth_getBalance: `0x${(10n ** 18n).toString(16)}` });
    const w = localEvmWallet({ address, rpc: n.rpc, chainId: 1, sign, keccak });
    await expect(w.request({ method: 'eth_sendTransaction', params: [{ ...TX, from: `0x${'11'.repeat(20)}` }] })).rejects.toThrow('move.accountChanged');
    await expect(w.request({ method: 'eth_sendTransaction', params: [] })).rejects.toThrow('move.accountChanged');
    await expect(w.request({ method: 'eth_sendTransaction', params: [{ ...TX, chainId: '0x2' }] })).rejects.toThrow('move.wrongNetwork');
    await expect(w.request({ method: 'eth_sendTransaction', params: [TX] })).rejects.toThrow('not enough Sepolia ETH: this transaction can cost up to 1000420000000000000 wei and the account holds 1000000000000000000');
    expect(n.calls.some(([m]) => m === 'eth_sendRawTransaction')).toBe(false);
    const liar = node({ eth_sendRawTransaction: `0x${'00'.repeat(32)}` });
    await expect(localEvmWallet({ address, rpc: liar.rpc, chainId: 1, sign, keccak }).request({ method: 'eth_sendTransaction', params: [TX] }))
      .rejects.toThrow(/^the node returned reference 0x0{64} for transaction 0x/);
  });
});

describe('pairSigner', () => {
  test('signs the payload for its own account only, through the registry', async () => {
    const sign = vi.fn(() => ({ signature: '0xsig' }));
    const createType = vi.fn(() => ({ sign }));
    const pair = { address: 'es-a' };
    const s = pairSigner(pair, { createType });
    expect(await s.signPayload({ address: 'es-a', version: 4 })).toEqual({ id: 1, signature: '0xsig' });
    expect(await s.signPayload({ address: 'es-a', version: 4 })).toEqual({ id: 2, signature: '0xsig' });
    expect(createType).toHaveBeenCalledWith('ExtrinsicPayload', { address: 'es-a', version: 4 }, { version: 4 });
    expect(sign).toHaveBeenCalledWith(pair);
    await expect(s.signPayload({ address: 'es-b', version: 4 })).rejects.toThrow('the payload is for another account');
  });
});

const clock = (start = 1_000_000) => {
  let t = start;
  return { now: () => t, sleep: vi.fn(async (ms: number) => { t += ms; }), advance: (ms: number) => { t += ms; } };
};

describe('watchDelivery', () => {
  test('both signs, retrying passing read errors, never a settled one', async () => {
    const c = clock(), log = vi.fn();
    let polls = 0;
    const w = await watchDelivery({ ...c, log, deadline: c.now() + 10 * 15_000, pollMs: 15_000, before: 5n,
      confirmed: async () => { polls++; if (polls === 1) throw new Error('move.rpc'); return polls >= 4; },
      balance: async () => { if (polls === 1) throw new Error('socket'); return polls >= 2 ? 6n : 5n; } });
    expect(w).toEqual({ arrivedAt: 1_000_000 + 15_000, confirmedAt: 1_000_000 + 45_000 });
    expect(log.mock.calls.map((x) => x[0])).toEqual(['delivery receipt not readable yet (move.rpc); trying again', 'receiving balance not readable (socket); trying again']);
    await expect(watchDelivery({ ...c, log, deadline: c.now() + 1, pollMs: 1, before: 0n, confirmed: async () => { throw new Error('move.failed'); }, balance: async () => 0n }))
      .rejects.toThrow('move.failed');
  });
  test('stops at the deadline with what it saw', async () => {
    const c = clock();
    const w = await watchDelivery({ ...c, log: () => {}, deadline: c.now() + 30_000, pollMs: 15_000, before: 5n, confirmed: async () => false, balance: async () => 5n });
    expect(w).toEqual({ arrivedAt: null, confirmedAt: null });
    expect(c.sleep).toHaveBeenCalledTimes(2);
  });
});

describe('submitAndWait', () => {
  const chainWith = (script: (h: any) => void, throwing = false) => {
    const cancelWatch = vi.fn();
    return { cancelWatch, chain: { send: vi.fn((_p: unknown, _c: string, _a: unknown, h: any) => { if (throwing) throw new Error('move.changed'); setTimeout(() => script(h), 0); return { cancelWatch, done: Promise.resolve() }; }) } };
  };
  const go = (chain: any, timeoutMs = 1000) => submitAndWait(chain, { plan: 1 }, '0xcall', { address: 'es-a', signer: {} }, { timeoutMs, now: () => 42 });
  test('final with a clean outcome: the reference, the first block and the final events', async () => {
    const { chain, cancelWatch } = chainWith((h) => {
      h.onSentBlock(100); h.onTxHash('0xh'); h.emit({ type: 'inBlock', outcome: { ok: true } });
      h.onIncluded({ finalized: false, events: ['early'] }); h.onIncluded({ finalized: true, events: ['ev'] });
      h.emit({ type: 'pool', status: 'Ready' }); h.emit({ type: 'finalized', outcome: { ok: true } }); h.emit({ type: 'thrown', failure: { code: 'late' } });
    });
    expect(await go(chain)).toEqual({ ok: true, reason: 'final', hash: '0xh', firstBlock: 100, events: ['ev'], at: 42 });
    expect(chain.send.mock.calls[0]!.slice(0, 2)).toEqual([{ plan: 1 }, '0xcall']);
    expect(cancelWatch).toHaveBeenCalledTimes(1);
  });
  test('every way it can end without a delivery reference', async () => {
    const ends: [object, string][] = [
      [{ type: 'finalized', outcome: { ok: false, failure: { code: 'x' } } }, 'final with an error: {"ok":false,"failure":{"code":"x"}}'],
      [{ type: 'thrown', failure: { code: 'pool.x' } }, 'not sent: pool.x'],
      [{ type: 'walletRejected' }, 'the signer refused'],
      [{ type: 'eraExpired' }, 'the sending window passed without the transaction; it was not sent'],
      [{ type: 'pool', status: 'Invalid' }, 'the node refused the transaction as invalid'],
      [{ type: 'sendUnknown' }, 'the connection failed after signing; the outcome is unknown, check the reference before sending again'],
    ];
    for (const [e, reason] of ends) {
      const r = await go(chainWith((h) => h.emit(e)).chain);
      expect(r).toMatchObject({ ok: false, reason, at: null });
    }
    expect(await go(chainWith(() => {}).chain, 5)).toMatchObject({ ok: false, reason: 'not final on Polkadex within the watch time; check the reference before sending again' });
    expect(await go(chainWith(() => {}, true).chain)).toMatchObject({ ok: false, reason: 'move.changed', hash: null });
  });
});

const USDT = TESTNET.assets.USDT!;
const ROUTE = { asset: 'USDT', assetId: USDT.assetsPalletId!, contract: SEPOLIA.tokens.USDT, localDecimals: USDT.decimals, evmDecimals: USDT.decimals, tokenFee: U, collector: 'es-collector', spec: 394 };
const TOKEN = `0x${'77'.repeat(20)}`;
const SEP = `0x${'AB'.repeat(20)}`;
const POLKADEX = encodeAddress(new Uint8Array(32).fill(1), TESTNET.ss58Prefix);
const word = (v: bigint) => `0x${v.toString(16).padStart(64, '0')}`;

/** A fake of both networks: balances move when the fakes say a transfer happened; each poll (sleep) is one tick. */
function world(o: { placement?: 'onTop' | 'fromAmount'; feeIn?: bigint; allowance?: bigint; approvalStatus?: string; source?: any[]; sepToken?: bigint; usdt?: bigint; eth?: bigint } = {}) {
  const c = clock();
  const s = { pdexFree: 10n * 10n ** 12n, usdt: o.usdt ?? 10n * U, usdtStatus: 'Liquid', sepToken: o.sepToken ?? 0n, eth: o.eth ?? 10n ** 17n, allowance: o.allowance ?? 0n, tick: 0, credits: [] as [number, () => void][] };
  const feeIn = o.feeIn ?? 0n;
  const onTop = (o.placement ?? 'onTop') === 'onTop';
  const sources = [...(o.source ?? [{ state: 'sent', commitment: C }])];
  const ev = (method: string, data: unknown[]) => ({ event: { section: 'hyperFungibleToken', method, data } });
  const chain = {
    route: vi.fn(async () => ROUTE),
    describe: vi.fn((_p: any) => '0xcall'),
    fee: vi.fn(async () => 10n ** 10n),
    send: vi.fn((plan: any, _c: string, _a: unknown, h: any) => {
      queueMicrotask(() => {
        h.onSentBlock(100); h.onTxHash('0xph');
        s.usdt -= onTop ? plan.amount + ROUTE.tokenFee : plan.amount;
        const got = onTop ? plan.amount : plan.amount - ROUTE.tokenFee;
        s.credits.push([s.tick + 1, () => { s.sepToken += got; }]);
        h.onIncluded({ finalized: true, events: [ev('BridgeFeePaid', ['me', 'col', ROUTE.assetId, { Evm: 1 }, String(ROUTE.tokenFee)]), ev('TokenSent', ['me', '0x', String(plan.amount), { Evm: 1 }, C])] });
        h.emit({ type: 'finalized', outcome: { ok: true } });
      });
      return { cancelWatch: () => {}, done: Promise.resolve() };
    }),
    source: vi.fn(async () => sources.length > 1 ? sources.shift() : sources[0]),
    delivered: vi.fn(async (x: string) => x === C && s.tick >= 3),
  };
  const session = { bridge: chain, balances: vi.fn(async () => ({ native: { free: s.pdexFree, reserved: 0n, frozen: 0n }, usdt: { balance: s.usdt, status: s.usdtStatus } })) };
  const quote = vi.fn(async (_r: unknown, from: string, _to: string, amount: bigint) => ({
    token: TOKEN, tokenFee: feeIn, value: 0n, balance: s.sepToken, allowance: s.allowance, nativeBalance: s.eth, gasFee: 21_000n * 10n ** 9n, approvalGasFee: 50_000n * 10n ** 9n,
    approval: s.allowance < amount + feeIn ? { from, to: TOKEN, data: '0xapprove', value: '0x0' } : null,
    send: { from, to: ROUTE.contract, data: '0xsend', value: '0x0' },
  }));
  const evm = {
    checkRoute: vi.fn(async () => TOKEN),
    read: vi.fn(async () => word(s.sepToken)),
    rpc: vi.fn(async (m: string) => m === 'eth_getBalance' ? `0x${s.eth.toString(16)}` : m === 'eth_getTransactionReceipt' ? (s.tick >= 1 ? { status: o.approvalStatus ?? '0x1' } : null) : null),
    delivered: vi.fn(async (x: string) => x === C && s.tick >= 2),
    quote,
    send: vi.fn(async (_w: unknown, tx: any) => {
      if (tx.data === '0xapprove') { s.allowance = 100n * U; return `0xa${s.tick}`; }
      const amount = (quote.mock.calls.at(-1)![3] as bigint);
      s.sepToken -= onTop ? amount + feeIn : amount;
      const got = onTop ? amount : amount - feeIn;
      s.credits.push([s.tick + 2, () => { s.usdt += got; }]);
      const at = s.tick;
      evm.sent.mockImplementation(async () => (s.tick >= at + 1 ? C : null));
      return '0xes';
    }),
    sent: vi.fn(async (): Promise<string | null> => null),
  };
  const log = vi.fn();
  const ctx = {
    net: TESTNET, session, evm, wallet: { request: vi.fn() }, polkadex: { address: POLKADEX, signer: {} }, sepolia: { address: SEP }, ready: true,
    hash: (d: Uint8Array) => blake2AsU8a(d, 512), now: c.now, log,
    sleep: vi.fn(async (ms: number) => { c.advance(ms); s.tick++; for (const [at, f] of s.credits) if (at === s.tick) f(); }),
  };
  return { s, ctx, chain, session, evm, log };
}
const opts = (over: Partial<{ text: string; send: boolean; run: number; watchMs: number; pollMs: number; readMs: number; checkpoint: (r: core.LegRecord) => void }> = {}) => ({ text: '2', send: false, run: 1, watchMs: 60 * 60_000, pollMs: 15_000, ...over });

describe('outboundLeg (Polkadex to Sepolia)', () => {
  test('dry run: the plan the app would review, the BridgeFees value, the minimums; nothing is signed', async () => {
    const w = world();
    const r = await outboundLeg(w.ctx, opts());
    expect(r.outcome).toBe('dryRun');
    const plan = { assetId: ROUTE.assetId, destination: { Evm: SEPOLIA.chainId }, recipient: SEP.toLowerCase(), amount: 2n * U, timeout: 0, relayerFee: SEPOLIA.relayerFee, callData: null };
    expect(w.chain.describe).toHaveBeenCalledWith(plan);
    expect(w.chain.fee).toHaveBeenCalledWith(plan, POLKADEX);
    expect(w.chain.send).not.toHaveBeenCalled();
    expect(r.fees.tokenFee).toBe(String(U));
    expect(r.expectedReceived.text).toBe('2 tUSDT on Sepolia');
    expect(r.balances.before).toEqual({ sourceToken: String(10n * U), sourceGas: String(10n * 10n ** 12n), destToken: '0', destGas: String(10n ** 17n) });
    expect(r.notes[0]).toMatch(/^Polkadex call 0xcall \(HyperFungibleToken.send: asset \d+, to Sepolia \d+, timeout 0, relayer fee 0\)$/);
    expect(r.notes[1]).toBe('minimums: 0.000001 tUSDT stays on Polkadex, 1 PDEX existential deposit');
    expect(r.recipient).toBe(SEP.toLowerCase());
  });
  test('the collector pays no move fee; an amount Sepolia cannot hold is rounded down and said', async () => {
    const w = world();
    w.ctx.polkadex.address = ROUTE.collector;
    expect((await outboundLeg(w.ctx, opts())).fees.tokenFee).toBe('0');
    const d = world();
    d.chain.route.mockResolvedValue({ ...ROUTE, evmDecimals: 4 });
    const r = await outboundLeg(d.ctx, opts({ text: '2.000099' }));
    expect(r.amountSent.baseUnits).toBe('2000000');
    expect(r.notes).toContain('rounded down by 0.000099 tUSDT to what Sepolia can hold');
  });
  test('refusals stop it before anything is signed, even with --send', async () => {
    const w = world({ usdt: 3n * U });
    const r = await outboundLeg(w.ctx, opts({ send: true }));
    expect(r.outcome).toBe('refused');
    expect(r.refused).toEqual(['not enough tUSDT on Polkadex: the amount and the move fee need 3 tUSDT above the token minimum; 2.999999 tUSDT can be spent']);
    expect(w.chain.send).not.toHaveBeenCalled();
    const nr = world();
    nr.ctx.ready = false;
    expect((await outboundLeg(nr.ctx, opts({ send: true }))).refused).toEqual(['the readiness check did not say READY']);
  });
  test('sent: final, delivery reference, arrival, receipt; the fee read as on top', async () => {
    const w = world();
    const r = await outboundLeg(w.ctx, opts({ send: true }));
    expect(r.outcome).toBe('delivered');
    expect(r.references).toEqual({ approvals: [], send: '0xph', commitment: C });
    expect(r.fees.eventFee).toBe(String(U));
    expect(r.fees.eventSentAmount).toBe(String(2n * U));
    expect(r.observed).toMatchObject({ debit: String(3n * U), credit: String(2n * U), feeObserved: String(U) });
    expect(r.feePlacement.placement).toBe('onTop');
    expect(r.times.secondsToArrive).toBe(15);
    expect(r.times.secondsToConfirm).toBe(30);
    expect(w.evm.delivered).toHaveBeenCalledWith(C);
  });
  test('sent: the fee read as out of the amount when that is what the balances say', async () => {
    const r = await outboundLeg(world({ placement: 'fromAmount' }).ctx, opts({ send: true }));
    expect(r.feePlacement.placement).toBe('fromAmount');
    expect(r.observed.feeObserved).toBe(String(U));
  });
  test('a pending source is read again; a TokenSent commitment that differs is noted', async () => {
    const w = world({ source: [{ state: 'pending' }, { state: 'sent', commitment: `0x${'ef'.repeat(32)}` }] });
    const r = await outboundLeg(w.ctx, opts({ send: true, watchMs: 60_000 }));
    expect(w.chain.source).toHaveBeenCalledTimes(2);
    expect(r.references.commitment).toBe(`0x${'ef'.repeat(32)}`);
    expect(r.notes).toContain(`the TokenSent event names ${C}, the block read names 0x${'ef'.repeat(32)}`);
    expect(r.outcome).toBe('arrived');
    expect(r.notes.at(-1)).toBe('watching stopped after 1 minutes; the move has timeout 0 and may still arrive: do not send it again, check the references');
  });
  test('failures are recorded, never retried by sending again', async () => {
    const failed = world({ source: [{ state: 'failed' }] });
    expect((await outboundLeg(failed.ctx, opts({ send: true }))).error).toBe('the send is failed on Polkadex');
    const thrown = world();
    thrown.chain.send.mockImplementation((_p: any, _c: string, _a: unknown, h: any) => { queueMicrotask(() => h.emit({ type: 'thrown', failure: { code: 'pool.x' } })); return { cancelWatch: () => {}, done: Promise.resolve() }; });
    const t = await outboundLeg(thrown.ctx, opts({ send: true }));
    expect(t).toMatchObject({ outcome: 'failed', error: 'not sent: pool.x' });
    expect(thrown.chain.send).toHaveBeenCalledTimes(1);
    const broken = world();
    broken.chain.route.mockRejectedValue(new Error('move.routeMismatch'));
    expect(await outboundLeg(broken.ctx, opts())).toMatchObject({ outcome: 'failed', error: 'move.routeMismatch' });
    expect((await outboundLeg(world().ctx, opts({ text: 'two' }))).error).toBe('the amount two cannot be read (grammar)');
    const ok = world();
    const calls = { n: 0 };
    const real = ok.session.balances.getMockImplementation()!;
    ok.session.balances.mockImplementation(async (...a: any[]) => { calls.n++; if (calls.n === 2) throw new Error('gone'); return real(...(a as [])); });
    expect((await outboundLeg(ok.ctx, opts({ send: true }))).notes).toContain('balances after could not be read: gone');
  });
});

describe('inboundLeg (Sepolia to Polkadex)', () => {
  const pub = `0x${'01'.repeat(32)}`;
  test('dry run: the app quote for the recipient key, the permission it needs first; nothing is sent', async () => {
    const w = world({ sepToken: 5n * U, feeIn: U });
    const r = await inboundLeg(w.ctx, opts({ text: '1' }));
    expect(r.outcome).toBe('dryRun');
    expect(w.evm.quote).toHaveBeenCalledWith(ROUTE, SEP.toLowerCase(), pub, U);
    expect(w.evm.send).not.toHaveBeenCalled();
    expect(r.fees).toMatchObject({ tokenFee: String(U), deliveryFee: '0', networkFeeEstimate: String(50_000n * 10n ** 9n) });
    expect(r.notes).toEqual([`Sepolia send 0xsend to ${ROUTE.contract} with value 0`, 'a token permission is needed first (0xapprove); with --send it is sent, waited for, and the move is quoted again']);
    expect(r.balances.before).toEqual({ sourceToken: String(5n * U), sourceGas: String(10n ** 17n), destToken: String(10n * U), destGas: String(10n * 10n ** 12n) });
    expect(r.route).toBe('Sepolia tUSDT on Sepolia to Polkadex');
  });
  test('sent: permission, quoted again, sent, final on Sepolia, delivered on Polkadex; fee on top', async () => {
    const w = world({ sepToken: 5n * U, feeIn: U });
    const r = await inboundLeg(w.ctx, opts({ text: '1', send: true }));
    expect(r.outcome).toBe('delivered');
    expect(w.evm.quote).toHaveBeenCalledTimes(2);
    expect(w.evm.send.mock.calls.map((c) => (c[1] as any).data)).toEqual(['0xapprove', '0xsend']);
    expect(w.evm.send.mock.calls[0]![0]).toBe(w.ctx.wallet);
    expect(r.references).toEqual({ approvals: ['0xa0'], send: '0xes', commitment: C });
    expect(r.fees.networkFeeEstimate).toBe(String(21_000n * 10n ** 9n));
    expect(r.observed).toMatchObject({ debit: String(2n * U), credit: String(U), feeObserved: String(U) });
    expect(r.feePlacement.placement).toBe('onTop');
    expect(r.times.sourceFinalAt).not.toBeNull();
    expect(w.chain.delivered).toHaveBeenCalledWith(C);
    expect(w.log.mock.calls.map((x) => x[0])).toContain(`run 1 in: final on Sepolia, delivery reference ${C}`);
  });
  test('no permission needed: sent at once', async () => {
    const w = world({ sepToken: 5n * U, allowance: 100n * U });
    const r = await inboundLeg(w.ctx, opts({ text: '1', send: true }));
    expect(r.outcome).toBe('delivered');
    expect(r.references.approvals).toEqual([]);
    expect(r.feePlacement.placement).toBe('noFee');
  });
  test('refusals: too little on Sepolia, a frozen receiving account, short gas after the permission', async () => {
    const poor = world({ sepToken: U, feeIn: U });
    const r = await inboundLeg(poor.ctx, opts({ text: '1', send: true }));
    expect(r.refused).toEqual(['not enough tUSDT on Sepolia on Sepolia: the amount and the Sepolia move fee need 2 tUSDT on Sepolia; the account holds 1 tUSDT on Sepolia']);
    expect(poor.evm.send).not.toHaveBeenCalled();
    const frozen = world({ sepToken: 5n * U });
    frozen.s.usdtStatus = 'Frozen';
    expect((await inboundLeg(frozen.ctx, opts({ text: '1' }))).refused).toEqual(["the receiving Polkadex account's tUSDT is Frozen"]);
    const gas = world({ sepToken: 5n * U, eth: 80_000n * 10n ** 9n });
    gas.evm.send.mockImplementationOnce(async () => { gas.s.allowance = 100n * U; gas.s.eth = 0n; return '0xa'; });
    const g = await inboundLeg(gas.ctx, opts({ text: '1', send: true }));
    expect(g.outcome).toBe('refused');
    expect(g.references.approvals).toEqual(['0xa']);
    expect(g.refused[0]).toMatch(/^not enough ETH for gas and the delivery fee/);
  });
  test('a failed permission, one that never settles, a bad recipient or amount: recorded, the move is not sent', async () => {
    const failed = world({ sepToken: 5n * U, approvalStatus: '0x0' });
    const f = await inboundLeg(failed.ctx, opts({ text: '1', send: true }));
    expect(f.error).toBe('the token permission 0xa0 failed on Sepolia');
    expect(failed.evm.send).toHaveBeenCalledTimes(1);
    const stuck = world({ sepToken: 5n * U });
    stuck.evm.send.mockImplementation(async () => '0xa');
    expect((await inboundLeg(stuck.ctx, opts({ text: '1', send: true }))).error).toBe('the token permission still falls short after two approvals');
    expect(stuck.evm.send).toHaveBeenCalledTimes(2);
    const bad = world();
    bad.ctx.polkadex.address = 'not an address';
    expect((await inboundLeg(bad.ctx, opts({ text: '1' }))).error).toBe('move.invalid');
    expect((await inboundLeg(world().ctx, opts({ text: '1.0000001' }))).error).toBe('the amount 1.0000001 cannot be read (tooManyDecimals)');
    const reverted = world({ sepToken: 5n * U, allowance: 100n * U });
    reverted.evm.sent.mockRejectedValue(new Error('move.failed'));
    reverted.evm.send.mockResolvedValue('0xes');
    expect(await inboundLeg(reverted.ctx, opts({ text: '1', send: true }))).toMatchObject({ outcome: 'failed', error: 'move.failed' });
  });
  test('watching stops at the deadline; the leg says so and that nothing is resent', async () => {
    const w = world({ sepToken: 5n * U, allowance: 100n * U });
    w.evm.sent.mockResolvedValue(null);
    w.evm.send.mockResolvedValue('0xes');
    const r = await inboundLeg(w.ctx, opts({ text: '1', send: true, watchMs: 30_000 }));
    expect(r.outcome).toBe('notObserved');
    expect(r.notes.at(-1)).toBe('watching stopped after 0.5 minutes; the move has timeout 0 and may still arrive: do not send it again, check the references');
    const lost = world({ sepToken: 5n * U, allowance: 100n * U });
    lost.evm.read.mockImplementationOnce(async () => word(5n * U)).mockImplementationOnce(async () => word(5n * U)).mockRejectedValue(new Error('rpc down'));
    lost.evm.sent.mockResolvedValue(null);
    lost.evm.send.mockResolvedValue('0xes');
    expect((await inboundLeg(lost.ctx, opts({ text: '1', send: true, watchMs: 15_000 }))).notes).toContain('balances after could not be read: rpc down');
  });
});

// Review of #204 (DECISIONS 266 and 288): the app holds a status answer for 30 s, so the status read before a send is the
// last step before the signing call. Every read the leg needs (the balances before it) comes first; a slow node cannot
// stretch the time between the check and the signature.
describe('the status read is the last step before each signing call', () => {
  /** Every read and signing call of a leg, in order. */
  function traced(w: ReturnType<typeof world>) {
    const trace: string[] = [];
    const balances = w.session.balances.getMockImplementation()!, read = w.evm.read.getMockImplementation()!, rpc = w.evm.rpc.getMockImplementation()!;
    const send = w.evm.send.getMockImplementation()!, chainSend = w.chain.send.getMockImplementation()!;
    w.session.balances.mockImplementation(async () => { trace.push('Polkadex balances'); return balances(); });
    w.evm.read.mockImplementation(async () => { trace.push('Sepolia token balance'); return read(); });
    w.evm.rpc.mockImplementation(async (m: string) => { if (m === 'eth_getBalance') trace.push('Sepolia ETH balance'); return rpc(m); });
    w.evm.send.mockImplementation(async (wallet: unknown, tx: any) => { trace.push(`Sepolia send ${tx.data}`); return send(wallet, tx); });
    w.chain.send.mockImplementation((plan: any, c: string, a: unknown, h: any) => { trace.push('Polkadex send'); return chainSend(plan, c, a, h); });
    const gate = vi.fn(async () => { trace.push('status'); return [] as string[]; });
    return { trace, gate };
  }
  test.each([['no token permission needed', 100n * U], ['a token permission first', 0n]])('in, %s: the balances are read before the status, and the status read comes right before the send', async (_name, allowance) => {
    const w = world({ sepToken: 5n * U, allowance });
    const { trace, gate } = traced(w);
    const r = await inboundLeg(w.ctx, { ...opts({ text: '1', send: true }), gate });
    expect(r.outcome, r.error ?? '').toBe('delivered');
    const at = trace.indexOf('Sepolia send 0xsend');
    expect(at).toBeGreaterThan(0);
    expect(trace.slice(at - 4, at + 1)).toEqual(['Polkadex balances', 'Sepolia token balance', 'Sepolia ETH balance', 'status', 'Sepolia send 0xsend']);
    if (allowance === 0n) expect(trace[trace.indexOf('Sepolia send 0xapprove') - 1]).toBe('status');
  });
  test('out: the status read comes right before the Polkadex send', async () => {
    const w = world();
    const { trace, gate } = traced(w);
    const r = await outboundLeg(w.ctx, { ...opts({ text: '1', send: true }), gate });
    expect(r.outcome, r.error ?? '').toBe('delivered');
    const at = trace.indexOf('Polkadex send');
    expect(trace.slice(at - 1, at + 1)).toEqual(['status', 'Polkadex send']);
    expect(trace.slice(0, at - 1)).not.toContain('status');
  });
});

describe('untilMined', () => {
  test('waits for a block, refuses a failure, stops at the deadline', async () => {
    const c = clock();
    const evm = { rpc: vi.fn(async () => null) };
    await expect(untilMined(evm, '0xa', { ...c, deadline: c.now() + 30_000, pollMs: 15_000 })).rejects.toThrow('the token permission 0xa was not in a block within the watch time');
    expect(c.sleep).toHaveBeenCalledTimes(2);
    evm.rpc.mockResolvedValueOnce(null).mockResolvedValueOnce({ status: '0x1' } as never);
    await expect(untilMined(evm, '0xa', { ...c, deadline: c.now() + 60_000, pollMs: 15_000 })).resolves.toBeUndefined();
  });
});

describe('runLegs and the evidence', () => {
  const rec = (d: 'out' | 'in', run: number, outcome: string) => ({ direction: d, run, outcome }) as unknown as core.LegRecord;
  const base = { directions: ['out', 'in'] as ('out' | 'in')[], runs: 3, amount: { out: '2', in: '1' }, watchMinutes: 5 };
  test('a dry run does every leg in order and saves after each', async () => {
    const save = vi.fn(), seen: unknown[] = [];
    const leg = (d: 'out' | 'in') => vi.fn(async (_c: unknown, o: any) => { seen.push([d, o]); return rec(d, o.run, 'dryRun'); });
    const legs = await runLegs({ log: vi.fn() } as any, { ...base, send: false }, { save, legs: { out: leg('out'), in: leg('in') } as any });
    expect(legs.map((l) => `${l.run}${l.direction}`)).toEqual(['1out', '1in', '2out', '2in', '3out', '3in']);
    expect(save).toHaveBeenCalledTimes(6);
    expect(seen[1]).toEqual(['in', { text: '1', send: false, run: 1, watchMs: 300_000, pollMs: 15_000, readMs: 60_000, checkpoint: expect.any(Function) }]);
  });
  test('with --send the first leg that is not delivered stops everything after it', async () => {
    const log = vi.fn();
    const legs = await runLegs({ log } as any, { ...base, send: true }, { save: vi.fn(), pollMs: 5,
      legs: { out: async (_c: unknown, o: any) => rec('out', o.run, 'delivered'), in: async (_c: unknown, o: any) => rec('in', o.run, o.run === 2 ? 'notObserved' : 'delivered') } as any });
    expect(legs.map((l) => `${l.run}${l.direction}`)).toEqual(['1out', '1in', '2out', '2in']);
    expect(log).toHaveBeenCalledWith('stopping: run 2 in is notObserved; nothing more is sent');
  });
  test('the evidence is never written with a secret in it', () => {
    const write = vi.fn();
    const ev = { kind: 'x', note: 'hello' } as unknown as core.Evidence;
    writeEvidence('/x.json', ev, [KEY, 'twelve words of a throwaway mnemonic'], write);
    expect(write).toHaveBeenCalledWith('/x.json', `${JSON.stringify(ev, null, 2)}\n`);
    expect(() => writeEvidence('/x.json', { leak: KEY.slice(2) } as unknown as core.Evidence, [KEY], write)).toThrow('refusing to write the evidence: it would contain a secret');
    expect(write).toHaveBeenCalledTimes(1);
  });
  test('units per direction come from the route and the config', () => {
    const out = unitsFor(TESTNET, ROUTE as any, 'out');
    expect(out).toEqual({ source: { symbol: USDT.symbol, decimals: ROUTE.localDecimals }, dest: { symbol: `${USDT.symbol} on Sepolia`, decimals: ROUTE.evmDecimals },
      sourceGas: { symbol: 'PDEX', decimals: TESTNET.assets.PDEX.decimals }, destGas: { symbol: 'ETH', decimals: SEPOLIA.nativeCurrency.decimals } });
    expect(unitsFor(TESTNET, ROUTE as any, 'in')).toEqual({ source: out.dest, dest: out.source, sourceGas: out.destGas, destGas: out.sourceGas });
  });
});

describe('S7 review fixes (script)', () => {
  test('L5: bounded resolves, or rejects with a clear message and clears its timer', async () => {
    await expect(bounded(Promise.resolve(7), 1000, 'a read')).resolves.toBe(7);
    await expect(bounded(new Promise(() => {}), 5, 'the receipt read')).rejects.toThrow('the receipt read did not answer within 0.005 s');
    await expect(bounded(Promise.reject(new Error('real')), 1000, 'a read')).rejects.toThrow('real');
  });
  test('L5: a hung receipt or balance read is logged and tried again until the deadline', async () => {
    const c = clock(), log = vi.fn();
    const hang = () => new Promise<never>(() => {});
    const w = await watchDelivery({ ...c, log, deadline: c.now() + 30_000, pollMs: 15_000, readMs: 5, before: 0n, confirmed: hang, balance: hang });
    expect(w).toEqual({ arrivedAt: null, confirmedAt: null });
    expect(log.mock.calls.map((x) => x[0]).some((l) => /delivery receipt not readable yet \(.*did not answer within 0.005 s\)/.test(l))).toBe(true);
    expect(log.mock.calls.map((x) => x[0]).some((l) => /receiving balance not readable \(.*did not answer/.test(l))).toBe(true);
  });
  test('L5: a hung Polkadex source read does not hold the outbound leg past its watch time', async () => {
    const w = world();
    w.chain.source.mockImplementation(() => new Promise(() => {}));
    const r = await outboundLeg(w.ctx, opts({ send: true, watchMs: 45_000, readMs: 5 }));
    expect(r.error).toBe('the send is pending on Polkadex');
    expect(w.chain.source).toHaveBeenCalledTimes(3);
    expect(w.log.mock.calls.map((x) => x[0]).some((l) => /did not answer within 0.005 s; trying again/.test(l))).toBe(true);
    expect(r.references.send).toBe('0xph');
  });
  test('L5: a hung Sepolia receipt read counts as not mined yet', async () => {
    const c = clock();
    const evm = { rpc: vi.fn(() => new Promise<never>(() => {})) };
    await expect(untilMined(evm, '0xa', { ...c, deadline: c.now() + 30_000, pollMs: 15_000, readMs: 5 })).rejects.toThrow('the token permission 0xa was not in a block within the watch time');
  });
  test('M1: submitAndWait hands the transaction hash out the moment it is known', async () => {
    const onHash = vi.fn();
    const chain = { send: vi.fn((_p: unknown, _c: string, _a: unknown, h: any) => { setTimeout(() => { h.onTxHash('0xh'); expect(onHash).toHaveBeenCalledWith('0xh'); h.emit({ type: 'finalized', outcome: { ok: true } }); }, 0); return { cancelWatch() {} }; }) };
    const r = await submitAndWait(chain, {}, '0xc', { address: 'a', signer: {} }, { timeoutMs: 1000, now: () => 1, onHash });
    expect(r.hash).toBe('0xh');
    expect(onHash).toHaveBeenCalledTimes(1);
  });
  test('M1: outbound logs and checkpoints the Polkadex hash and the delivery reference before the watch', async () => {
    const w = world(), seen: any[] = [];
    const checkpoint = (rec: core.LegRecord) => seen.push({ send: rec.references.send, commitment: rec.references.commitment, outcome: rec.outcome,
      sourceCalls: w.chain.source.mock.calls.length, receiptReads: w.evm.delivered.mock.calls.length });
    const r = await outboundLeg(w.ctx, opts({ send: true, checkpoint }));
    expect(r.outcome).toBe('delivered');
    expect(seen[0]).toMatchObject({ send: '0xph', commitment: null, outcome: 'notObserved', sourceCalls: 0, receiptReads: 0 });
    expect(seen.some((x) => x.commitment === C && x.receiptReads === 0)).toBe(true);
    const lines = w.log.mock.calls.map((x) => x[0]);
    expect(lines).toContain('run 1 out: Polkadex transaction 0xph');
    expect(lines.indexOf('run 1 out: Polkadex transaction 0xph')).toBeLessThan(lines.findIndex((l) => l.includes('delivery reference')));
  });
  test('M1: a dry run checkpoints nothing', async () => {
    const checkpoint = vi.fn();
    await outboundLeg(world().ctx, opts({ checkpoint }));
    await inboundLeg(world({ sepToken: 5n * U }).ctx, opts({ text: '1', checkpoint }));
    expect(checkpoint).not.toHaveBeenCalled();
  });
  test('M1: inbound logs and checkpoints each Sepolia hash the moment it is returned', async () => {
    const w = world({ sepToken: 5n * U, feeIn: U }), seen: any[] = [];
    const checkpoint = (rec: core.LegRecord) => seen.push({ approvals: [...rec.references.approvals], send: rec.references.send,
      quotes: w.evm.quote.mock.calls.length, sentReads: w.evm.sent.mock.calls.length });
    const r = await inboundLeg(w.ctx, opts({ text: '1', send: true, checkpoint }));
    expect(r.outcome).toBe('delivered');
    expect(seen[0]).toEqual({ approvals: ['0xa0'], send: null, quotes: 1, sentReads: 0 });
    expect(seen.some((x) => x.send === '0xes' && x.approvals[0] === '0xa0' && x.sentReads === 0)).toBe(true);
    const lines = w.log.mock.calls.map((x) => x[0]);
    expect(lines).toContain('run 1 in: token permission transaction 0xa0');
    expect(lines).toContain('run 1 in: Sepolia transaction 0xes');
  });
  test('L7: the ETH check uses the cost the signer will demand, not a smaller estimate', async () => {
    // gas fee 21000 gwei: x1.2 = 25200 gwei would pass 30000, the signer's 25% on gas and on price (32813 gwei) would not.
    const tight = world({ sepToken: 5n * U, allowance: 100n * U, eth: 30_000n * 10n ** 9n });
    const r = await inboundLeg(tight.ctx, opts({ text: '1', send: true }));
    expect(r.outcome).toBe('refused');
    expect(r.refused[0]).toMatch(/^not enough ETH for gas and the delivery fee: 0\.0000328125 ETH \(gas at the signer's 25% headroom\)/);
    expect(tight.evm.send).not.toHaveBeenCalled();
    const enough = world({ sepToken: 5n * U, allowance: 100n * U, eth: 33_000n * 10n ** 9n });
    expect((await inboundLeg(enough.ctx, opts({ text: '1' }))).refused).toEqual([]);
  });
  test('L1: the connected chain must be the testnet genesis', () => {
    const api = (g: string) => ({ genesisHash: { toHex: () => g } });
    expect(() => assertTestnetChain(api(TESTNET.genesisHash!), TESTNET)).not.toThrow();
    expect(() => assertTestnetChain(api('0x01'), TESTNET)).toThrow(/^connected to a chain with genesis 0x01 but the testnet genesis is /);
    expect(() => assertTestnetChain(api(TESTNET.genesisHash!), { ...TESTNET, isTestnet: false })).toThrow('this script runs on the testnet only');
  });
  test('M1: atomicWrite writes a temp file then renames it; a failed write leaves the old file whole', () => {
    const dir = mkdtempSync(join(tmpdir(), 's7a-')), f = join(dir, 'e.json');
    try {
      atomicWrite(f, 'one\n');
      atomicWrite(f, 'two\n');
      expect(readFileSync(f, 'utf8')).toBe('two\n');
      expect(readdirSync(dir)).toEqual(['e.json']);
      expect(statSync(f).mode & 0o777).toBe(0o600);
      const fs = { writeFileSync: vi.fn(() => { throw new Error('disk full'); }), renameSync: vi.fn() };
      expect(() => atomicWrite(f, 'three', fs)).toThrow('disk full');
      expect(fs.renameSync).not.toHaveBeenCalled();
      expect(readFileSync(f, 'utf8')).toBe('two\n');
      writeEvidence(f, { kind: 'x' } as unknown as core.Evidence, []);
      expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({ kind: 'x' });
    } finally { rmSync(dir, { recursive: true }); }
  });
  test('M1: a checkpoint from inside a leg is saved after the finished legs, and the finished leg replaces it', async () => {
    const rec = (d: 'out' | 'in', outcome: string) => ({ direction: d, run: 1, outcome }) as unknown as core.LegRecord;
    const partialOut = rec('out', 'notObserved'), partialIn = rec('in', 'notObserved');
    const snaps: string[][] = [];
    const save = (l: core.LegRecord[]) => { snaps.push(l.map((x) => `${x.direction}:${x.outcome}`)); };
    const out = async (_c: unknown, o: any) => { o.checkpoint(partialOut); return rec('out', 'delivered'); };
    const inn = async (_c: unknown, o: any) => { o.checkpoint(partialIn); return rec('in', 'delivered'); };
    await runLegs({ log: vi.fn() } as any, { directions: ['out', 'in'], runs: 1, send: true, amount: { out: '2', in: '1' }, watchMinutes: 5 }, { save, legs: { out, in: inn } as any });
    expect(snaps).toEqual([
      ['out:notObserved'], ['out:delivered'], ['out:delivered', 'in:notObserved'], ['out:delivered', 'in:delivered'],
    ]);
  });
});

describe('ready for the CEO run (#104, #168): input', () => {
  class LineTty extends FakeTty {
    resumed = 0;
    paused = 0;
    override resume() { this.resumed++; }
    override pause() { this.paused++; }
  }
  test('the typed confirmation is one visible line from a terminal, read after the hidden prompt paused the input', async () => {
    await expect(readLine('Q: ', { input: { isTTY: false }, output: sink() })).rejects.toThrow('run this in a terminal: a live run needs the typed confirmation');
    const input = new LineTty(), output = sink();
    const p = readLine('Type SEND 3 tUSDT: ', { input, output });
    expect(input.resumed).toBe(1);
    input.emit('data', ' SEND 3 ');
    input.emit('data', Buffer.from('tUSDT\nrest'));
    expect(await p).toBe('SEND 3 tUSDT');
    expect(output.written).toEqual(['Type SEND 3 tUSDT: ']);
    expect(input.paused).toBe(1);
    expect(input.listenerCount('data')).toBe(0);
    const d = new LineTty();
    const pd = readLine('Q: ', { input: d, output: sink() });
    d.emit('data', 'no\u0004');
    expect(await pd).toBe('no');
  });
  test('secrets: from the two environment variables when set, removed from the environment at once; otherwise the hidden prompt', async () => {
    const env: Record<string, string | undefined> = { POLKAPOOL_RT_POLKADEX_SECRET: ' word list here ', POLKAPOOL_RT_SEPOLIA_KEY: KEY, OTHER: 'x' };
    const ask = vi.fn(async (_q: string) => 'asked');
    expect(await readSecrets(env, ask)).toEqual({ polkadex: 'word list here', sepolia: KEY, keys: 'environment' });
    expect(ask).not.toHaveBeenCalled();
    expect(env).toEqual({ OTHER: 'x' });
    const none: Record<string, string | undefined> = { POLKAPOOL_RT_SEPOLIA_KEY: '   ' };
    expect(await readSecrets(none, ask)).toEqual({ polkadex: 'asked', sepolia: 'asked', keys: 'prompt' });
    expect(none).toEqual({});
    expect(ask.mock.calls.map((c) => c[0])).toEqual(['Polkadex throwaway account secret (mnemonic or URI, hidden): ', 'Sepolia throwaway private key (hidden): ']);
    expect((await readSecrets({ POLKAPOOL_RT_SEPOLIA_KEY: KEY }, async () => ' typed ')).keys).toBe('environment and prompt');
  });
});

describe('ready for the CEO run (#104, #168): checks before any leg', () => {
  test('the configured host and token contracts must have code on Sepolia', async () => {
    const rpc = vi.fn(async (_m: string, p: unknown[]) => (p[0] === SEPOLIA.tokens.PDEX ? '0x' : '0x6080'));
    const r = await contractCheck({ rpc }, SEPOLIA);
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(['eth_getCode', 'eth_getCode', 'eth_getCode']);
    expect(r.lines).toEqual([`Sepolia host ${SEPOLIA.host.toLowerCase()}: contract code present`, `Sepolia tUSDT token contract ${SEPOLIA.tokens.USDT}: contract code present`]);
    expect(r.problems).toEqual([`no contract code at the configured Sepolia PDEX token contract ${SEPOLIA.tokens.PDEX}`]);
  });
  const FILE = readFileSync(new URL('../fixtures/status-testnet-seq1.json', import.meta.url), 'utf8');
  test('the signed status file is read as the app reads it; the testnet file of today has moves off', async () => {
    const verify = await statusVerifier();
    const urls: string[] = [];
    const state = await readStatus(TESTNET, { fetchText: async (u) => { urls.push(u); return FILE; }, verify, nowS: 1_796_000_000 });
    expect(urls).toEqual([TESTNET.status.url]);
    expect(state).toMatchObject({ kind: 'verified', body: { seq: 1, mode: 'maintenance', off: ['moveIn', 'moveOut', 'routeBuy', 'routeSell'] } });
    expect(statusView(state, ['out', 'in'])).toEqual({
      line: 'status file: sequence 1, mode maintenance, switched off: moveIn, moveOut, routeBuy, routeSell',
      refusals: ['the signed status file (sequence 1, mode maintenance) has moveOut off, so the app would not start a move out',
        'the signed status file (sequence 1, mode maintenance) has moveIn off, so the app would not start a move in'],
    });
    const forged = JSON.parse(FILE);
    forged.sigs = forged.sigs.map((x: { key: string; sig: string }) => ({ ...x, sig: `0x${'11'.repeat(64)}` }));
    expect(await readStatus(TESTNET, { fetchText: async () => JSON.stringify(forged), verify, nowS: 1_796_000_000 })).toEqual({ kind: 'unverified', reason: 'sig' });
    expect(await readStatus(TESTNET, { fetchText: async () => { throw new Error('offline'); }, verify, nowS: 1 })).toEqual({ kind: 'unverified', reason: 'unreachable' });
    expect(await readStatus(TESTNET, { fetchText: async () => '<html>', verify, nowS: 1 })).toEqual({ kind: 'unverified', reason: 'unreachable' });
  });
  // Issue #204: the script holds the file to the build's minimum sequence, as the app does (DECISIONS 264), on the first read too.
  test('a file below the build\'s minimum sequence is a rollback, said in plain words; at the minimum it passes', async () => {
    const verify = await statusVerifier();
    build.minSeq = 2;
    const stale = await readStatus(TESTNET, { fetchText: async () => FILE, verify, nowS: 1_796_000_000 });
    expect(stale).toEqual({ kind: 'unverified', reason: 'rollback', detail: 'sequence 1 is below this build\'s minimum sequence 2' });
    expect(statusView(stale, ['out'])).toEqual({
      line: 'status file: not verified (rollback: sequence 1 is below this build\'s minimum sequence 2); the app keeps new moves off',
      refusals: ['the signed status file is not verified (rollback: sequence 1 is below this build\'s minimum sequence 2), so the app would not start a move out'],
    });
    build.minSeq = 1;
    expect(await readStatus(TESTNET, { fetchText: async () => FILE, verify, nowS: 1_796_000_000 })).toMatchObject({ kind: 'verified', body: { seq: 1 } });
  });
  // Review of #204 (DECISIONS 288): only a correctly signed file raises the run's floor, as in the app (judgeStatus), and a
  // signed file refused for its date or its message key raises it too. The files are signed with throwaway test keys by
  // the release tooling's own signing code (as e2e/support/status.ts does), and read through the real signature verifier.
  describe('statusReader: only correctly signed files raise the run\'s floor', () => {
    const NOW = 1_800_000_000;
    const pairs = [generateKeyPair(null), generateKeyPair(null), generateKeyPair(null)];
    const NET = { ...TESTNET, status: { ...TESTNET.status, minSeq: 0,
      publicKeys: pairs.map((p) => p.publicKey) as unknown as readonly [`0x${string}`, `0x${string}`, `0x${string}`] } };
    const signedFile = (o: { seq: number; issuedAt?: number; messageKey?: string | null }) => {
      const body = JSON.stringify({ v: 1, network: NET.id, seq: o.seq, issuedAt: o.issuedAt ?? NOW - 60, mode: 'normal', off: [], messageKey: o.messageKey ?? null });
      const sigs = pairs.slice(0, 2).map((p) => {
        const k = loadPrivateKey(p.pem, null);
        if (!k.ok) throw new Error(k.error);
        const s = signBody(body, k.value);
        return { key: s.key, sig: s.sig };
      });
      return JSON.stringify({ body, sigs });
    };
    const reader = async (files: string[]) => {
      let i = 0;
      return statusReader(NET, { fetchText: async () => files[i++]!, verify: await statusVerifier(), now: () => NOW * 1000 });
    };
    test.each([
      ['dated ahead', { issuedAt: NOW + 600 }, 'future'],
      ['with a message key this build does not know', { messageKey: 'status.message.unknownToThisBuild' }, 'schema'],
    ] as const)('a correctly signed file %s is refused yet raises the floor: a valid file at a lower sequence after it is a rollback', async (_name, o, reason) => {
      const r = await reader([signedFile({ seq: 5, ...o }), signedFile({ seq: 4 })]);
      expect(await r.read()).toEqual({ kind: 'unverified', reason });
      expect(r.floor()).toMatchObject({ seq: 5 });
      expect(await r.read()).toEqual({ kind: 'unverified', reason: 'rollback', detail: 'sequence 4 is lower than sequence 5 read earlier in this run' });
    });
    test('a badly signed file is refused and raises nothing: a valid file at a lower sequence after it is accepted', async () => {
      const forged = JSON.parse(signedFile({ seq: 9 }));
      forged.sigs = forged.sigs.map((x: { key: string; sig: string }) => ({ ...x, sig: `0x${'11'.repeat(64)}` }));
      const r = await reader([JSON.stringify(forged), signedFile({ seq: 2 })]);
      expect(await r.read()).toEqual({ kind: 'unverified', reason: 'sig' });
      expect(r.floor()).toBeNull();
      expect(await r.read()).toMatchObject({ kind: 'verified', body: { seq: 2 } });
      expect(r.floor()).toMatchObject({ seq: 2 });
    });
  });
  test('statusView: an open file refuses nothing; an unverified one refuses every move', () => {
    const body = { v: 1, network: 'polkadex-testnet', seq: 4, issuedAt: 1, mode: 'normal', off: [], messageKey: null } as any;
    expect(statusView({ kind: 'verified', body }, ['out', 'in'])).toEqual({ line: 'status file: sequence 4, mode normal, switched off: nothing', refusals: [] });
    expect(statusView({ kind: 'verified', body: { ...body, mode: 'maintenance', off: ['moveOut'] } }, ['in']).refusals).toEqual([]);
    expect(statusView({ kind: 'unverified', reason: 'unreachable' }, ['out'])).toEqual({
      line: 'status file: not verified (unreachable); the app keeps new moves off',
      refusals: ['the signed status file is not verified (unreachable), so the app would not start a move out'],
    });
  });
  test('boundedReader: every read of a history has a time limit, answers pass through', async () => {
    vi.useFakeTimers();
    try {
      const r = boundedReader({ fast: async (x: number) => x + 1, never: () => new Promise(() => {}) }, 5000, 'Polkadex history');
      expect(await r.fast(1)).toBe(2);
      const p = r.never();
      const seen = p.catch((e: Error) => e);
      await vi.advanceTimersByTimeAsync(5000);
      const e = await seen;
      expect(e).toMatchObject({ name: 'Timeout', message: 'the Polkadex history read (never) did not answer within 5 s' });
    } finally { vi.useRealTimers(); }
  });
});

describe('ready for the CEO run (#104, #168): the relayer check readers', () => {
  const ev = (section: string, method: string, data: unknown[]) => ({ event: { section, method, data } });
  const codec = (hex: string) => ({ toHex: () => hex });
  const api = (records: unknown[]) => ({
    query: { ismp: { nonce: { key: () => '0xnonce' } }, timestamp: { now: { key: () => '0xnow' } }, system: { events: { key: () => '0xevents' } } },
    registry: { createType: vi.fn((type: string, raw: string) => { expect(type).toBe('Vec<FrameSystemEventRecord>'); expect(raw).toBe('0xev'); return records; }) },
  });
  test('Polkadex: final head, blocks, Ismp.Nonce, the time, Request events, the ISMP receipt and the relayer, over raw JSON-RPC at a block', async () => {
    const C1 = `0x${'C1'.repeat(32)}`, C2 = `0x${'c2'.repeat(32)}`;
    const records = [
      ev('ismp', 'Request', [{ isEvm: true, asEvm: { toString: () => '11155111' } }, {}, { toString: () => '7' }, codec(C1)]),
      ev('ismp', 'Request', [{ isEvm: false }, {}, { toString: () => '8' }, codec(C2)]),
      ev('hyperFungibleToken', 'TokenReceived', []),
      ev('ismp', 'PostRequestHandled', [{ commitment: codec(C1), relayer: codec('0xRELAY') }]),
    ];
    const calls: [string, unknown[]][] = [];
    const rpc = vi.fn(async (m: string, p: unknown[] = []) => {
      calls.push([m, p]);
      if (m === 'chain_getFinalizedHead') return '0xfin';
      if (m === 'chain_getHeader') return { number: '0x64' };
      if (m === 'chain_getBlockHash') return p[0] === 5 ? null : `0xh${p[0]}`;
      if (m === 'state_getStorage') return p[0] === '0xnonce' ? '0x0900000000000000' : p[0] === '0xnow' ? '0x10a5d4e8' + '00000000' : p[1] === '0xempty' ? null : '0xev';
      if (m === 'childstate_getStorage') return p[2] === '0xyes' ? '0x01' : p[2] === '0xblank' ? '0x' : null;
      throw new Error(m);
    });
    const px = polkadexHistory(rpc, api(records));
    expect(await px.finalized()).toEqual({ number: 100, hash: '0xfin' });
    expect(await px.block(4)).toEqual({ number: 4, hash: '0xh4' });
    await expect(px.block(5)).rejects.toThrow('the Polkadex node has no block 5');
    const b = { number: 4, hash: '0xh4' };
    expect(await px.nonce(b)).toBe(9n);
    expect(await px.time(b)).toBe(0xe8d4a510);
    expect(await px.requests(b)).toEqual([{ destEvm: 11155111, nonce: 7n, commitment: C1.toLowerCase() }, { destEvm: null, nonce: 8n, commitment: C2 }]);
    expect(await px.requests({ number: 1, hash: '0xempty' })).toEqual([]);
    expect(await px.received({ number: 1, hash: '0xyes' }, C1)).toBe(true);
    expect(await px.received({ number: 1, hash: '0xblank' }, C1)).toBe(false);
    expect(await px.received({ number: 1, hash: '0xno' }, C1)).toBe(false);
    expect(calls.find(([m]) => m === 'childstate_getStorage')![1]).toEqual(['0x3a6368696c645f73746f726167653a64656661756c743a49534d507632', `0x526571756573745265636569707473${C1.slice(2)}`, '0xyes']);
    expect(await px.relayerOf(b, C1)).toBe('0xrelay');
    expect(await px.relayerOf(b, C2)).toBeNull();
    expect(calls.find(([m]) => m === 'state_getStorage')![1]).toEqual(['0xnonce', '0xh4']);
  });
  test('Sepolia: the head, block times, Sent logs to Polkadex only, the host receipt and logs, the sender', async () => {
    const w = (v: bigint | number) => BigInt(v).toString(16).padStart(64, '0');
    const str = (t: string) => w(t.length) + Buffer.from(t, 'ascii').toString('hex').padEnd(64, '0');
    const data = (dest: string, cm: string) => `0x${w(0xab)}${w(160)}${w(192)}${w(5)}${cm.slice(2)}${w(0)}${str(dest)}`;
    const calls: [string, unknown[]][] = [];
    const evm = {
      rpc: vi.fn(async (m: string, p: unknown[]) => {
        calls.push([m, p]);
        if (m === 'eth_getBlockByNumber') return p[0] === 'latest' ? { number: '0x10', timestamp: '0x5' } : { number: p[0], timestamp: '0x6' };
        if (m === 'eth_getLogs') {
          const f = p[0] as any;
          if (f.address === SEPOLIA.host) return [{ blockNumber: '0x9', transactionHash: '0xd1' }];
          return [{ blockNumber: '0x7', transactionHash: '0xs1', data: data(SEPOLIA.stateMachine, C) }, { blockNumber: '0x8', transactionHash: '0xs2', data: data('EVM-1', C) },
            ...(f.fromBlock === '0x15' ? [{ blockNumber: '0x15', transactionHash: '0xs3', data: '0x12' }] : [])];
        }
        if (m === 'eth_getTransactionByHash') return p[0] === '0xd1' ? { from: '0xABCD' } : null;
        throw new Error(m);
      }),
      delivered: vi.fn(async (x: string) => x === C),
    };
    const sep = sepoliaHistory(evm, SEPOLIA);
    expect(await sep.head()).toEqual({ number: 16, time: 5000 });
    expect(await sep.time(12)).toBe(6000);
    expect(calls.at(-1)).toEqual(['eth_getBlockByNumber', ['0xc', false]]);
    expect(await sep.sent(1, 20)).toEqual([{ block: 7, tx: '0xs1', commitment: C }]);
    expect(calls.at(-1)![1]).toEqual([{ address: [SEPOLIA.tokens.USDT, SEPOLIA.tokens.PDEX], topics: [SENT_TOPIC], fromBlock: '0x1', toBlock: '0x14' }]);
    // A Sent log that cannot be decoded is a problem, never a message left out (#157).
    expect(await sep.sent(21, 22).then(() => 'read', (e: Error) => e.message)).toBe('the Sent log in Sepolia transaction 0xs3 could not be decoded');
    expect(await sep.delivered(C)).toBe(true);
    expect(await sep.handled(C.toUpperCase().replace('0X', '0x'), 2, 3)).toEqual([{ block: 9, tx: '0xd1' }]);
    expect(calls.at(-1)![1]).toEqual([{ address: SEPOLIA.host, topics: [null, C], fromBlock: '0x2', toBlock: '0x3' }]);
    expect(await sep.sender('0xd1')).toBe('0xabcd');
    expect(await sep.sender('0xnone')).toBeNull();
  });
  test('relayerCheck: both directions always; only the directions being run can refuse', async () => {
    const px = {
      finalized: async () => ({ number: 10, hash: 'h10' }), block: async (n: number) => ({ number: n, hash: `h${n}` }),
      nonce: async (b: { number: number }) => (b.number >= 5 ? 1n : 0n), time: async (b: { number: number }) => b.number * 1000,
      requests: async () => [{ destEvm: SEPOLIA.chainId, nonce: 0n, commitment: C }], received: async () => false, relayerOf: async () => null,
    };
    const sep = { head: async () => ({ number: 100, time: 100_000 }), time: async (n: number) => n * 1000, sent: async () => [], delivered: async () => true, handled: async () => [], sender: async () => null };
    const r = await relayerCheck(px, sep, { directions: ['out'], hours: 1, maxAgeHours: 24, polkadexBlockMs: 12_000, chainId: SEPOLIA.chainId, now: () => 200_000 });
    expect(r.reports.map((x) => x.direction)).toEqual(['out', 'in']);
    expect(r.lines[0]).toBe('Relayer check (#168), read only, from final chain data:');
    expect(r.lines).toContain('  RUNNING: the relayer delivered in this direction within the last 24 h');
    expect(r.lines).toContain('  NOT OBSERVED: no delivery seen in the window; try --relayer-hours with a larger number');
    expect(r.refusals).toEqual([]);
    const both = await relayerCheck(px, sep, { directions: ['out', 'in'], hours: 1, maxAgeHours: 24, polkadexBlockMs: 12_000, chainId: SEPOLIA.chainId, now: () => 200_000 });
    expect(both.refusals).toEqual(['the relayer check for in (Sepolia to Polkadex) is NOT OBSERVED']);
    // The out delivery was sent at 5 s; 25 hours later it is too old for RUNNING with the default maximum age, not with 48 h.
    const later = () => 25 * 3_600_000;
    const stale = await relayerCheck(px, sep, { directions: ['out'], hours: 1, maxAgeHours: 24, polkadexBlockMs: 12_000, chainId: SEPOLIA.chainId, now: later });
    expect(stale.refusals).toEqual(['the relayer check for out (Polkadex to Sepolia) is NOT OBSERVED']);
    expect(stale.lines).toContain('  NOT OBSERVED: the last delivery seen is older than 24 h (--relayer-max-age-hours); the relayer may be stopped');
    expect((await relayerCheck(px, sep, { directions: ['out'], hours: 1, maxAgeHours: 48, polkadexBlockMs: 12_000, chainId: SEPOLIA.chainId, now: later })).refusals).toEqual([]);
  });
  test('relayerCheck: the two directions are read at the same time, in the widest log range the gateway serves (#157)', async () => {
    const px = {
      finalized: async () => ({ number: 10, hash: 'h10' }), block: async (n: number) => ({ number: n, hash: `h${n}` }),
      nonce: async (b: { number: number }) => (b.number >= 5 ? 1n : 0n), time: async (b: { number: number }) => b.number * 1000,
      requests: async () => [{ destEvm: SEPOLIA.chainId, nonce: 0n, commitment: C }], received: async () => false, relayerOf: async () => null,
    };
    const order: string[] = [];
    let release = () => {};
    const gate = new Promise<void>((go) => { release = go; });
    const spans: number[] = [];
    const sep = {
      head: async () => ({ number: 5_000, time: 100_000 }), time: async (n: number) => n * 1000, handled: async () => [], sender: async () => null,
      delivered: async () => { order.push('out waits'); await gate; return true; },
      sent: async (from: number, to: number) => { spans.push(to - from + 1); order.push('in reads'); release(); return []; },
    };
    const run = relayerCheck(px, sep, { directions: ['out', 'in'], hours: 24, maxAgeHours: 24, polkadexBlockMs: 12_000, chainId: SEPOLIA.chainId, now: () => 200_000 });
    const done = await Promise.race([run, new Promise<null>((go) => setTimeout(() => go(null), 500))]);
    expect(done?.reports.map((x) => x.direction)).toEqual(['out', 'in']);
    expect(order).toContain('out waits');
    expect(Math.max(...spans)).toBe(1400);
  });
  test('relayerCheck: a rate limited log read waits (the given sleep) and is read again (#335)', async () => {
    const px = {
      finalized: async () => ({ number: 10, hash: 'h10' }), block: async (n: number) => ({ number: n, hash: `h${n}` }),
      nonce: async () => 0n, time: async (b: { number: number }) => b.number * 1000,
      requests: async () => [], received: async () => false, relayerOf: async () => null,
    };
    const sent = vi.fn().mockRejectedValueOnce(new Error('move.rpc', { cause: { status: 429 } })).mockResolvedValue([]);
    const sep = { head: async () => ({ number: 100, time: 100_000 }), time: async (n: number) => n * 1000, sent, delivered: async () => true, handled: async () => [], sender: async () => null };
    const sleep = vi.fn(async (_ms: number) => {});
    const o = { directions: ['in'] as const, hours: 1, maxAgeHours: 24, polkadexBlockMs: 12_000, chainId: SEPOLIA.chainId, now: () => 200_000, sleep };
    const r = await relayerCheck(px, sep, o);
    expect(r.reports[1]!.problem).toBeNull();
    expect(sleep.mock.calls).toEqual([[1000]]);
    expect(sent).toHaveBeenCalledTimes(2);
  });
  test('the public gateway\'s real refusal, through the daily transport: HTTP 200, -32602 with the range in `data`, halves the range (#335 review)', async () => {
    const asked: number[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
      const { id, method, params } = JSON.parse(init.body);
      if (method === 'eth_getBlockByNumber') return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id, result: { number: '0x7530', timestamp: '0x1' } }) };
      const span = Number(BigInt(params[0].toBlock) - BigInt(params[0].fromBlock)) + 1;
      asked.push(span);
      return { ok: true, status: 200, json: async () => (span > 1400
        ? { jsonrpc: '2.0', id, error: { code: -32602, message: 'invalid params', data: 'Block range too large: maximum 1400 blocks without an access key. Try [0xbc9519, 0xbc9a91], or use an access key for larger ranges.' } }
        : { jsonrpc: '2.0', id, result: [] }) };
    }));
    try {
      const sep = sepoliaHistory(new EvmBridge(SEPOLIA, publicRpc('https://rpc.example')), SEPOLIA);
      const px = { finalized: async () => ({ number: 10, hash: 'h10' }), block: async (n: number) => ({ number: n, hash: `h${n}` }), nonce: async () => 0n, time: async () => 0,
        requests: async () => [], received: async () => false, relayerOf: async () => null };
      const rep = await relayer.inboundReport(px, sep, { hours: 12, polkadexBlockMs: 12_000, chainId: SEPOLIA.chainId, chunk: 2000 });
      expect(rep.problem).toBeNull();
      expect(asked).toEqual([2000, 1000, 1000, 1000, 601]);
    } finally { vi.unstubAllGlobals(); }
  });
  test('relayerCheck: one scan deadline for both directions, the daily runner\'s 600 s kill less a margin; past it the rest is UNREADABLE with no more log reads', async () => {
    const C2 = `0x${'2'.repeat(64)}`;
    const px = {
      finalized: async () => ({ number: 10, hash: 'h10' }), block: async (n: number) => ({ number: n, hash: `h${n}` }),
      nonce: async (b: { number: number }) => (b.number >= 5 ? 1n : 0n), time: async () => 0,
      requests: async () => [{ destEvm: SEPOLIA.chainId, nonce: 0n, commitment: C2 }], received: async () => false, relayerOf: async () => null,
    };
    let t = 0;
    const handled = vi.fn(async () => { t += 100_000; return []; });
    const sent = vi.fn(async () => { await new Promise((go) => setTimeout(go, 20)); return []; });
    // Out's arrival search covers about 36,000 blocks (120 h back), 26 reads; at 100 s a read the shared 420 s budget ends it after 5.
    const sep = { head: async () => ({ number: 40_000, time: 120 * 3_600_000 }), time: async () => 0, sent, delivered: async () => true, handled, sender: async () => null };
    const r = await relayerCheck(px, sep, { directions: ['out', 'in'], hours: 24, maxAgeHours: 24, polkadexBlockMs: 12_000, chainId: SEPOLIA.chainId, now: () => t });
    expect(r.reports.map((x) => x.problem)).toEqual(['move.rpc', 'move.rpc']);
    expect(handled).toHaveBeenCalledTimes(5);
    expect(sent.mock.calls.length).toBeLessThanOrEqual(1); // one read of in was under way; none starts past the deadline
    expect(r.refusals).toEqual(['the relayer check for out (Polkadex to Sepolia) is UNREADABLE', 'the relayer check for in (Sepolia to Polkadex) is UNREADABLE']);
  });
});

describe('the Sepolia node\'s rate limit (issue #188)', () => {
  test('daily Sepolia reads are paced and a 429 goes straight to the daily runner for its one retry', async () => {
    const at: number[] = [];
    vi.stubGlobal('fetch', vi.fn(async () => { at.push(Date.now()); return { ok: false, status: 429, headers: new Headers() }; }));
    try {
      const { rpc, evm } = await realDeps().sepolia(SEPOLIA, 'https://rpc.example', true);
      vi.useFakeTimers();
      const requests = Promise.all([rpc('eth_getLogs', []), evm.rpc('eth_call', [])].map(p => p.catch((e: Error) => e.message)));
      await vi.advanceTimersByTimeAsync(5000);
      expect(await requests).toEqual(['move.rpc', 'move.rpc']);
      expect(at).toHaveLength(2);
      expect(at[1]! - at[0]!).toBeGreaterThanOrEqual(1000);
    } finally { vi.useRealTimers(); vi.unstubAllGlobals(); }
  });

  test('daily transport refuses writes and unknown methods before contacting Sepolia', async () => {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ id: 1, result: '0x' }) }));
    vi.stubGlobal('fetch', fetch);
    try {
      const { rpc } = await realDeps().sepolia(SEPOLIA, 'https://rpc.example', true);
      for (const method of ['eth_sendRawTransaction', 'eth_sendTransaction', 'unknown']) {
        await expect(rpc(method, [])).rejects.toThrow('read-only');
      }
      expect(fetch).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  test('the script\'s Sepolia client tries an HTTP 429 again after 1, 2, 4 and 8 s, then fails with move.rpc', async () => {
    const at: number[] = [];
    vi.stubGlobal('fetch', vi.fn(async () => { at.push(Date.now()); return { ok: false, status: 429, headers: new Headers() }; }));
    try {
      const { rpc } = await realDeps().sepolia(SEPOLIA, 'https://rpc.example');
      vi.useFakeTimers();
      const seen = rpc('eth_getLogs', []).catch((e: Error) => e);
      await vi.advanceTimersByTimeAsync(15_000);
      const e = await seen;
      expect(at.slice(1).map((t, i) => t - at[i]!)).toEqual([1000, 2000, 4000, 8000]);
      expect(e).toMatchObject({ message: 'move.rpc' });
    } finally { vi.useRealTimers(); vi.unstubAllGlobals(); }
  });
  test('the script prints one line for each wait, naming the method and the seconds and never the node\'s address (review of #190, Low)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 429, headers: new Headers() })));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const { rpc } = await realDeps().sepolia(SEPOLIA, 'https://rpc.example/v3/secret-key');
      vi.useFakeTimers();
      const seen = rpc('eth_getLogs', []).catch((e: Error) => e);
      await vi.advanceTimersByTimeAsync(15_000);
      await seen;
      expect(log.mock.calls.map((c) => c[0])).toEqual([1, 2, 4, 8].map((s, i) =>
        `The Sepolia node is rate limiting (HTTP 429): waiting ${s} s before trying eth_getLogs again (try ${i + 2} of 5).`));
    } finally { log.mockRestore(); vi.useRealTimers(); vi.unstubAllGlobals(); }
  });
});

// main() end to end against fakes of every network, the prompts and the clock:
// each gate before a send is shown to stop the run (review of the round trip, High).
describe('main(): every gate before a send, end to end', () => {
  const C2 = `0x${'c2'.repeat(32)}`;
  const POLKADEX_SECRET = '//Alice//roundtrip'; // secret-scan: test-fixture (the public development key Alice, derived)
  const status = (o: { seq?: number; mode?: string; off?: string[]; issuedAt?: number } = {}) => JSON.stringify({
    body: JSON.stringify({ v: 1, network: 'polkadex-testnet', seq: o.seq ?? 2, issuedAt: o.issuedAt ?? 1, mode: o.mode ?? 'normal', off: o.off ?? [], messageKey: null }),
    sigs: TESTNET.status.publicKeys!.slice(0, 2).map((key) => ({ key, sig: `0x${'11'.repeat(64)}` })),
  });
  /** Both directions RUNNING, with deliveries a minute old; `outDelivered: false` leaves out NOT OBSERVED. */
  const histories = (now: () => number, o: { outDelivered?: boolean } = {}) => {
    const t0 = now();
    const close = vi.fn();
    const polkadex = {
      finalized: async () => ({ number: 10, hash: 'h10' }), block: async (n: number) => ({ number: n, hash: `h${n}` }),
      nonce: async (b: { number: number }) => (b.number >= 5 ? 1n : 0n), time: async (b: { number: number }) => t0 - (10 - b.number) * 12_000,
      requests: async () => [{ destEvm: SEPOLIA.chainId, nonce: 0n, commitment: C }],
      received: async (b: { number: number }, x: string) => x === C2 && b.number >= 7, relayerOf: async () => '0xrelay',
    };
    const sepolia = {
      head: async () => ({ number: 100, time: t0 }), time: async (n: number) => t0 - (100 - n) * 12_000,
      sent: async (from: number, to: number) => (90 >= from && 90 <= to ? [{ block: 90, tx: '0xs', commitment: C2 }] : []),
      delivered: async () => o.outDelivered ?? true, handled: async () => [{ block: 95, tx: '0xd' }], sender: async () => '0xrelay',
    };
    return { polkadex, sepolia, close };
  };
  function setup(o: { cap?: string | null; statuses?: string[]; typed?: string; outDelivered?: boolean; spec?: number; env?: Record<string, string> } = {}) {
    const w = world();
    const evmRpc = w.evm.rpc;
    const evm = Object.assign(w.evm, {
      identity: vi.fn(async () => {}),
      rpc: vi.fn(async (m: string, _p: unknown[]) => (m === 'eth_chainId' ? '0xaa36a7' : m === 'eth_getCode' ? '0x6080' : evmRpc(m))),
    });
    const session = Object.assign(w.session, { selfCheck: vi.fn(async () => []), close: vi.fn(async () => {}) });
    const api = {
      rpc: { system: { chain: async () => 'Polkadex Soak Testnet 3' } }, runtimeVersion: { specVersion: { toString: () => String(o.spec ?? 394) } },
      genesisHash: { toHex: () => TESTNET.genesisHash }, registry: {},
    };
    const statuses = o.statuses ?? [status()];
    const fetchStatus = vi.fn(async (url: string) => { expect(url).toBe(TESTNET.status.url); return statuses[Math.min(fetchStatus.mock.calls.length - 1, statuses.length - 1)]!; });
    const hist = histories(w.ctx.now, o.outDelivered === undefined ? {} : { outDelivered: o.outDelivered });
    const written: [string, string][] = [];
    const printed: string[] = [], errors: string[] = [];
    const deps = {
      env: { ...o.env } as Record<string, string | undefined>, cwd: '/evidence',
      print: (l: string) => { printed.push(l); }, printError: (l: string) => { errors.push(l); },
      askHidden: vi.fn(async (q: string) => (q.startsWith('Polkadex') ? POLKADEX_SECRET : KEY)),
      askLine: vi.fn(async () => o.typed ?? 'SEND 3 tUSDT'),
      now: w.ctx.now, sleep: w.ctx.sleep,
      liveCap: { perLeg: o.cap === undefined ? '5' : o.cap },
      keys: vi.fn(realKeys),
      readiness: vi.fn(async () => ({ ok: true, lines: ['READY at wss://user:pw@node.example/key'] })), // keyed-url: fixture
      connect: vi.fn(async () => ({ api, session })),
      sepolia: vi.fn(async () => ({ evm, rpc: evm.rpc })),
      histories: vi.fn(async () => hist),
      fetchStatus, statusVerifier: vi.fn(async () => () => true),
      write: vi.fn((f: string, t: string) => { written.push([f, t]); }),
      pollMs: 15_000, readMs: 60_000,
    };
    const run = async (argv: string[]) => {
      const code = await main(argv, deps as never);
      const last = written.at(-1);
      return { code, out: printed.join('\n'), err: errors.join('\n'), evidence: last ? JSON.parse(last[1]) : null };
    };
    return { w, deps, run, hist, session, evm, written };
  }
  /** Nothing was signed or sent on either network. */
  const nothingSent = (t: ReturnType<typeof setup>) => {
    expect(t.w.chain.send).not.toHaveBeenCalled();
    expect(t.evm.send).not.toHaveBeenCalled();
  };

  test('a live run with every check passing: secrets at the hidden prompt, typed confirmation, both legs sent and delivered, the status file read again before each send', async () => {
    const t = setup();
    const r = await t.run(['--send']);
    expect(r.err).toBe('');
    expect(r.code, r.out).toBe(0);
    expect(t.deps.askHidden.mock.calls.map((c) => c[0])).toEqual(['Polkadex throwaway account secret (mnemonic or URI, hidden): ', 'Sepolia throwaway private key (hidden): ']);
    expect(t.deps.askLine).toHaveBeenCalledWith('Type SEND 3 tUSDT to send, anything else to stop: ');
    expect(t.w.chain.send).toHaveBeenCalledTimes(1);
    expect(t.evm.send.mock.calls.map((c) => (c[1] as { data: string }).data)).toEqual(['0xapprove', '0xsend']);
    // Once before the checks, then just before each send: the out leg, the in leg's permission and the in leg's send.
    expect(t.deps.fetchStatus).toHaveBeenCalledTimes(4);
    expect(r.evidence).toMatchObject({ mode: 'send', ok: true, checks: { problems: [], live: { allowed: true, refusals: [] }, keys: 'prompt' } });
    expect(r.evidence.legs.map((l: core.LegRecord) => `${l.direction} ${l.outcome}`)).toEqual(['out delivered', 'in delivered']);
    expect(r.out).toContain('READY at wss://node.example');
    expect(r.out).not.toContain('user:pw');
    for (const [file, text] of t.written) {
      expect(file).toMatch(/^\/evidence\/bridge-roundtrip-.*\.json$/);
      expect(core.containsSecret(text, [POLKADEX_SECRET, KEY])).toBe(false);
    }
    expect(t.hist.close).toHaveBeenCalledTimes(1);
    expect(t.session.close).toHaveBeenCalledTimes(1);
  });

  test('a dry run with both addresses reads no secret, asks for no confirmation and reads the status file once', async () => {
    const t = setup();
    const keys = await realKeys();
    const addresses = ['--polkadex-address', keys.polkadex(POLKADEX_SECRET, TESTNET.ss58Prefix).address, '--sepolia-address', keys.sepolia(KEY).address];
    const r = await t.run([...addresses, '--direction', 'out']);
    expect(r.code, r.out).toBe(0);
    expect(t.deps.askHidden).not.toHaveBeenCalled();
    expect(t.deps.askLine).not.toHaveBeenCalled();
    expect(t.deps.fetchStatus).toHaveBeenCalledTimes(1);
    nothingSent(t);
    expect(r.evidence).toMatchObject({ mode: 'dryRun', ok: true, checks: { keys: 'none' } });
    expect(r.out).toContain('A live run (--send) would send the legs above after you type: SEND 2 tUSDT');
  });

  const daily = ['--checks-only', '--sepolia-rpc', 'https://sepolia.gateway.tenderly.co',
    '--relayer-hours', '336', '--relayer-max-age-hours', '336'];
  test('the daily dry run checks the route, signed status and both relayer directions without a wallet', async () => {
    const t = setup();
    const r = await t.run(daily);
    expect(r.code, r.err).toBe(0);
    expect(t.deps.keys).not.toHaveBeenCalled();
    expect(t.deps.askHidden).not.toHaveBeenCalled();
    expect(t.deps.askLine).not.toHaveBeenCalled();
    expect(t.deps.fetchStatus).toHaveBeenCalledOnce();
    expect(t.evm.checkRoute).toHaveBeenCalledWith(ROUTE);
    expect(r.out.match(/RUNNING: .*within the last 336 h/g)).toHaveLength(2);
    expect(t.session.balances).not.toHaveBeenCalled();
    expect(t.written).toHaveLength(0);
    expect(t.hist.close).toHaveBeenCalledOnce();
    expect(t.session.close).toHaveBeenCalledOnce();
    nothingSent(t);
  });

  test.each([['--send'], ['--direction', 'out']])('checks-only refuses %s before reading accounts or connecting', async (...flags) => {
    const t = setup();
    const r = await t.run([...daily, ...flags]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('--checks-only requires a dry run in both directions');
    expect(t.deps.keys).not.toHaveBeenCalled();
    expect(t.deps.connect).not.toHaveBeenCalled();
    nothingSent(t);
  });

  test.each([
    [{ statuses: ['{}'] }, /not verified/],
    [{ outDelivered: false }, /relayer check/],
    [{ spec: 395 }, /runtime/],
  ] as const)('daily checks fail closed on %j', async (o, why) => {
    const t = setup('statuses' in o ? { statuses: [...o.statuses] } : o);
    const r = await t.run(daily);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(why);
    nothingSent(t);
  });

  test('a failed route check fails the daily dry run even with contract code present', async () => {
    const t = setup();
    t.evm.checkRoute.mockRejectedValue(new Error('move.routeMismatch'));
    const r = await t.run(daily);
    expect(r.code).toBe(1);
    expect(r.out).toContain('move.routeMismatch');
    nothingSent(t);
  });

  test('gate 1, the live cap: none set, or an amount over it (the shipped 5 tUSDT per leg among them), stops --send before any secret, network or file', async () => {
    for (const [cap, argv, why] of [[null, ['--send'], 'refused: no live cap is set for this script yet (DECISIONS 274): a live run is refused until one is chosen'],
      ['1', ['--send', '--direction', 'out'], 'refused: the out amount 2 tUSDT is over the live cap of 1 tUSDT per leg'],
      [core.LIVE_CAP.perLeg, ['--send', '--direction', 'in', '--amount-in', '6'], 'refused: the in amount 6 tUSDT is over the live cap of 5 tUSDT per leg']] as const) {
      const t = setup({ cap });
      const r = await t.run([...argv]);
      expect(r.code).toBe(1);
      expect(r.err).toContain(why);
      expect(r.err).toContain('Nothing was read, signed or sent.');
      expect(t.deps.keys).not.toHaveBeenCalled();
      expect(t.deps.askHidden).not.toHaveBeenCalled();
      expect(t.deps.readiness).not.toHaveBeenCalled();
      expect(t.deps.connect).not.toHaveBeenCalled();
      expect(t.deps.write).not.toHaveBeenCalled();
      nothingSent(t);
    }
  });

  test('gate 2, the status file: a move it switches off is NOT SENT, with no confirmation asked and the refusal in the evidence', async () => {
    const t = setup({ statuses: [status({ mode: 'maintenance', off: ['moveOut'] })], typed: 'SEND 2 tUSDT' });
    const r = await t.run(['--send', '--direction', 'out']);
    expect(r.code).toBe(1);
    expect(r.out).toContain('NOT SENT: the signed status file (sequence 2, mode maintenance) has moveOut off, so the app would not start a move out');
    expect(t.deps.askLine).not.toHaveBeenCalled();
    nothingSent(t);
    expect(r.evidence).toMatchObject({ mode: 'send', ok: false, legs: [], checks: { problems: [], live: { allowed: false } } });
    expect(r.evidence.checks.live.refusals).toEqual(['the signed status file (sequence 2, mode maintenance) has moveOut off, so the app would not start a move out']);
  });

  test('gate 3, the relayer: not RUNNING for the direction being sent is NOT SENT, with no confirmation asked', async () => {
    const t = setup({ outDelivered: false, typed: 'SEND 2 tUSDT' });
    const r = await t.run(['--send', '--direction', 'out']);
    expect(r.code).toBe(1);
    expect(r.out).toContain('NOT SENT: the relayer check for out (Polkadex to Sepolia) is NOT OBSERVED');
    expect(t.deps.askLine).not.toHaveBeenCalled();
    nothingSent(t);
    expect(r.evidence.checks).toMatchObject({ problems: ['the relayer check for out (Polkadex to Sepolia) is NOT OBSERVED'], live: { allowed: false } });
  });

  test('gate 4, every check: any check problem (here runtime 395) is NOT SENT, with no confirmation asked', async () => {
    const t = setup({ spec: 395 });
    const r = await t.run(['--send']);
    expect(r.code).toBe(1);
    expect(r.out).toContain('NOT SENT: the runtime is 395, not 394; the script was reviewed for runtime 394');
    expect(t.deps.askLine).not.toHaveBeenCalled();
    nothingSent(t);
    expect(r.evidence).toMatchObject({ ok: false, legs: [], checks: { live: { allowed: false } } });
  });

  test('gate 5, the typed confirmation: anything but the exact words sends nothing', async () => {
    for (const typed of ['SEND 2 tUSDT', 'send 3 tusdt', '']) {
      const t = setup({ typed });
      const r = await t.run(['--send']);
      expect(r.code).toBe(1);
      expect(t.deps.askLine).toHaveBeenCalledTimes(1);
      expect(r.out).toContain('Not confirmed; nothing was sent.');
      nothingSent(t);
      expect(r.evidence).toMatchObject({ ok: false, legs: [], checks: { live: { allowed: true } } });
    }
  });

  test('the status file read again just before a send: a file that now refuses the move stops the run before that leg, recorded in the evidence', async () => {
    const off = status({ seq: 3, mode: 'maintenance', off: ['moveIn'] });
    const t = setup({ statuses: [status(), status(), off] });
    const r = await t.run(['--send']);
    expect(r.code).toBe(1);
    expect(t.w.chain.send).toHaveBeenCalledTimes(1);
    expect(t.evm.send).not.toHaveBeenCalled();
    expect(r.evidence.ok).toBe(false);
    const [out, inLeg] = r.evidence.legs as core.LegRecord[];
    expect(out!.outcome).toBe('delivered');
    expect(inLeg).toMatchObject({ direction: 'in', outcome: 'refused', references: { approvals: [], send: null } });
    expect(inLeg!.refused).toEqual(['the signed status file (sequence 3, mode maintenance) has moveIn off, so the app would not start a move in']);
    expect(inLeg!.notes).toContain(STATUS_AGAIN);
    expect(r.out).toContain('stopping: run 1 in is refused; nothing more is sent');
    // Read again after the token permission, just before the send itself: the permission was sent, the move is not.
    const late = setup({ statuses: [status(), status(), status(), off] });
    const rl = await late.run(['--send']);
    expect(rl.code).toBe(1);
    expect(late.evm.send.mock.calls.map((c) => (c[1] as { data: string }).data)).toEqual(['0xapprove']);
    expect(rl.evidence.legs[1]).toMatchObject({ outcome: 'refused', references: { approvals: [expect.stringMatching(/^0xa/)], send: null }, refused: [expect.stringContaining('has moveIn off')] });
  });

  test('the status file read again: unreachable, or a lower sequence than the first read (the app keeps its floor), refuses the move', async () => {
    for (const [again, reason] of [['<html>', 'not verified (unreachable)'], [status({ seq: 1 }), 'not verified (rollback: sequence 1 is lower than sequence 2 read earlier in this run)']] as const) {
      const t = setup({ statuses: [status(), again], typed: 'SEND 2 tUSDT' });
      const r = await t.run(['--send', '--direction', 'out']);
      expect(r.code).toBe(1);
      nothingSent(t);
      expect(r.evidence.legs).toHaveLength(1);
      expect(r.evidence.legs[0]).toMatchObject({ outcome: 'refused', refused: [`the signed status file is ${reason}, so the app would not start a move out`] });
    }
  });

  // Issue #204 (DECISIONS 288): one floor for the whole run, as the app keeps one (DECISIONS 264 and 266). The fixture wallets
  // are the public development key Alice and the EIP-155 example key; a refused leg makes no signing call on either network.
  describe('the status floor of one run (issue #204)', () => {
    const OUT_ONLY = ['--send', '--direction', 'out'];
    test('an initially stale file, below the build\'s minimum sequence, is NOT SENT, with no confirmation asked and no signing call', async () => {
      build.minSeq = 3;
      const t = setup({ statuses: [status({ seq: 2 })] });
      const r = await t.run(['--send']);
      expect(r.code).toBe(1);
      const why = 'the signed status file is not verified (rollback: sequence 2 is below this build\'s minimum sequence 3), so the app would not start a move';
      expect(r.out).toContain('status file: not verified (rollback: sequence 2 is below this build\'s minimum sequence 3); the app keeps new moves off');
      expect(r.out).toContain(`NOT SENT: ${why} out; ${why} in`);
      expect(t.deps.askLine).not.toHaveBeenCalled();
      expect(t.deps.fetchStatus).toHaveBeenCalledTimes(1);
      nothingSent(t);
      expect(r.evidence).toMatchObject({ mode: 'send', ok: false, legs: [], checks: { live: { allowed: false, refusals: [`${why} out`, `${why} in`] } } });
    });
    test('a later rollback, after the sequence advanced during the run, refuses that leg before any signing call', async () => {
      // Read first at 2, at 3 before the out leg (sent), then at 2 again before the in leg's token permission.
      const t = setup({ statuses: [status({ seq: 2 }), status({ seq: 3 }), status({ seq: 2 })] });
      const r = await t.run(['--send']);
      expect(r.code).toBe(1);
      expect(t.w.chain.send).toHaveBeenCalledTimes(1);
      expect(t.evm.send).not.toHaveBeenCalled();
      const [out, inLeg] = r.evidence.legs as core.LegRecord[];
      expect(out!.outcome).toBe('delivered');
      expect(inLeg).toMatchObject({ direction: 'in', outcome: 'refused', references: { approvals: [], send: null },
        refused: ['the signed status file is not verified (rollback: sequence 2 is lower than sequence 3 read earlier in this run), so the app would not start a move in'] });
      expect(inLeg!.notes).toContain(STATUS_AGAIN);
      expect(r.out).toContain('stopping: run 1 in is refused; nothing more is sent');
    });
    test('a later file at or above the minimum but below the highest sequence read is a rollback too', async () => {
      build.minSeq = 2;
      const t = setup({ statuses: [status({ seq: 4 }), status({ seq: 3 })], typed: 'SEND 2 tUSDT' });
      const r = await t.run(OUT_ONLY);
      expect(r.code).toBe(1);
      nothingSent(t);
      expect(r.evidence.legs[0]).toMatchObject({ outcome: 'refused',
        refused: ['the signed status file is not verified (rollback: sequence 3 is lower than sequence 4 read earlier in this run), so the app would not start a move out'] });
    });
    test('a same-sequence conflict, a different signed body at the sequence already read, refuses the leg before any signing call', async () => {
      const conflict = 'the signed status file is not verified (rollback: two different signed files carry sequence 2 in this run), so the app would not start a move out';
      // The first read and the read before the out leg carry sequence 2 with different bodies (issued at 1, then at 2).
      const t = setup({ statuses: [status({ seq: 2 }), status({ seq: 2, issuedAt: 2 })], typed: 'SEND 2 tUSDT' });
      const r = await t.run(OUT_ONLY);
      expect(r.code).toBe(1);
      nothingSent(t);
      expect(r.evidence.legs).toHaveLength(1);
      expect(r.evidence.legs[0]).toMatchObject({ outcome: 'refused', references: { send: null }, refused: [conflict] });
      // The body kept is the one at the highest sequence: 3 read before the out leg, a different 3 before the in leg.
      const later = setup({ statuses: [status({ seq: 2 }), status({ seq: 3 }), status({ seq: 3, mode: 'maintenance', off: ['moveOut'] })] });
      const rl = await later.run(['--send']);
      expect(rl.code).toBe(1);
      expect(later.w.chain.send).toHaveBeenCalledTimes(1);
      expect(later.evm.send).not.toHaveBeenCalled();
      expect(rl.evidence.legs[1]).toMatchObject({ direction: 'in', outcome: 'refused', references: { approvals: [], send: null },
        refused: [conflict.replace('sequence 2', 'sequence 3').replace('move out', 'move in')] });
    });
    test('an unchanged valid status at the build\'s minimum sequence, read before the checks and before every signing call, sends both legs', async () => {
      build.minSeq = 2;
      const t = setup({ statuses: [status({ seq: 2 })] });
      const r = await t.run(['--send']);
      expect(r.code, r.out).toBe(0);
      expect(t.deps.fetchStatus).toHaveBeenCalledTimes(4);
      expect(t.w.chain.send).toHaveBeenCalledTimes(1);
      expect(t.evm.send.mock.calls.map((c) => (c[1] as { data: string }).data)).toEqual(['0xapprove', '0xsend']);
      expect(r.evidence.legs.map((l: core.LegRecord) => `${l.direction} ${l.outcome}`)).toEqual(['out delivered', 'in delivered']);
    });
  });

  test('the secrets fall back to the two environment variables, which are removed from the environment at once', async () => {
    const t = setup({ env: { POLKAPOOL_RT_POLKADEX_SECRET: POLKADEX_SECRET, POLKAPOOL_RT_SEPOLIA_KEY: KEY }, typed: 'SEND 1 tUSDT' });
    const r = await t.run(['--send', '--direction', 'out', '--amount', '1']);
    expect(r.code, r.out).toBe(0);
    expect(t.deps.askHidden).not.toHaveBeenCalled();
    expect(t.deps.env).toEqual({});
    expect(r.evidence.checks.keys).toBe('environment');
  });
});
