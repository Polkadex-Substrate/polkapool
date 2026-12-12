// On-chain verification by hash (FR-H2), the submit hooks used for results
// (FR-S6), SwapExecuted path and fee events, and the ChainSession facade
// (the call that goes to the wallet must be the reviewed one, T9).

import { describe, expect, test, vi } from 'vitest';
import { apiBlockSource, verifyByHash, type BlockSource } from '../../src/chain/verifyTx.ts';
import { assetKindOf, readFeePaid, readSwapExecuted } from '../../src/chain/events.ts';
import { submit, type ResultLike } from '../../src/chain/submit.ts';
import { CallChangedError, createChainSession, browserSessionDeps, runtimeConstantProblems } from '../../src/chain/swapSession.ts';
import type { PolkadexClient } from '../../src/chain/client.ts';
import { TESTNET } from '../../src/config/networks.ts';
import type { SwapPlan } from '../../src/chain/swapTx.ts';

/** A registry with no transaction extensions: nothing for the FR-W5 signing check to refuse. */
const NO_EXTENSIONS = { metadata: { extrinsic: { transactionExtensions: [] } } };

const H = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
const TX = `0x${'cd'.repeat(32)}`;
const ev = (section: string, method: string, data: unknown[] = []) => ({ event: { section, method, data } });
const c = (v: unknown) => ({ toString: () => String(v), toHex: () => String(v) });

function source(o: { at?: number; best?: number; finalized?: number; failed?: boolean; noSuccess?: boolean; missing?: number[] } = {}): BlockSource & { reads: number } {
  const s = {
    reads: 0,
    bestNumber: async () => o.best ?? 200,
    finalizedNumber: async () => o.finalized ?? 190,
    blockHash: async (n: number) => { s.reads++; return o.missing?.includes(n) ? null : H(n); },
    extrinsicHashes: async (h: string) => (o.at !== undefined && h === H(o.at) ? ['0x00', TX.toUpperCase().replace('0X', '0x')] : ['0x00']),
    events: async () => [
      { index: 0, record: ev('assetConversion', 'SwapExecuted', ['a', 'b', c(1n), c(2n), []]) }, // another extrinsic's: ignored
      { index: 1, record: ev('transactionPayment', 'TransactionFeePaid', ['who', c(19_408_000_000n), c(0n)]) },
      { index: 1, record: o.failed ? ev('system', 'ExtrinsicFailed', [{ isModule: false, type: 'Other' }]) : ev('assetConversion', 'SwapExecuted', ['who', 'to', c(10n ** 13n), c(1_786_584n), [['Native', 1], [{ WithId: '777001' }, 2]]]) },
      ...(o.failed || o.noSuccess ? [] : [{ index: 1, record: ev('system', 'ExtrinsicSuccess', [{}]) }]),
      { index: 0, record: ev('system', 'ExtrinsicSuccess', [{}]) }, // another extrinsic's success: must not count for ours
      { index: null, record: ev('system', 'Finalization') },
    ],
  };
  return s;
}

describe('verify a swap by its hash (LLD 3.9 reload rule)', () => {
  test('found: its own events only, finalized by number, amounts and fee from events', async () => {
    const r = await verifyByHash(source({ at: 105 }), TX, 100, 64, {});
    expect(r).toEqual({
      found: true, blockHash: H(105), blockNumber: 105, finalized: true, outcome: { ok: true },
      swap: { amountIn: 10n ** 13n, amountOut: 1_786_584n, pathFirst: 'Native', pathLast: { WithId: '777001' } }, liquidity: null, feePaid: 19_408_000_000n,
    });
  });
  test('found, but no ExtrinsicSuccess among its own events: unknown, never success', async () => {
    const r = await verifyByHash(source({ at: 105, noSuccess: true }), TX, 100, 64, {});
    expect(r).toMatchObject({ found: true, outcome: { ok: null, reason: 'noEvents' } });
  });
  test('found but failed; found but not yet final', async () => {
    const r = await verifyByHash(source({ at: 195, failed: true }), TX, 190, 64, {});
    expect(r).toMatchObject({ found: true, finalized: false, outcome: { ok: false } });
  });
  test('not found: still possible, or expired; never more than mortality + 2 reads; skips missing hashes', async () => {
    const s = source({ best: 120, missing: [101] });
    expect(await verifyByHash(s, TX, 100, 64, {})).toEqual({ found: false, eraExpired: false, scannedTo: 120, resumeFrom: 101, missing: 1 });
    const s2 = source({ best: 10_000 });
    expect(await verifyByHash(s2, TX, 100, 64, {})).toEqual({ found: false, eraExpired: true, scannedTo: 165, resumeFrom: 166, missing: 0 });
    expect(s2.reads).toBe(66);
  });
  test.each([
    { best: 200, finalized: 164 },
    { best: 200, finalized: 190, missing: [105] },
    { best: 164, finalized: 165 },
  ])('an incomplete or unfinalized scan cannot prove expiry: %j', async (options) => {
    expect(await verifyByHash(source(options), TX, 100, 64, {})).toMatchObject({ found: false, eraExpired: false });
  });
  test('the entire finalized sending window can prove absence, and a found transaction still supplies its own outcome despite other missing blocks', async () => {
    expect(await verifyByHash(source({ best: 165, finalized: 165 }), TX, 100, 64, {})).toMatchObject({ found: false, eraExpired: true });
    expect(await verifyByHash(source({ at: 105, missing: [101] }), TX, 100, 64, {})).toMatchObject({ found: true, finalized: true, outcome: { ok: true } });
  });
  test('a later read starts at from: it reads only from there, and says where the next one can start (DECISIONS 276)', async () => {
    const s = source({ best: 130, finalized: 127 });
    expect(await verifyByHash(s, TX, 100, 64, {}, undefined, 125)).toEqual({ found: false, eraExpired: false, scannedTo: 130, resumeFrom: 128, missing: 0 });
    expect(s.reads).toBe(6);
    // A block the node does not serve holds the next start there, even with final blocks after it.
    expect(await verifyByHash(source({ best: 130, finalized: 129, missing: [126] }), TX, 100, 64, {}, undefined, 125))
      .toEqual({ found: false, eraExpired: false, scannedTo: 130, resumeFrom: 126, missing: 1 });
    // Started after the window: nothing is left to read, and the window is over once its last block is final.
    const over = source({ best: 200, finalized: 190 });
    expect(await verifyByHash(over, TX, 100, 64, {}, undefined, 166)).toEqual({ found: false, eraExpired: true, scannedTo: 165, resumeFrom: 166, missing: 0 });
    expect(over.reads).toBe(0);
  });
  test('a later read still finds the transaction after from, with the answer a whole walk gives', async () => {
    const s = source({ at: 128, best: 130, finalized: 127 });
    const whole = await verifyByHash(source({ at: 128, best: 130, finalized: 127 }), TX, 100, 64, {});
    expect(await verifyByHash(s, TX, 100, 64, {}, undefined, 126)).toEqual(whole);
    expect(whole).toMatchObject({ found: true, blockNumber: 128, finalized: false });
    expect(s.reads).toBe(3);
  });
  test('the signer and call come from the exact signed extrinsic with the matching hash (#209)', async () => {
    const method = { section: 'assetConversion', method: 'addLiquidity' };
    const getBlock = vi.fn(async () => ({ block: { extrinsics: [
      { hash: c(H(1)), isSigned: true, signer: c('other'), method },
      { hash: c(TX), isSigned: true, signer: c('signer'), method },
      { hash: c(H(2)), isSigned: false, signer: c('ignored'), method },
    ] } }));
    const s = apiBlockSource({ rpc: { chain: { getBlock, getHeader: async () => ({ number: c(4) }),
      getFinalizedHead: async () => H(4), getBlockHash: async () => c(H(4)) } },
      at: async () => ({ query: { system: { events: async () => [] } } }) });
    const verified = await verifyByHash(s, TX, 4, 64, {});
    expect(verified).toMatchObject({ found: true, call: { signer: 'signer', section: 'assetConversion', method: 'addLiquidity' } });
    expect(getBlock).toHaveBeenCalledTimes(1);
    expect(await verifyByHash(s, H(2), 4, 64, {})).not.toHaveProperty('call');
  });
  test('the api adapter reads polkadot.js shapes', async () => {
    const api = {
      rpc: { chain: {
        getHeader: async () => ({ number: c(20) }), getFinalizedHead: async () => '0xf',
        getBlockHash: async (n: number) => c(n === 3 ? `0x${'0'.repeat(64)}` : H(n)),
        getBlock: async () => ({ block: { extrinsics: [{ hash: c('0xaa') }] } }),
      } },
      at: async () => ({ query: { system: { events: async () => [
        { phase: { isApplyExtrinsic: true, asApplyExtrinsic: c(0) }, event: { section: 'system', method: 'ExtrinsicSuccess', data: [] } },
        { phase: { isApplyExtrinsic: false }, event: { section: 'system', method: 'X', data: [] } },
      ] } } }),
    };
    const s = apiBlockSource(api);
    expect(s.callAt?.(H(4), 0)).toBeUndefined();
    expect(await s.bestNumber()).toBe(20);
    expect(await s.finalizedNumber()).toBe(20);
    expect(await s.blockHash(3)).toBeNull();
    expect(await s.blockHash(4)).toBe(H(4));
    expect(await s.extrinsicHashes(H(4))).toEqual(['0xaa']);
    expect(s.callAt?.(H(5), 0)).toBeUndefined();
    expect((await s.events(H(4))).map((e) => e.index)).toEqual([0, null]);
  });
});

describe('events: SwapExecuted path and fee paid', () => {
  test('asset kinds from codecs or JSON', () => {
    expect(assetKindOf('Native')).toBe('Native');
    expect(assetKindOf({ isNative: true })).toBe('Native');
    expect(assetKindOf({ isNative: false, isWithId: true, asWithId: c(777001) })).toEqual({ WithId: '777001' });
    expect(assetKindOf({ toJSON: () => ({ native: null }) })).toBe('Native');
    expect(assetKindOf({ toJSON: () => 'native' })).toBe('Native');
    expect(assetKindOf({ toJSON: () => ({ withId: 777001 }) })).toEqual({ WithId: '777001' });
    expect(assetKindOf({ WithId: '5' })).toEqual({ WithId: '5' });
    expect(assetKindOf({ withId: 'x' })).toBeNull();
    expect(assetKindOf(null)).toBeNull();
    expect(assetKindOf(7)).toBeNull();
    expect(assetKindOf({ get isNative() { throw new Error('boom'); } })).toBeNull();
  });
  test('path ends read when present; unreadable path stays null, amounts still read', () => {
    const e = readSwapExecuted([ev('assetConversion', 'SwapExecuted', ['w', 't', c(5n), c(6n), [[{ isNative: true }, 5], [{ isWithId: true, asWithId: c(1) }, 6]]])]);
    expect(e).toEqual({ amountIn: 5n, amountOut: 6n, pathFirst: 'Native', pathLast: { WithId: '1' } });
    const weird = readSwapExecuted([ev('assetConversion', 'SwapExecuted', ['w', 't', c(5n), c(6n), { [Symbol.iterator]: () => { throw new Error('x'); } }])]);
    expect(weird).toEqual({ amountIn: 5n, amountOut: 6n, pathFirst: null, pathLast: null });
    expect(readSwapExecuted([ev('assetConversion', 'SwapExecuted', ['w', 't', c(5n), c(6n)])])?.pathFirst).toBeNull();
  });
  test('fee paid in PDEX or in an asset; none', () => {
    expect(readFeePaid([ev('transactionPayment', 'TransactionFeePaid', ['w', c(7n), c(0n)])])).toEqual({ fee: 7n, inAsset: false });
    expect(readFeePaid([ev('assetConversionTxPayment', 'AssetTxFeePaid', ['w', c(8n), c(0n), 'x'])])).toEqual({ fee: 8n, inAsset: true });
    expect(readFeePaid([ev('system', 'ExtrinsicSuccess')])).toBeNull();
  });
});

describe('submit hooks', () => {
  test('sent number, transaction hash once, and included events reach the caller', async () => {
    const status = (type: string) => ({ type, asInBlock: { toHex: () => '0xb' }, asFinalized: { toHex: () => '0xb' } });
    const events = [ev('assetConversion', 'SwapExecuted', ['w', 't', c(1n), c(2n), []])];
    const script: ResultLike[] = [
      { status: status('Ready'), events: [], txHash: { toHex: () => TX } },
      { status: status('InBlock'), events, txHash: { toHex: () => TX } },
      { status: status('Finalized'), events, txHash: { toHex: () => TX } },
    ];
    const tx = { async signAndSend(_a: string, _o: Record<string, unknown>, cb: (r: ResultLike) => void) { queueMicrotask(() => script.forEach(cb)); return () => {}; } };
    const seen: string[] = [];
    const h = submit(tx, { address: 'a', signer: {} }, NO_EXTENSIONS, { feeAsset: null, mortalityBlocks: 64 }, () => {}, {
      currentHead: async () => 50,
      onSentBlock: (n) => seen.push(`sent:${n}`),
      onTxHash: (x) => seen.push(`hash:${x.slice(0, 6)}`),
      onIncluded: (i) => { seen.push(`incl:${i.finalized}:${i.events.length}`); throw new Error('reader bug'); },
    });
    await h.done;
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toEqual(['sent:50', 'hash:0xcdcd', 'incl:false:1', 'incl:true:1']);
  });
  test('a throwing hash reader does not stop tracking', async () => {
    const tx = { async signAndSend(_a: string, _o: Record<string, unknown>, cb: (r: ResultLike) => void) { queueMicrotask(() => cb({ status: { type: 'Ready' }, events: [], txHash: { toHex: () => { throw new Error('x'); } } })); return () => {}; } };
    const emitted: string[] = [];
    const h = submit(tx, { address: 'a', signer: {} }, NO_EXTENSIONS, { feeAsset: null, mortalityBlocks: 64 }, (e) => emitted.push(e.type), { onTxHash: () => {} });
    await h.done;
    await new Promise((r) => setTimeout(r, 0));
    expect(emitted).toEqual(['openWallet', 'pool']);
  });
});

// ---- ChainSession over a fake client ----------------------------------------

const plan: SwapPlan = { kind: 'exactIn', path: ['Native', { WithId: '777001' }], amountIn: 10n ** 13n, amountOutMin: 1_777_652n, amountOut: 1_786_584n, amountInMax: 0n, sendTo: 'esX', keepAlive: true };

type RuntimeConsts = { withdrawalFee?: number; mintMin?: bigint; ed?: bigint; lpFee?: number | null } | null;

function fakeApi(o: { callHex?: () => string; chainDecimals?: number; asset?: { decimals: number; minBalance: bigint; isSufficient: boolean } | null; lp?: string | null; consts?: RuntimeConsts; maxConsumers?: number } = {}) {
  const heads: Array<(h: unknown) => void> = [];
  const some = (v: unknown) => ({ isNone: false, isSome: true, unwrap: () => v });
  const none = { isNone: true, isSome: false, unwrap: () => { throw new Error('none'); } };
  const asset = o.asset === undefined ? { decimals: 6, minBalance: 1n, isSufficient: true } : o.asset;
  const tx = {
    method: { section: 'assetConversion', method: 'swapExactTokensForTokens', toHex: o.callHex ?? (() => '0x2e03aa'), toHuman: () => ({ amount_in: '10' }) },
    paymentInfo: async () => ({ partialFee: c(19_408_000_000n) }),
    signAndSend: async (address: string, o: { signer?: { signPayload?(p: unknown): Promise<unknown> } }, cb: (r: ResultLike) => void) => {
      // As the library does: a signer that can sign a payload is handed one.
      await o.signer?.signPayload?.({ version: 4, address, blockNumber: '0x32', era: '', tip: '0x00', nonce: '0x00', assetId: null, method: '0x2e03aa' });
      queueMicrotask(() => cb({ status: { type: 'Ready' }, events: [] })); return () => {};
    },
  };
  const api = {
    registry: { chainDecimals: [o.chainDecimals ?? 12], ...NO_EXTENSIONS },
    consts: o.consts === null ? {} : {
      assetConversion: {
        liquidityWithdrawalFee: c(o.consts?.withdrawalFee ?? 0),
        mintMinLiquidity: c(o.consts?.mintMin ?? 100n),
        ...(o.consts?.lpFee === null ? {} : { lpFee: c(o.consts?.lpFee ?? 3) }),
      },
      balances: { existentialDeposit: c(o.consts?.ed ?? 10n ** 12n) },
      system: o.maxConsumers === undefined ? {} : { maxConsumers: c(o.maxConsumers) },
    },
    genesisHash: { toHex: () => TESTNET.genesisHash },
    tx: { assetConversion: { swapExactTokensForTokens: () => tx, swapTokensForExactTokens: () => tx } },
    query: {
      system: { account: async () => ({ data: { free: c(5n), reserved: c(0n), frozen: c(0n) } }) },
      assets: {
        account: async () => some({ balance: c(7n), status: { type: 'Liquid' } }),
        asset: async () => (asset ? some({ supply: c(1n), minBalance: c(asset.minBalance), isSufficient: { isTrue: asset.isSufficient }, status: { type: 'Live' } }) : none),
        metadata: async () => ({ decimals: c(asset?.decimals ?? 0) }),
      },
      assetConversion: { pools: async () => (o.lp === null ? none : some({ lpToken: c(o.lp ?? '256008') })) },
    },
    call: { assetConversionApi: {
      getReserves: async () => some([c(1n), c(2n)]),
      quotePriceExactTokensForTokens: async () => some(c(1n)),
      quotePriceTokensForExactTokens: async () => some(c(1n)),
    } },
    at: async () => api,
    rpc: { chain: {
      subscribeNewHeads: async (cb: (h: unknown) => void) => { heads.push(cb); return () => { heads.splice(heads.indexOf(cb), 1); }; },
      getHeader: async () => ({ number: c(50) }), getFinalizedHead: async () => '0xf', getBlockHash: async (n: number) => c(H(n)),
      getBlock: async () => ({ block: { extrinsics: [] } }),
    } },
  };
  return { api, heads, emitHead: (n: number) => heads.forEach((cb) => cb({ number: c(n), hash: c(H(n)) })) };
}

function fakeClient(api: unknown) {
  const stateCbs: Array<(s: string) => void> = [];
  let current = api;
  const client = {
    network: TESTNET,
    api: () => current,
    endpoint: () => 'wss://polkadex-testnet.polkadex.ee',
    state: () => 'connected' as const,
    capabilities: () => ({ specVersion: 393, swap: { ok: true as const }, pool: { ok: true as const }, hftSend: { ok: true as const }, batchAll: { ok: true as const }, assetFeeExtension: 'ok' as const }),
    onState: (cb: (s: string) => void) => { stateCbs.push(cb); return () => {}; },
    onRuntimeChange: (cb: (v: number) => void) => { void cb; return () => {}; },
    close: async () => {},
  };
  return { client: client as unknown as PolkadexClient, setApi: (a: unknown) => { current = a; }, setState: (s: string) => stateCbs.forEach((cb) => cb(s)) };
}

const deps = { socket: () => { throw new Error('no sockets in this test'); }, setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>), now: () => 1 };

describe('ChainSession', () => {
  test('session forwards runtime and state subscriptions, pre-wallet guards and cancellation', async () => {
    const f = fakeApi(), fc = fakeClient(f.api), runtime = vi.fn(), state = vi.fn();
    fc.client.onRuntimeChange = (cb) => { cb(394, fc.client.capabilities()); return () => {}; };
    const s = createChainSession(fc.client, deps); s.onRuntimeChange(runtime); s.onState(state); fc.setState('reconnecting');
    expect(runtime).toHaveBeenCalledWith(394); expect(state).toHaveBeenCalledWith('reconnecting');
    const beforeWallet = vi.fn(), onWalletRequest = vi.fn(), emit = vi.fn(), extension = vi.fn(async () => ({ id: 1, signature: '0x00' }));
    const h = s.send(plan, '0x2e03aa', { address: 'esX', signer: { signPayload: extension } }, { emit, beforeWallet, onWalletRequest }); await h.done;
    // The guard runs before the library's reads and again when the extension is asked (issue #202).
    expect(beforeWallet).toHaveBeenCalledTimes(2); expect(onWalletRequest).toHaveBeenCalledOnce(); expect(extension).toHaveBeenCalledOnce();
    f.emitHead(51); h.cancelWatch(); await s.close();
  });
  test('missing pool and token configuration is represented as unavailable', async () => {
    const f = fakeApi(), fc = fakeClient(f.api);
    (fc.client as { network: unknown }).network = { ...TESTNET, pool: { ...TESTNET.pool, lpTokenId: null } };
    const s = createChainSession(fc.client, deps); expect(await s.selfCheck()).toEqual([]);
    expect(await s.poolState({ number: 1, hash: H(1) }, null)).toEqual({ reserves: [1n, 2n], lpSupply: null, held: null });
    f.api.call.assetConversionApi.getReserves = async () => ({ isNone: true, isSome: false, unwrap: () => [] });
    expect(await s.reserves({ number: 1, hash: H(1) })).toBe('none');
    expect((await s.poolState({ number: 1, hash: H(1) }, null)).reserves).toBe('none');
    const none = fakeClient(f.api); (none.client as { network: unknown }).network = { ...TESTNET, assets: { ...TESTNET.assets, USDT: null } };
    expect(await createChainSession(none.client, deps).poolState({ number: 1, hash: H(1) }, 'esX')).toEqual({ reserves: 'none', lpSupply: null, held: null });
  });
  test('browser session adapters call browser natives without binding them to the dependency object', () => {
    const socket = vi.fn(); vi.stubGlobal('WebSocket', class { constructor(url: string) { socket(url); } }); vi.useFakeTimers();
    try { const d = browserSessionDeps(), callback = vi.fn(); d.socket('wss://node.example'); expect(socket).toHaveBeenCalledWith('wss://node.example');
      const handle = d.setTimeout(callback, 10); d.clearTimeout(handle); vi.advanceTimersByTime(10); expect(callback).not.toHaveBeenCalled(); expect(d.now()).toBe(Date.now());
    } finally { vi.unstubAllGlobals(); vi.useRealTimers(); }
    expect(runtimeConstantProblems({ consts: { assetConversion: { liquidityWithdrawalFee: { toString() { throw new Error('unreadable'); } } } } }, 1n)).toContain('pool withdrawal fee could not be read from the chain');
  });
  test.each(['unsubscribe', 'close'] as const)('a head subscription arriving after %s is immediately disposed', async (action) => {
    const f = fakeApi(); let finish!: (off: () => void) => void;
    f.api.rpc.chain.subscribeNewHeads = async () => new Promise((r) => { finish = r; });
    const s = createChainSession(fakeClient(f.api).client, deps), listener = vi.fn(), remove = s.subscribeHeads(listener);
    if (action === 'close') await s.close(); else remove();
    const off = vi.fn(); finish(off); await new Promise((r) => setTimeout(r, 0)); expect(off).toHaveBeenCalledOnce();
  });
  test('a failed head subscription can retry on the same API', async () => {
    const f = fakeApi(), fc = fakeClient(f.api), original = f.api.rpc.chain.subscribeNewHeads;
    const start = vi.spyOn(f.api.rpc.chain, 'subscribeNewHeads').mockRejectedValueOnce(new Error('offline')).mockImplementationOnce(original);
    const s = createChainSession(fc.client, deps), listener = vi.fn(); s.subscribeHeads(listener); await new Promise((r) => setTimeout(r, 0));
    fc.setState('connected'); await new Promise((r) => setTimeout(r, 0)); f.emitHead(12); expect(start).toHaveBeenCalledTimes(2); expect(listener).toHaveBeenCalledWith({ number: 12, hash: H(12) }); await s.close();
  });
  test('a failed replacement head stream after reconnect is safely contained', async () => {
    const first = fakeApi(), next = fakeApi(), fc = fakeClient(first.api); next.api.rpc.chain.subscribeNewHeads = async () => { throw new Error('closed'); };
    const s = createChainSession(fc.client, deps), cb = vi.fn(); s.subscribeHeads(cb); await new Promise((r) => setTimeout(r, 0));
    fc.setApi(next.api); fc.setState('connected'); await new Promise((r) => setTimeout(r, 0)); expect(cb).not.toHaveBeenCalled(); await s.close();
  });
  test.each(['reject', 'resolve'] as const)('an obsolete head subscription may %s without touching the new stream', async (outcome) => {
    const old = fakeApi(), next = fakeApi(), fc = fakeClient(old.api);
    let callback!: (header: any) => void, resolve!: (off: () => void) => void, reject!: (e: Error) => void;
    old.api.rpc.chain.subscribeNewHeads = (cb) => { callback = cb; return new Promise((yes, no) => { resolve = yes; reject = no; }); };
    const s = createChainSession(fc.client, deps), seen = vi.fn(); s.subscribeHeads(seen);
    fc.setApi(next.api); fc.setState('connected'); await new Promise((r) => setTimeout(r, 0));
    callback({ number: { toString: () => '1' }, hash: { toHex: () => H(1) } });
    if (outcome === 'reject') reject(new Error('old socket'));
    else resolve(() => { throw new Error('already closed'); });
    await new Promise((r) => setTimeout(r, 0)); fc.setState('connected'); await new Promise((r) => setTimeout(r, 0));
    next.emitHead(20); expect(seen).toHaveBeenCalledExactlyOnceWith({ number: 20, hash: H(20) }); await s.close();
    s.subscribeHeads(seen); expect(next.heads).toHaveLength(0);
  });
  test('reads: balances, reserves, quote, fee, call description', async () => {
    const f = fakeApi();
    const s = createChainSession(fakeClient(f.api).client, deps);
    expect(await s.balances('esX')).toEqual({ native: { free: 5n, reserved: 0n, frozen: 0n }, usdt: { balance: 7n, status: 'Liquid' } });
    expect(await s.reserves({ number: 1, hash: H(1) })).toEqual([1n, 2n]);
    expect(await s.estimateFee(plan, 'esX')).toBe(19_408_000_000n);
    expect(s.describe(plan)).toEqual({ section: 'assetConversion', method: 'swapExactTokensForTokens', callHex: '0x2e03aa', args: { amount_in: '10' } });
    expect(s.endpoint()).toBe('wss://polkadex-testnet.polkadex.ee');
    expect(s.state()).toBe('connected');
    expect(s.capabilities().swap.ok).toBe(true);
    const q = await s.quote({ kind: 'exactIn', from: 'Native', to: { WithId: '777001' }, amount: 1n }, { number: 1, hash: H(1) });
    expect(typeof q === 'object' && q.endpoint).toBe('wss://polkadex-testnet.polkadex.ee');
  });
  test('send refuses a call that differs from the reviewed one', () => {
    const s = createChainSession(fakeClient(fakeApi().api).client, deps);
    expect(() => s.send(plan, '0xdifferent', { address: 'esX', signer: {} }, { emit: () => {} })).toThrow(CallChangedError);
  });
  test('an empty signer refuses before any wallet request or broadcast', async () => {
    const s = createChainSession(fakeClient(fakeApi().api).client, deps);
    const seen: string[] = [], onWalletRequest = vi.fn();
    const h = s.send(plan, '0x2e03aa', { address: 'esX', signer: {} }, { emit: e => seen.push(e.type), onWalletRequest });
    await h.done;
    expect(seen).toEqual(['openWallet', 'thrown']);
    expect(onWalletRequest).not.toHaveBeenCalled();
    h.cancelWatch();
  });
  test('send with the reviewed call starts tracking', async () => {
    const s = createChainSession(fakeClient(fakeApi().api).client, deps);
    const seen: string[] = [];
    const h = s.send(plan, '0x2e03aa', { address: 'esX', signer: { signPayload: async () => ({ id: 1, signature: '0x00' }) } }, { emit: (e) => seen.push(e.type), onSentBlock: (n) => seen.push(`sent${n}`), onTxHash: () => {}, onIncluded: () => {} });
    await h.done;
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toEqual(['openWallet', 'sent50', 'pool']);
    h.cancelWatch();
  });
  test('self-check: matching chain is clean; every mismatch is named (FR-G4, T7)', async () => {
    expect(await createChainSession(fakeClient(fakeApi().api).client, deps).selfCheck()).toEqual([]);
    const bad = fakeApi({ chainDecimals: 18, asset: { decimals: 12, minBalance: 2n, isSufficient: false }, lp: '1' });
    const p = await createChainSession(fakeClient(bad.api).client, deps).selfCheck();
    expect(p).toHaveLength(5);
    expect(await createChainSession(fakeClient(fakeApi({ asset: null }).api).client, deps).selfCheck()).toEqual(['USDT asset 777001 does not exist']);
    expect(await createChainSession(fakeClient(fakeApi({ lp: null }).api).client, deps).selfCheck()).toEqual([]);
  });
  test('runtime constants the maths hard-codes: each mismatch is named in plain words and blocks (follow-up to M3)', async () => {
    const run = (consts: RuntimeConsts) => createChainSession(fakeClient(fakeApi({ consts }).api).client, deps).selfCheck();
    expect(await run({})).toEqual([]);
    expect(await run({ withdrawalFee: 5000 })).toEqual(['pool withdrawal fee on chain is 5000 per million, the app assumes 0']);
    expect(await run({ mintMin: 1000n })).toEqual(['pool minimum liquidity on chain is 1000, the app assumes 100']);
    expect(await run({ ed: 5n * 10n ** 11n })).toEqual([`PDEX existential deposit on chain is ${5n * 10n ** 11n}, configured ${10n ** 12n}`]);
    expect(await run({ lpFee: 5 })).toEqual(['pool swap fee on chain is 5 per thousand, the app assumes 3']);
    expect(await run({ lpFee: null })).toEqual([]); // not exposed by this runtime: nothing to compare
    expect(await run({ withdrawalFee: 1, mintMin: 1n, ed: 1n, lpFee: 1 })).toHaveLength(4);
    // Constants that cannot be read at all fail closed, not open.
    expect(await run(null)).toEqual(['pool withdrawal fee could not be read from the chain', 'pool minimum liquidity could not be read from the chain', 'PDEX existential deposit could not be read from the chain']);
  });
  test('the block time follows the chain, else the configured 12 s (audit MON-20)', () => {
    const api = fakeApi().api as { consts: Record<string, unknown> };
    expect(createChainSession(fakeClient(api).client, deps).blockTimeMs()).toBe(TESTNET.limits.blockTimeMs);
    expect(TESTNET.limits.blockTimeMs).toBe(12_000);
    api.consts.babe = { expectedBlockTime: c(6_000) };
    expect(createChainSession(fakeClient(api).client, deps).blockTimeMs()).toBe(6_000);
  });
  test('the consumer limit follows the chain constant, else the configured 16', () => {
    expect(createChainSession(fakeClient(fakeApi({ maxConsumers: 8 }).api).client, deps).maxConsumers()).toBe(8);
    expect(createChainSession(fakeClient(fakeApi().api).client, deps).maxConsumers()).toBe(TESTNET.limits.maxConsumers);
    expect(TESTNET.limits.maxConsumers).toBe(16);
  });
  test('heads: one stream for all listeners, follows a reconnect, ends with the last listener; a listener bug costs one event', async () => {
    const f = fakeApi();
    const fc = fakeClient(f.api);
    const s = createChainSession(fc.client, deps);
    const got: number[] = [];
    const off1 = s.subscribeHeads((h) => { got.push(h.number); throw new Error('listener bug'); });
    const off2 = s.subscribeHeads((h) => got.push(h.number * 10));
    await new Promise((r) => setTimeout(r, 0));
    expect(f.heads.length).toBe(1);
    f.emitHead(5);
    expect(got).toEqual([5, 50]);
    const g = fakeApi();
    fc.setApi(g.api);
    fc.setState('connected');
    await new Promise((r) => setTimeout(r, 0));
    expect(f.heads.length).toBe(0);
    expect(g.heads.length).toBe(1);
    off1();
    off2();
    expect(g.heads.length).toBe(0);
    await s.close();
  });
  test('cross-check with no independent endpoints is single-source; verify scans by hash', async () => {
    const s = createChainSession(fakeClient(fakeApi().api).client, deps);
    const run = await s.crossCheck();
    expect(run.result).toBe('unavailable');
    expect(run.reference?.reserves).toEqual([1n, 2n]);
    expect(await s.verify(TX, 45)).toMatchObject({ found: false, eraExpired: false });
  });
  test('verify passes from on to the walk (DECISIONS 276)', async () => {
    const g = fakeApi(), s = createChainSession(fakeClient(g.api).client, deps), read = vi.spyOn(g.api.rpc.chain, 'getBlockHash');
    expect(await s.verify(TX, 45, undefined, 48)).toEqual({ found: false, eraExpired: false, scannedTo: 50, resumeFrom: 51, missing: 0 });
    expect(read.mock.calls.map(([n]) => n)).toEqual([48, 49, 50]);
  });
  test('no USDT configured: reserves none, cross-check unavailable, self-check says so', async () => {
    const net = { ...TESTNET, assets: { ...TESTNET.assets, USDT: null } };
    const fc = fakeClient(fakeApi().api);
    (fc.client as { network: unknown }).network = net;
    const s = createChainSession(fc.client, deps);
    expect(await s.reserves({ number: 1, hash: H(1) })).toBe('none');
    expect((await s.crossCheck()).result).toBe('unavailable');
    expect(await s.selfCheck()).toEqual(['USDT not configured']);
    expect(await s.balances('esX')).toMatchObject({ usdt: { balance: 0n, status: 'none' } });
  });
});

describe('ChainSession cross-check with an independent endpoint', () => {
  test('raw clients are opened per configured endpoint, and a dead one is replaced on the next round', async () => {
    const R: [bigint, bigint] = [1n, 2n];
    const hex = (r: [bigint, bigint]) => `0x01${r.map((x) => x.toString(16).padStart(2, '0').padEnd(32, '0')).join('')}`;
    const opened: string[] = [];
    const sockets: Array<{ fire: (t: string) => void }> = [];
    const socket = (url: string) => {
      opened.push(url);
      const ls: Record<string, Array<(e: { data?: unknown }) => void>> = {};
      const fire = (t: string, e: { data?: unknown } = {}) => (ls[t] ?? []).forEach((cb) => cb(e));
      sockets.push({ fire });
      queueMicrotask(() => fire('open'));
      return {
        readyState: 1,
        addEventListener: (t: string, cb: (e: { data?: unknown }) => void) => { (ls[t] ??= []).push(cb); },
        send: (d: string) => {
          const m = JSON.parse(d) as { id: number; method: string; params: unknown[] };
          const result = m.method === 'chain_getBlockHash' ? (m.params[0] === 0 ? TESTNET.genesisHash : H(m.params[0] as number))
            : m.method === 'chain_getFinalizedHead' ? '0xf' : m.method === 'chain_getHeader' ? { number: '0x32' } : hex(R);
          queueMicrotask(() => fire('message', { data: JSON.stringify({ id: m.id, result }) }));
        },
        close: () => {},
      };
    };
    const net = { ...TESTNET, rpc: { ...TESTNET.rpc, crossCheck: ['wss://validator.example'] } };
    const fc = fakeClient(fakeApi().api);
    (fc.client as { network: unknown }).network = net;
    const s = createChainSession(fc.client, { ...deps, socket });
    const run = await s.crossCheck();
    expect(run).toMatchObject({ result: 'match', agreeing: 1, at: 50 });
    expect(opened).toEqual(['wss://validator.example']);
    await s.crossCheck();
    expect(opened).toHaveLength(1); // reused while alive
    sockets[0]!.fire('close');
    const again = await s.crossCheck();
    expect(opened).toHaveLength(2); // replaced, not left dead (no silent single-source for ever)
    expect(again.result).toBe('match');
    await s.close();
  });
});
