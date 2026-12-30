import { describe, expect, test, vi } from 'vitest';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { MoveController, type MoveDeps } from '../../src/features/bridge/controller.ts';
import { EvmBridge, type Eip1193, type EvmQuote } from '../../src/bridge/evm.ts';
import type { BridgeChain, Route } from '../../src/bridge/polkadex.ts';
import type { SendHandlers } from '../../src/chain/swapSession.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { address } from '../../src/bridge/abi.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';
import type { SwapSnapshot } from '../../src/features/swap/controller.ts';
import { savedMove } from '../helpers/savedMove.ts';

const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const ALICE = encodeSs58(new Uint8Array(32).fill(7), hash), BOB = encodeSs58(new Uint8Array(32).fill(8), hash);
const ETH = `0x${'11'.repeat(20)}`, CONTRACT: string = SEPOLIA.tokens.USDT, TX = `0x${'33'.repeat(32)}`, COMMITMENT = `0x${'44'.repeat(32)}`;
const route: Route = { asset: 'USDT', assetId: '777001', contract: CONTRACT, localDecimals: 6, evmDecimals: 6, tokenFee: 100n, collector: BOB, spec: 394 };
function setup(storage = memoryStorage(), refreshStatus?: () => Promise<boolean>) {
  const f = fakeSession(), timers = manualTimers();
  let handlers: SendHandlers | null = null;
  let allowed = true;
  let sequence = 0;
  const chain: BridgeChain = {
    ready: vi.fn(() => true), route: vi.fn(async () => ({ ...route })), describe: vi.fn(() => '0x4800'), fee: vi.fn(async () => 10000n), head: vi.fn(async () => 10),
    send: vi.fn((_p, _hex, _a, h) => { handlers = h; return { cancelWatch() {}, done: Promise.resolve() }; }),
    source: vi.fn(async () => ({ state: 'pending' as const })), delivered: vi.fn(async () => false),
  };
  const evm = new EvmBridge(SEPOLIA, async () => null);
  const sendTx = { from: ETH, to: CONTRACT, value: '0x0', data: '0xaabb' };
  const q: EvmQuote = { token: CONTRACT, tokenFee: 100n, allowance: 1_000_000n, balance: 100_000_000n,
    nativeBalance: 100_000_000n, gasFee: 1000n, approvalGasFee: 1000n, value: 0n, approval: null, send: sendTx };
  vi.spyOn(evm, 'quote').mockResolvedValue(q); vi.spyOn(evm, 'checkRoute').mockResolvedValue(CONTRACT);
  vi.spyOn(evm, 'send').mockResolvedValue(TX); vi.spyOn(evm, 'sent').mockResolvedValue(null);
  vi.spyOn(evm, 'receipt').mockResolvedValue(null); vi.spyOn(evm, 'delivered').mockResolvedValue(false);
  const events = new Map<string, () => void>();
  const provider = { request: vi.fn<Eip1193['request']>(async ({ method }) => method === 'eth_chainId' ? '0xaa36a7' : [ETH]),
    on: (name: string, cb: () => void) => { events.set(name, cb); }, removeListener: (name: string) => { events.delete(name); } };
  const deps: MoveDeps = { net: TESTNET, session: { ...f.session, bridge: chain }, evm, hash, storage, now: () => 1000, randomId: () => `record${++sequence}`,
    ...(refreshStatus ? { refreshStatus } : {}),
    allowed: () => allowed, routeAllowed: () => allowed, ...timers };
  const c = new MoveController(deps); c.start(); c.setAccount({ address: ALICE, signer: {} }); c.setForm({ asset: 'USDT', text: '1', recipient: ETH });
  return { c, chain, evm, provider, deps, storage, q, events, f, timers, handlers: () => handlers!, halt() { allowed = false; } };
}
describe('move review, submission and resume', () => {
  test.each(['pending', 'failed', 'complete', 'error'] as const)('only a freshly verified failed local swap can be reset: %s', async (state) => {
    const f = setup(); f.c.setForm({ direction: 'out' }); f.c.setWorkspace({ stage: 'localOut', outAsset: 'USDT' });
    vi.spyOn(f.deps.session, 'describe').mockReturnValue({ callHex: '0x2e00', section: 'assetConversion', method: 'swap', args: {} });
    f.c.observeSwap({ head: null, tx: { staged: true, from: 'PDEX', to: 'USDT', plan: {}, record: { id: 'local1', account: ALICE, legs: [{ txHash: TX }] } } } as unknown as SwapSnapshot);
    f.c.retryFailedSwap(); expect(f.c.getSnapshot().checkpoint).not.toBeNull();
    f.chain.localSwap = async () => { if (state === 'error') throw new Error('move.changed'); return { state, ...(state === 'complete' ? { received: 1n } : {}) }; };
    await f.c.checkPreviousSwap(); f.c.retryFailedSwap();
    expect(f.c.getSnapshot().checkpoint === null).toBe(state === 'failed'); expect(f.chain.send).not.toHaveBeenCalled();
    if (state === 'failed') {
      expect(f.c.getSnapshot().workspace).toMatchObject({ stage: 'move', swapFirst: true });
      expect(f.storage.getItem('polkapool:v1:polkadex-testnet:journey')).toBe('');
    }
    f.c.stop();
  });
  // Review S2 M2: a swap that got a reference but never landed (dropped, invalid after broadcast,
  // refused by the node after signing) is cleared once its whole sending window is final without it.
  test.each(['dropped', 'invalid', 'unconfirmed'] as const)('a staged swap %s with a reference that its final sending window never held clears its checkpoint', async (name) => {
    const f = setup(); f.c.setForm({ direction: 'out' }); f.c.setWorkspace({ stage: 'localOut', outAsset: 'USDT' });
    vi.spyOn(f.deps.session, 'describe').mockReturnValue({ callHex: '0x2e00', section: 'assetConversion', method: 'swap', args: {} });
    f.c.observeSwap({ head: null, tx: { staged: true, from: 'PDEX', to: 'USDT', plan: {}, state: { name }, record: { id: 'local1', account: ALICE, legs: [{ txHash: TX }] } } } as unknown as SwapSnapshot);
    expect(f.c.getSnapshot().checkpoint?.hash).toBe(TX);
    f.chain.localSwap = vi.fn(async () => ({ state: 'expired' as const }));
    await f.c.checkPreviousSwap();
    expect(f.c.getSnapshot()).toMatchObject({ checkpoint: null, recovered: null, checkpointFailed: false, error: 'move.swapNotIncluded', busy: false });
    expect(f.c.getSnapshot().workspace.stage).toBe('localOut');
    expect(f.storage.getItem('polkapool:v1:polkadex-testnet:journey')).toBe('');
    expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
  test('status transport errors stop signing and missing storage remains visible', async () => {
    const f = setup(memoryStorage(), async () => { throw new Error('offline'); }); f.c.setForm({ direction: 'out' }); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    expect(f.c.getSnapshot().error).toBe('move.paused'); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
    expect(new MoveController({ ...f.deps, storage: null }).importHistory('[]').saved).toBe(false);
  });
  test('late wallet and tracking errors after stop do not overwrite the screen', async () => {
    const f = setup(); f.provider.request.mockImplementationOnce(async () => { f.c.stop(); throw new Error('closed'); });
    await f.c.connect(f.provider); expect(f.c.getSnapshot().error).toBeNull();
    f.c.start(); await f.c.connect(f.provider); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    vi.mocked(f.evm.sent).mockImplementationOnce(async () => { f.c.stop(); throw new Error('closed'); });
    await f.c.poll(); expect(f.c.getSnapshot().error).toBeNull();
  });
  test('corrupt and inaccessible saved data never prevent opening the move screen', () => {
    const f = setup(); f.c.stop(); f.storage.setItem('polkapool:v2:polkadex-testnet:moves', '[{}]');
    expect(new MoveController(f.deps).getSnapshot().error).toBe('move.historyInvalid');
    vi.spyOn(f.storage, 'getItem').mockImplementation(() => { throw new Error('private mode'); });
    const c = new MoveController(f.deps); expect(c.getSnapshot()).toMatchObject({ history: [], checkpoint: null, saved: false, error: 'move.historyInvalid' });
    expect(c.importHistory('[]').saved).toBe(false);
    expect(f.storage.m.get('polkapool:v2:polkadex-testnet:moves')).toBe('[{}]');
    vi.spyOn(f.storage, 'setItem').mockImplementation(() => { throw new Error('quota'); }); expect(c.importHistory('[]').saved).toBe(false);
  });
  test.each(['missing', 'pending', 'failed', 'empty', 'error', 'lateError', 'lateSuccess'] as const)('saved swap verification handles %s without approving a new move', async (mode) => {
    const f = setup(); f.c.setForm({ direction: 'out' }); f.c.setWorkspace({ stage: 'localOut', outAsset: 'USDT' });
    vi.spyOn(f.deps.session, 'describe').mockReturnValue({ callHex: '0x2e00', section: 'assetConversion', method: 'swap', args: {} });
    f.c.observeSwap({ head: null, tx: { staged: true, from: 'PDEX', to: 'USDT', plan: {}, record: { id: 'local1', account: ALICE, legs: [{ txHash: TX }] } } } as unknown as SwapSnapshot);
    expect(f.c.getSnapshot().checkpoint?.firstBlock).toBe(0);
    if (mode !== 'missing') f.chain.localSwap = vi.fn(async () => {
      if (mode.startsWith('late')) f.c.stop();
      if (mode === 'error' || mode === 'lateError') throw new Error('offline');
      return { state: mode === 'pending' ? 'pending' as const : mode === 'failed' ? 'failed' as const : 'complete' as const };
    });
    await f.c.checkPreviousSwap(); expect(f.c.getSnapshot().recovered).toBeNull();
    expect(f.c.getSnapshot().error).toBe(mode === 'missing' || mode === 'error' ? 'move.unavailable' : mode === 'failed' ? 'move.failed' : null);
    f.c.recoverSwapHash(TX); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
    const noStorage = new MoveController({ ...f.deps, storage: null }); noStorage.setWorkspace({ stage: 'localOut', outAsset: 'USDT' });
    noStorage.observeSwap({ head: null, tx: { staged: true, from: 'PDEX', to: 'USDT', plan: {}, record: { id: 'local1', account: ALICE, legs: [{}] } } } as unknown as SwapSnapshot);
  });
  test.each([2, 3, 5])('stopping during wallet RPC request %s never attaches a stale account', async (request) => {
    const f = setup(); let count = 0, chain = '0x1';
    f.provider.request.mockImplementation(async ({ method }) => {
      if (++count === request) f.c.stop();
      if (method === 'wallet_switchEthereumChain') chain = '0xaa36a7';
      return method === 'eth_chainId' ? chain : [ETH];
    });
    await f.c.connect(f.provider); expect(f.c.getSnapshot().evmAccount).toBeNull(); expect(f.events.size).toBe(0); f.c.stop();
  });
  test.each(['success', 'error'])('a cancelled asynchronous review ignores its %s response', async (result) => {
    const f = setup(); f.c.setForm({ direction: 'out' }); let release!: () => void;
    vi.mocked(f.chain.route).mockImplementation(async () => { await new Promise<void>((r) => { release = r; }); if (result === 'error') throw new Error('offline'); return route; });
    const pending = f.c.review(); await flush(); f.c.closeReview(); release(); await pending;
    expect(f.c.getSnapshot()).toMatchObject({ review: null, error: null, busy: false }); f.c.stop();
  });
  test('a halt after status refresh stops the wallet before even reading the submission head', async () => {
    const f = setup(memoryStorage(), async () => { f.halt(); return true; }); f.c.setForm({ direction: 'out' });
    await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm(); expect(f.chain.head).not.toHaveBeenCalled(); expect(f.c.getSnapshot().error).toBe('move.paused'); f.c.stop();
  });
  test('a missing swap hash can be recovered without rebuilding the signed call after a runtime change', async () => {
    const f = setup(); f.c.setForm({ direction: 'out' }); f.c.setWorkspace({ stage: 'localOut', outAsset: 'USDT' });
    const describe = vi.spyOn(f.deps.session, 'describe').mockReturnValue({ section: 'assetConversion', method: 'swap', args: {}, callHex: '0x2e00' });
    const snap = { head: { number: 10 }, tx: { staged: true, from: 'PDEX', to: 'USDT', plan: {}, record: { id: 'local1', account: ALICE, legs: [] } } } as unknown as SwapSnapshot;
    snap.tx!.record.legs = [{ chain: 'polkadex', kind: 'swap', state: 'signing' }];
    f.c.observeSwap(snap); describe.mockImplementation(() => { throw new Error('runtime changed'); });
    snap.tx!.record.legs[0].sentBlock = 11; expect(() => f.c.observeSwap(snap)).not.toThrow();
    f.c.recoverSwapHash('bad'); expect(f.c.getSnapshot().error).toBe('move.invalid');
    f.chain.localSwap = vi.fn(async () => ({ state: 'complete' as const, received: 2n })); f.chain.locate = vi.fn(async () => true);
    await f.c.recoverSwapHash(TX); await flush();
    expect(f.chain.localSwap).toHaveBeenCalledWith(TX, 11, '0x2e00', ALICE, 'PDEX', 'USDT'); expect(f.c.getSnapshot().recovered).toBe(2n);
    expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
  test.each([
    ['offline', 'move.offline'], ['wallet', 'move.connectPolkadex'], ['ethereum', 'move.connectEthereum'], ['mismatch', 'move.routeMismatch'],
    ['recipient', 'move.evmAddress'], ['amount', 'move.amountInvalid'], ['precision', 'move.precision'], ['nativeMinimum', 'move.receivingBalance'],
    ['frozenToken', 'move.receivingBalance'], ['localAddress', 'move.invalid'], ['tokenBudget', 'move.balance'], ['nativeBudget', 'move.balance'],
  ] as const)('preflight refuses %s with a useful reason', async (kind, error) => {
    const f = setup(); await f.c.connect(f.provider);
    if (kind === 'offline') f.f.setState('offline');
    if (kind === 'wallet') f.c.setAccount(null);
    if (kind === 'ethereum') f.events.get('accountsChanged')!();
    if (kind === 'mismatch') vi.spyOn(f.deps.session, 'selfCheck').mockResolvedValue(['mismatch']);
    if (kind === 'recipient') f.c.setForm({ direction: 'out', recipient: 'bad' });
    if (kind === 'amount') f.c.setForm({ text: '0' });
    if (kind === 'precision') { f.c.setForm({ text: '0.000000000001' }); vi.mocked(f.chain.route).mockResolvedValue({ ...route, evmDecimals: 12 }); }
    if (kind === 'nativeMinimum') { f.c.setForm({ asset: 'PDEX', text: '0.000001' }); const balances = await f.deps.session.balances(ALICE); vi.spyOn(f.deps.session, 'balances').mockResolvedValue({ ...balances, native: { ...balances.native, free: 0n } }); }
    if (kind === 'frozenToken') { const balances = await f.deps.session.balances(ALICE); vi.spyOn(f.deps.session, 'balances').mockResolvedValue({ ...balances, usdt: { ...balances.usdt, status: 'Frozen' } }); }
    if (kind === 'localAddress') f.c.setAccount({ address: 'invalid', signer: {} });
    if (kind === 'tokenBudget') vi.mocked(f.evm.quote).mockResolvedValue({ ...f.q, balance: 0n });
    if (kind === 'nativeBudget') vi.mocked(f.evm.quote).mockResolvedValue({ ...f.q, nativeBalance: 0n });
    await f.c.review(); expect(f.c.getSnapshot().error).toBe(error); expect(f.c.getSnapshot().review).toBeNull(); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
  test('PDEX that moves in to an empty wallet needs no PDEX warning: it brings its own (#108)', async () => {
    for (const asset of ['PDEX', 'USDT'] as const) {
      const f = setup(); await f.c.connect(f.provider);
      f.f.setBalances({ native: { free: 0n, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'none' } });
      if (asset === 'PDEX') vi.mocked(f.chain.route).mockResolvedValue({ ...route, asset, localDecimals: 12, evmDecimals: 12 });
      vi.mocked(f.evm.quote).mockResolvedValue({ ...f.q, balance: 10n ** 13n });
      f.c.setForm({ asset, text: '2' }); await f.c.review();
      expect(f.c.getSnapshot()).toMatchObject({ error: null, review: { pdexLacking: asset === 'PDEX' ? null : 1_100_000_000_000n } }); f.c.stop();
    }
  });
  test('PDEX added after the warning lets the move go on; a warning that is new or larger is shown before the wallet opens (#108)', async () => {
    const P = 10n ** 12n;
    const run = async (before: bigint, after: bigint) => {
      const f = setup(), hold = (free: bigint) => f.f.setBalances({ native: { free, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'none' } });
      await f.c.connect(f.provider); hold(before); await f.c.review();
      expect(f.c.getSnapshot().error).toBeNull(); hold(after); await f.c.confirm();
      const { error, review } = f.c.getSnapshot(), sent = vi.mocked(f.evm.send).mock.calls.length; f.c.stop();
      return { error, sent, lacking: review?.pdexLacking };
    };
    expect(await run(0n, 5n * P)).toEqual({ error: null, sent: 1, lacking: undefined });
    expect(await run(0n, P / 2n)).toEqual({ error: null, sent: 1, lacking: undefined });
    expect(await run(5n * P, 0n)).toEqual({ error: 'move.changed', sent: 0, lacking: 1_100_000_000_000n });
    expect(await run(P / 2n, 0n)).toEqual({ error: 'move.changed', sent: 0, lacking: 1_100_000_000_000n });
  });
  test('missing EVM wallets and paused routes cannot connect, and a user rejection is explained', async () => {
    const f = setup(); await f.c.connect(null); expect(f.c.getSnapshot().error).toBe('move.noEvmWallet');
    f.provider.request.mockRejectedValueOnce(new Error('user denied')); await f.c.connect(f.provider); expect(f.c.getSnapshot().error).toBe('move.walletCancelled');
    f.deps.routeAllowed = () => false; await expect(f.c.checkRoute('USDT', true)).rejects.toThrow('move.paused');
    f.halt(); await f.c.connect(f.provider); expect(f.c.getSnapshot().error).toBe('move.paused'); await expect(f.c.checkRoute('USDT')).rejects.toThrow('move.paused'); f.c.stop();
  });
  test('an outgoing collector does not pay its own token fee and may use the connected EVM recipient', async () => {
    const f = setup(); await f.c.connect(f.provider); f.c.setAccount({ address: BOB, signer: {} }); f.c.setForm({ direction: 'out', recipient: '' });
    await f.c.review(); expect(f.c.getSnapshot().review).toMatchObject({ tokenFee: 0n, recipient: ETH });
    f.events.get('accountsChanged')!(); await f.c.review(); expect(f.c.getSnapshot().error).toBe('move.evmAddress'); f.c.stop();
  });
  test.each(['halt', 'cancel', 'stop'])('a %s while reading the submission head prevents signing', async (change) => {
    const f = setup(); f.c.setForm({ direction: 'out' }); await f.c.review();
    vi.mocked(f.chain.head).mockImplementation(async () => { if (change === 'halt') f.halt(); else if (change === 'cancel') f.c.closeReview(); else f.c.stop(); return 10; });
    f.c.confirmRecipient(true); await f.c.confirm(); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
  test.each(['before', 'after'])('a synchronous submit error %s the wallet request preserves certainty', async (when) => {
    const f = setup(); f.c.setForm({ direction: 'out' }); await f.c.review();
    vi.mocked(f.chain.send).mockImplementation((_p, _hex, _a, h) => { if (when === 'after') h.onWalletRequest!(); throw new Error('send failed'); });
    f.c.confirmRecipient(true); await f.c.confirm(); expect(f.c.getSnapshot().record?.state).toBe(when === 'before' ? 'failed' : 'unknown'); f.c.stop();
  });
  test('outgoing tracking waits for source finality and the exact destination receipt', async () => {
    const f = setup(); f.c.setForm({ direction: 'out' }); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    const first = f.handlers(); first.onSentBlock!(12); first.onTxHash!(TX);
    expect(f.c.getSnapshot().record?.firstBlock).toBe(12); await f.c.poll(); expect(f.c.getSnapshot().record?.state).toBe('source');
    vi.mocked(f.chain.source).mockResolvedValue({ state: 'sent', commitment: COMMITMENT }); await f.c.poll(); expect(f.c.getSnapshot().record?.state).toBe('delivery');
    vi.mocked(f.evm.delivered).mockResolvedValue(true); await f.c.poll(); expect(f.c.getSnapshot().record?.state).toBe('delivered');
    await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm(); first.onSentBlock!(99); first.onTxHash!(TX); first.emit({ type: 'walletRejected' });
    expect(f.c.getSnapshot().record?.firstBlock).toBe(10); expect(f.c.getSnapshot().record?.state).toBe('unknown');
    f.handlers().onTxHash!(TX); vi.mocked(f.chain.source).mockResolvedValue({ state: 'failed' }); await f.c.poll(); expect(f.c.getSnapshot().record?.state).toBe('failed'); f.c.stop();
  });
  test('an unknown-extension refusal before the wallet shows the update copy, a plain failure still shows move.failed (FR-W5)', async () => {
    for (const [failure, key] of [[{ code: 'sign.UnknownExtension' }, 'err.unknownExtension.main'], [{ code: 'rpc.Other' }, 'move.failed']] as const) {
      const f = setup(); f.c.setForm({ direction: 'out' }); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
      f.handlers().emit({ type: 'thrown', failure } as never);
      expect(f.c.getSnapshot().error).toBe(key); expect(f.c.getSnapshot().record?.state).toBe('failed'); f.c.stop();
    }
  });
  test.each(['move.failed', 'move.rpc'])('polling failure %s preserves a recheckable record', async (error) => {
    const f = setup(); await f.c.connect(f.provider); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    vi.mocked(f.evm.sent).mockRejectedValue(new Error(error)); await f.c.poll(); expect(f.c.getSnapshot().error).toBe(error);
    expect(f.c.getSnapshot().record?.state).toBe(error === 'move.failed' ? 'failed' : 'source'); f.c.stop();
  });
  test('polling is deduplicated and a late delivery response after stop is ignored', async () => {
    const f = setup(); await f.c.connect(f.provider); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    let finish!: (value: string | null) => void; vi.mocked(f.evm.sent).mockImplementation(() => new Promise((r) => { finish = r; }));
    const p = f.c.poll(); await f.c.poll(); f.c.stop(); finish(COMMITMENT); await p; expect(f.c.getSnapshot().record?.state).toBe('source'); await f.c.poll();
  });
  test('an invalid recovery hash is rejected, changes while sending are ignored and runtime changes close review', async () => {
    const f = setup(); f.c.recoverHash(TX); f.c.setForm({ direction: 'out' }); await f.c.review(); f.f.upgrade(); expect(f.c.getSnapshot().review).toBeNull();
    await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm(); f.c.recoverHash('bad'); expect(f.c.getSnapshot().error).toBe('move.invalid');
    f.c.setForm({ text: '2' }); expect(f.c.getSnapshot().form.text).toBe('1');
    f.handlers().emit({ type: 'walletRejected' }); f.c.recoverHash(TX); expect(f.c.getSnapshot().record?.hash).toBeNull(); f.c.stop();
  });
  test('recovering an older unknown move updates that record without replacing the current transfer', async () => {
    const f = setup(); await f.c.connect(f.provider); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    const active = f.c.getSnapshot().record!;
    const older = { ...active, id: 'older', hash: null, state: 'unknown' };
    f.c.importHistory(JSON.stringify([older], (_, v) => typeof v === 'bigint' ? v.toString() : v));
    vi.spyOn(f.evm, 'match').mockResolvedValue('found'); await f.c.recoverHash(TX, 'older'); await flush();
    expect(f.c.getSnapshot().history.find((r) => r.id === 'older')?.hash).toBe(TX);
    expect(f.c.getSnapshot().record?.id).toBe(active.id); expect(f.evm.send).toHaveBeenCalledOnce(); f.c.stop();
  });
  test('saved swap checkpoints need fresh verification and cannot continue under a different account', async () => {
    const f = setup();
    f.c.setForm({ direction: 'out' });
    vi.spyOn(f.deps.session, 'describe').mockReturnValue({ callHex: '0x2e00', section: 'assetConversion', method: 'swapExactTokensForTokens', args: {} });
    f.c.setWorkspace({ stage: 'localOut', outAsset: 'USDT', swapFirst: true });
    f.c.observeSwap({ head: { number: 10 }, tx: { staged: true, from: 'PDEX', to: 'USDT', plan: {}, record: { id: 'local1', account: ALICE, legs: [{ txHash: TX, sentBlock: 10 }] } } } as SwapSnapshot);
    const resumed = new MoveController(f.deps); resumed.start(); resumed.setAccount({ address: ALICE, signer: {} });
    expect(resumed.getSnapshot().workspace.stage).toBe('localOut'); expect(resumed.getSnapshot().recovered).toBeNull();
    const localSwap = vi.fn(async () => ({ state: 'complete' as const, received: 2000000n })); f.chain.localSwap = localSwap;
    await resumed.checkPreviousSwap(); expect(resumed.getSnapshot().recovered).toBe(2000000n);
    resumed.setAccount({ address: BOB, signer: {} }); expect(resumed.getSnapshot().recovered).toBeNull();
    await resumed.checkPreviousSwap(); expect(localSwap).toHaveBeenCalledTimes(1);
    resumed.setAccount({ address: ALICE, signer: {} });
    let finish!: (r: { state: 'complete'; received: bigint }) => void;
    localSwap.mockImplementation(() => new Promise((r) => { finish = r; }));
    const pending = resumed.checkPreviousSwap(); resumed.setAccount({ address: BOB, signer: {} }); finish({ state: 'complete', received: 3n }); await pending;
    expect(resumed.getSnapshot().recovered).toBeNull(); resumed.stop(); f.c.stop();
  });
  test('malformed persisted checkpoints never authorize a resumed swap', () => {
    const f = setup();
    for (const value of ['bad JSON', JSON.stringify({ network: 'wrong', checkpoint: {} }), JSON.stringify({ network: TESTNET.genesisHash, checkpoint: { hash: TX } })]) {
      f.storage.setItem('polkapool:v1:polkadex-testnet:journey', value);
      const c = new MoveController(f.deps); expect(c.getSnapshot().checkpoint).toBeNull(); expect(c.getSnapshot().workspace.stage).toBe('move');
    }
    f.c.stop();
  });
  test('history retains earlier moves, exports and imports them without sending or trusting saved delivery', async () => {
    const f = setup(); await f.c.connect(f.provider); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    vi.mocked(f.evm.sent).mockResolvedValue(COMMITMENT); vi.mocked(f.chain.delivered).mockResolvedValue(true);
    await f.c.poll(); const first = f.c.getSnapshot().record!;
    expect(first.state).toBe('delivered');
    f.c.setForm({ text: '2' }); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    expect(f.c.getSnapshot().history.map((r) => r.id)).toEqual(['record2', 'record1']);
    const text = f.c.exportHistory(); expect(JSON.parse(text)).toHaveLength(2);
    const restored = setup(); const result = restored.c.importHistory(text);
    expect(result).toMatchObject({ added: 2, rejected: 0 }); expect(restored.c.getSnapshot().history.every((r) => r.state === 'source')).toBe(true);
    expect(restored.evm.send).not.toHaveBeenCalled(); expect(restored.chain.send).not.toHaveBeenCalled();
    expect(restored.c.importHistory(text)).toMatchObject({ added: 0, rejected: 0 });
    f.c.stop(); restored.c.stop();
  });
  test('malformed history is rejected field by field; old single-record storage migrates', async () => {
    const f = setup(); await f.c.connect(f.provider); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    const record = f.c.getSnapshot().record!; f.c.stop();
    const legacy = memoryStorage(); legacy.setItem('polkapool:v1:polkadex-testnet:move', JSON.stringify(record, (_, v) => typeof v === 'bigint' ? v.toString() : v));
    const c = new MoveController({ ...f.deps, storage: legacy }); expect(c.getSnapshot().history).toHaveLength(1);
    expect(c.getSnapshot().record?.state).toBe('source');
    for (const bad of [{ ...record, network: 'wrong' }, { ...record, route: null }, { ...record, amount: '-1' }, { ...record, state: 'invented' }, { ...record, evmTx: null }]) {
      expect(c.importHistory(JSON.stringify([bad], (_, v) => typeof v === 'bigint' ? v.toString() : v)).rejected).toBe(1);
    }
    expect(c.importHistory('broken JSON').rejected).toBe(1);
    expect(c.getSnapshot().history).toHaveLength(1);
  });
  test('rechecking an older move does not replace an active transfer', async () => {
    const f = setup(); await f.c.connect(f.provider); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    vi.mocked(f.evm.sent).mockResolvedValue(COMMITMENT); vi.mocked(f.chain.delivered).mockResolvedValue(true); await f.c.poll();
    f.c.setForm({ text: '2' }); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm(); const active = f.c.getSnapshot().record!.id;
    await f.c.poll('record1'); expect(f.c.getSnapshot().record?.id).toBe(active); expect(f.c.pending()).toBe(true);
    expect(f.evm.send).toHaveBeenCalledTimes(2); f.c.stop();
  });
  test.each(['in', 'out'] as const)('fresh status stops a %s transfer before requesting the wallet', async (direction) => {
    const refresh = vi.fn(async () => false), f = setup(memoryStorage(), refresh);
    await f.c.connect(f.provider); f.c.setForm({ direction }); await f.c.review(); expect(f.c.getSnapshot().review).not.toBeNull();
    f.c.confirmRecipient(true); await f.c.confirm(); expect(refresh).toHaveBeenCalledOnce(); expect(f.evm.send).not.toHaveBeenCalled(); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
  test('outbound review uses the exact asset and fees; double clicks never send twice', async () => {
    const f = setup(); f.c.setForm({ direction: 'out' }); await f.c.review();
    const r = f.c.getSnapshot().review!;
    expect(r.plan).toMatchObject({ assetId: '777001', destination: { Evm: 11155111 }, amount: 1000000n, callData: null, recipient: ETH, relayerFee: 0n });
    expect(r.tokenFee).toBe(100n); expect(r.callHex).toBe('0x4800');
    f.c.confirmRecipient(true); await Promise.all([f.c.confirm(), f.c.confirm()]);
    expect(f.chain.send).toHaveBeenCalledTimes(1);
    f.handlers().onTxHash!(TX);
    expect(f.c.getSnapshot().record?.state).toBe('source');
    await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm(); expect(f.chain.send).toHaveBeenCalledTimes(1);
    f.c.stop();
  });
  test('changing the receiving wallet invalidates review even during async preflight', async () => {
    const f = setup(); f.c.setForm({ direction: 'out' }); await f.c.review();
    let release!: () => void;
    vi.mocked(f.chain.route).mockImplementation(async () => { await new Promise<void>((r) => { release = r; }); return route; });
    f.c.confirmRecipient(true); const pending = f.c.confirm(); await flush();
    f.c.setAccount({ address: BOB, signer: {} }); release(); await pending;
    expect(f.chain.send).not.toHaveBeenCalled(); expect(f.c.getSnapshot().review).toBeNull(); f.c.stop();
  });
  test('fee changes and a status halt require another review or refuse signing', async () => {
    const f = setup(); f.c.setForm({ direction: 'out' }); await f.c.review();
    vi.mocked(f.chain.route).mockResolvedValue({ ...route, tokenFee: 200n }); f.c.confirmRecipient(true); await f.c.confirm();
    expect(f.chain.send).not.toHaveBeenCalled(); expect(f.c.getSnapshot().error).toBe('move.changed');
    expect(f.c.getSnapshot().review?.tokenFee).toBe(200n);
    f.halt(); f.c.confirmRecipient(true); await f.c.confirm(); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
  test('a missing route or wrong pool token fails before any wallet approval', async () => {
    const f = setup(); f.c.setForm({ direction: 'out' });
    vi.mocked(f.chain.route).mockRejectedValue(new Error('move.notRegistered')); await f.c.review();
    expect(f.c.getSnapshot().review).toBeNull(); expect(f.c.getSnapshot().error).toBe('move.notRegistered'); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
  test('inbound approval is an independent transaction and never automatically sends tokens', async () => {
    const f = setup(); await f.c.connect(f.provider);
    vi.mocked(f.evm.quote).mockResolvedValue({ ...f.q, approval: { ...f.q.send, data: '0xccdd' } });
    await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    expect(f.c.getSnapshot().record?.approval).toBe(true); expect(f.evm.send).toHaveBeenCalledTimes(1);
    await f.c.poll(); expect(f.c.getSnapshot().record?.state).toBe('source');
    vi.mocked(f.evm.receipt).mockResolvedValue({ status: '0x1' }); await f.c.poll();
    expect(f.c.getSnapshot().record?.state).toBe('approved'); expect(f.evm.send).toHaveBeenCalledTimes(1);
    vi.mocked(f.evm.quote).mockResolvedValue(f.q); await f.c.review();
    expect(f.c.getSnapshot().review?.evm?.approval).toBeNull(); expect(f.evm.send).toHaveBeenCalledTimes(1);
    f.c.stop();
  });
  test('Ethereum accountsChanged cancels review, and zero fee/unknown fee are distinct', async () => {
    const f = setup(); await f.c.connect(f.provider); await f.c.review();
    expect(f.c.getSnapshot().review).not.toBeNull(); f.events.get('accountsChanged')!();
    expect(f.c.getSnapshot().review).toBeNull(); f.c.confirmRecipient(true); await f.c.confirm(); expect(f.evm.send).not.toHaveBeenCalled();
    await f.c.connect(f.provider); vi.mocked(f.evm.quote).mockRejectedValue(new Error('move.feeUnavailable'));
    await f.c.review(); expect(f.c.getSnapshot().error).toBe('move.feeUnavailable'); f.c.stop();
  });
  test('source success waits for destination receipt; reload keeps the delivered state without reading again and never resends', async () => {
    const f = setup(); await f.c.connect(f.provider); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    vi.mocked(f.evm.sent).mockResolvedValue(COMMITMENT); await f.c.poll();
    expect(f.c.getSnapshot().record?.state).toBe('delivery');
    vi.mocked(f.chain.delivered).mockResolvedValue(true); await f.c.poll(); expect(f.c.getSnapshot().record?.state).toBe('delivered');
    f.c.stop();
    const resumed = new MoveController(f.deps), reads = vi.mocked(f.evm.sent).mock.calls.length;
    expect(resumed.getSnapshot().record?.state).toBe('delivered'); expect(resumed.getSnapshot().record?.commitment).toBe(COMMITMENT);
    resumed.start(); await flush(); expect(resumed.getSnapshot().record?.state).toBe('delivered');
    expect(f.evm.sent).toHaveBeenCalledTimes(reads); expect(resumed.pending()).toBe(false);
    expect(f.evm.send).toHaveBeenCalledTimes(1); resumed.stop();
  });
  test('wallet rejection is retryable; a lost broadcast response stays unknown, not failed', async () => {
    const f = setup(); await f.c.connect(f.provider); await f.c.review();
    vi.mocked(f.evm.send).mockRejectedValue(Object.assign(new Error('rejected'), { code: 4001 })); f.c.confirmRecipient(true); await f.c.confirm();
    expect(f.c.getSnapshot().record?.state).toBe('failed'); await f.c.review();
    vi.mocked(f.evm.send).mockRejectedValue(new Error('connection lost')); f.c.confirmRecipient(true); await f.c.confirm();
    expect(f.c.getSnapshot().record?.state).toBe('unknown'); expect(f.c.pending()).toBe(true);
    vi.spyOn(f.evm, 'match').mockResolvedValue('found'); await f.c.recoverHash(TX); expect(f.c.getSnapshot().record?.hash).toBe(TX); f.c.stop();
  });
  test('insufficient PDEX for fees blocks both sending and opening the review', async () => {
    const f = setup(); f.c.setForm({ direction: 'out' });
    vi.mocked(f.chain.fee).mockResolvedValue(10n ** 30n); await f.c.review();
    expect(f.c.getSnapshot().error).toBe('move.balance'); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
  test('a cancelled request stays retryable after reload; it never becomes a pending transaction', async () => {
    const f = setup(); await f.c.connect(f.provider); await f.c.review();
    vi.mocked(f.evm.send).mockRejectedValue(Object.assign(new Error('rejected'), { code: 4001 }));
    f.c.confirmRecipient(true); await f.c.confirm(); f.c.stop();
    const resumed = new MoveController(f.deps);
    expect(resumed.getSnapshot().record?.state).toBe('failed');
    expect(resumed.pending()).toBe(false);
    expect(f.evm.send).toHaveBeenCalledTimes(1);
  });
  test('a failure before Ethereum submission is retryable and did not open a signing request', async () => {
    const f = setup(); await f.c.connect(f.provider); await f.c.review();
    vi.mocked(f.evm.send).mockRestore(); // real adapter sees wrong RPC chain before requesting a transaction
    f.provider.request.mockClear(); f.c.confirmRecipient(true); await f.c.confirm();
    expect(f.provider.request).not.toHaveBeenCalled();
    expect(f.c.getSnapshot().record?.state).toBe('failed');
    expect(f.c.pending()).toBe(false); f.c.stop();
  });
  test('Polkadex preparation failure is retryable; a refusal after the wallet request ends as never sent, or is tracked by its reference (audit MON-9)', async () => {
    const f = setup(); f.c.setForm({ direction: 'out' }); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    f.handlers().emit({ type: 'thrown', failure: { code: 'pool.Unknown' } });
    expect(f.c.getSnapshot().record?.state).toBe('failed');
    await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm(); f.handlers().onWalletRequest!();
    f.handlers().emit({ type: 'thrown', failure: { code: 'pool.Unknown' } });
    expect(f.c.getSnapshot().record).toMatchObject({ state: 'failed', ended: 'notSent' });
    expect(f.c.pending()).toBe(false);
    await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm(); f.handlers().onWalletRequest!(); f.handlers().onTxHash!(TX);
    f.handlers().emit({ type: 'thrown', failure: { code: 'pool.Unknown' } });
    f.handlers().emit({ type: 'eraExpired' });
    expect(f.c.getSnapshot().record?.state).toBe('source');
    expect(f.c.pending()).toBe(true); f.c.stop();
  });
  test.each(['account', 'cancel', 'halt', 'stop'])('the final Polkadex signing guard refuses after %s', async (change) => {
    const f = setup(); f.c.setForm({ direction: 'out' }); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    if (change === 'account') f.c.setAccount({ address: BOB, signer: {} });
    if (change === 'cancel') f.c.closeReview();
    if (change === 'halt') f.halt();
    if (change === 'stop') f.c.stop();
    expect(() => f.handlers().beforeWallet!()).toThrow(change === 'halt' ? 'move.paused' : 'move.cancelled');
    f.c.stop();
  });
  test('connection uses the account selected after switching networks', async () => {
    const f = setup(); let chain = '0x1'; const selected = `0x${'55'.repeat(20)}`;
    f.provider.request.mockImplementation(async ({ method }) => {
      if (method === 'eth_chainId') return chain;
      if (method === 'wallet_switchEthereumChain') { chain = '0xaa36a7'; return null; }
      return method === 'eth_requestAccounts' ? [ETH] : [selected];
    });
    await f.c.connect(f.provider);
    expect(f.c.getSnapshot().evmAccount).toBe(selected); expect(f.events.size).toBe(2); f.c.stop();
  });
  test('overlapping connects use one wallet prompt and a late response after stop installs no listeners', async () => {
    const f = setup(); let release!: (accounts: string[]) => void;
    f.provider.request.mockImplementation(() => new Promise<string[]>((resolve) => { release = resolve; }));
    const first = f.c.connect(f.provider); await f.c.connect(f.provider);
    expect(f.provider.request).toHaveBeenCalledTimes(1);
    f.c.stop(); release([ETH]); await first;
    expect(f.events.size).toBe(0); expect(f.c.getSnapshot().evmAccount).toBeNull(); expect(f.c.getSnapshot().busy).toBe(false);
  });
  test('a wallet that remains on another network is not accepted as connected', async () => {
    const f = setup();
    f.provider.request.mockImplementation(async ({ method }) => method === 'eth_chainId' ? '0x1' : [ETH]);
    await f.c.connect(f.provider);
    expect(f.c.getSnapshot().evmAccount).toBeNull(); expect(f.c.getSnapshot().error).toBe('move.wrongNetwork'); f.c.stop();
  });
});
describe('move capability', () => {
  test('without the release fee settings, review and route checks refuse before any wallet or route read', async () => {
    const f = setup(); vi.mocked(f.chain.ready).mockReturnValue(false);
    for (const direction of ['in', 'out'] as const) {
      f.c.setForm({ direction }); await f.c.review();
      expect(f.c.getSnapshot().review).toBeNull(); expect(f.c.getSnapshot().error).toBe('move.upgradeRequired');
    }
    await expect(f.c.checkRoute('USDT')).rejects.toThrow('move.upgradeRequired');
    expect(f.chain.route).not.toHaveBeenCalled(); expect(f.chain.send).not.toHaveBeenCalled();
  });
  test('a move review states the delivery window that goes into the call (testnet: none, 0)', async () => {
    const f = setup(); f.c.setForm({ direction: 'out' }); await f.c.review();
    expect(f.c.getSnapshot().review?.timeoutSeconds).toBe(0); expect(SEPOLIA.timeoutSeconds).toBe(0);
  });
});
describe('Ethereum wallet changes (M4)', () => {
  const OTHER = `0x${'ab'.repeat(20)}`;
  const fire = (f: ReturnType<typeof setup>, name: string, arg: unknown) => (f.events.get(name) as unknown as (x: unknown) => void)(arg);
  function onChain(f: ReturnType<typeof setup>, start = '0xaa36a7', o: { switchError?: unknown; accountsError?: boolean } = {}) {
    let chain = start;
    f.provider.request.mockImplementation(async ({ method }) => {
      if (method === 'eth_chainId') return chain;
      if (method === 'wallet_switchEthereumChain') { if (o.switchError) throw o.switchError; chain = '0xaa36a7'; return null; }
      if (method === 'eth_accounts' && o.accountsError) throw new Error('locked');
      return [ETH];
    });
    return { set: (c: string) => { chain = c; } };
  }
  test('an account change mid-review closes the review and adopts the new account; the same account changes nothing', async () => {
    const f = setup(); await f.c.connect(f.provider, 'MetaMask');
    expect(f.c.getSnapshot()).toMatchObject({ evmAccount: ETH, evmWallet: 'MetaMask' });
    await f.c.review(); expect(f.c.getSnapshot().review).not.toBeNull();
    const before = f.c.getSnapshot(); fire(f, 'accountsChanged', [ETH]); expect(f.c.getSnapshot()).toBe(before);
    fire(f, 'accountsChanged', [OTHER]);
    expect(f.c.getSnapshot()).toMatchObject({ review: null, evmAccount: address(OTHER), error: 'move.evmAccountChanged' });
    fire(f, 'accountsChanged', ['not an address']);
    expect(f.c.getSnapshot()).toMatchObject({ evmAccount: null, evmWallet: null, error: 'move.evmWalletAddress' });
    expect(f.events.size).toBe(0); f.c.stop();
  });
  test('a network change blocks review until the wallet is back; then the account is read again', async () => {
    const f = setup(); onChain(f); await f.c.connect(f.provider); await f.c.review();
    fire(f, 'chainChanged', '0x1');
    expect(f.c.getSnapshot()).toMatchObject({ evmWrongChain: true, review: null, error: 'move.wrongNetwork' });
    await f.c.review(); expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'move.wrongNetwork' });
    fire(f, 'chainChanged', 'garbage'); expect(f.c.getSnapshot().evmWrongChain).toBe(true);
    fire(f, 'chainChanged', '0xaa36a7'); await flush();
    expect(f.c.getSnapshot()).toMatchObject({ evmWrongChain: false, evmAccount: ETH, error: null });
    await f.c.review(); expect(f.c.getSnapshot().review).not.toBeNull(); f.c.stop();
  });
  test('back on the right network but the account cannot be read: disconnected; a newer change wins over a late read', async () => {
    const f = setup(); onChain(f, '0xaa36a7', { accountsError: false }); await f.c.connect(f.provider);
    onChain(f, '0xaa36a7', { accountsError: true });
    fire(f, 'chainChanged', '0xaa36a7'); await flush();
    expect(f.c.getSnapshot()).toMatchObject({ evmAccount: null, error: 'move.evmDisconnected' });
    const g = setup(); await g.c.connect(g.provider);
    let release!: (v: string[]) => void;
    g.provider.request.mockImplementation(() => new Promise((r) => { release = r; }));
    fire(g, 'chainChanged', '0xaa36a7'); fire(g, 'chainChanged', '0x1'); release([OTHER]); await flush();
    expect(g.c.getSnapshot()).toMatchObject({ evmWrongChain: true, evmAccount: ETH });
    const h = setup(); await h.c.connect(h.provider);
    let fail!: (e: Error) => void;
    h.provider.request.mockImplementation(() => new Promise((_r, rej) => { fail = rej; }));
    fire(h, 'chainChanged', '0xaa36a7'); fire(h, 'chainChanged', '0x1'); fail(new Error('late')); await flush();
    expect(h.c.getSnapshot()).toMatchObject({ evmWrongChain: true, evmAccount: ETH });
    f.c.stop(); g.c.stop(); h.c.stop();
  });
  test('"Switch to Sepolia": switches, reads the account; a refusal says so; other failures say wrong network', async () => {
    const f = setup(); const w = onChain(f); await f.c.connect(f.provider);
    w.set('0x1'); fire(f, 'chainChanged', '0x1');
    await f.c.switchEvmChain();
    expect(f.c.getSnapshot()).toMatchObject({ evmWrongChain: false, evmAccount: ETH, error: null, busy: false });
    onChain(f, '0x1', { switchError: { code: 4001 } }); fire(f, 'chainChanged', '0x1');
    await f.c.switchEvmChain(); expect(f.c.getSnapshot()).toMatchObject({ evmWrongChain: true, error: 'move.switchRejected' });
    f.provider.request.mockRejectedValue(new Error('wallet gone'));
    await f.c.switchEvmChain(); expect(f.c.getSnapshot().error).toBe('move.wrongNetwork');
    f.c.stop();
  });
  test('an empty account list after a manual switch drops the old wallet without waiting for an event', async () => {
    const f = setup();
    await f.c.connect(f.provider, 'Test');
    fire(f, 'chainChanged', '0x1');
    f.provider.request.mockImplementation(async ({ method }) => method === 'eth_chainId' ? '0xaa36a7' : []);
    await f.c.switchEvmChain();
    expect(f.c.getSnapshot()).toMatchObject({
      evmAccount: null, evmWallet: null, evmWrongChain: false, review: null, busy: false, error: 'move.evmDisconnected',
    });
    expect(f.events.size).toBe(0);
    f.provider.request.mockClear();
    await f.c.switchEvmChain();
    expect(f.provider.request).not.toHaveBeenCalled();
    expect(f.chain.send).not.toHaveBeenCalled();
    f.c.stop();
  });
  test.each(['empty', 'rejected'])('a late %s manual switch result cannot clear a newer account', async result => {
    const f = setup();
    await f.c.connect(f.provider, 'Test');
    fire(f, 'chainChanged', '0x1');
    f.provider.request.mockImplementation(async ({ method }) => {
      if (method === 'eth_chainId') return '0xaa36a7';
      if (method === 'eth_accounts') {
        fire(f, 'accountsChanged', [OTHER]);
        if (result === 'rejected') throw new Error('move.evmDisconnected');
      }
      return [];
    });
    await f.c.switchEvmChain();
    expect(f.c.getSnapshot()).toMatchObject({
      evmAccount: OTHER, evmWallet: 'Test', busy: false, review: null, error: 'move.evmAccountChanged',
    });
    expect(f.events.size).toBe(2);
    f.c.stop();
  });
  test('switching does nothing without a wallet, while busy, or after stop', async () => {
    const f = setup(); await f.c.switchEvmChain(); expect(f.provider.request).not.toHaveBeenCalled();
    await f.c.connect(f.provider); f.provider.request.mockClear();
    let release!: (v: unknown) => void;
    f.provider.request.mockImplementation(() => new Promise((r) => { release = r; }));
    const first = f.c.switchEvmChain(); await f.c.switchEvmChain();
    expect(f.provider.request).toHaveBeenCalledTimes(1);
    f.c.stop(); release('0xaa36a7'); await flush(); release([OTHER]); await first;
    expect(f.c.getSnapshot().evmWrongChain).toBe(false);
    const g = setup(); await g.c.connect(g.provider); g.provider.request.mockImplementation(async () => { g.c.stop(); throw new Error('closed'); });
    await g.c.switchEvmChain(); expect(g.c.getSnapshot().error).toBeNull();
    const h = setup(); await h.c.connect(h.provider);
    h.provider.request.mockImplementation(async ({ method }) => { if (method === 'eth_accounts') h.c.stop(); return method === 'eth_chainId' ? '0xaa36a7' : [OTHER]; });
    await h.c.switchEvmChain(); expect(h.c.getSnapshot().evmAccount).toBe(ETH);
  });
  test('stopped while reading the network of a wallet already on Sepolia: nothing attached', async () => {
    const f = setup(); f.provider.request.mockImplementation(async ({ method }) => { if (method === 'eth_chainId') f.c.stop(); return method === 'eth_chainId' ? '0xaa36a7' : [ETH]; });
    await f.c.connect(f.provider); expect(f.c.getSnapshot().evmAccount).toBeNull(); expect(f.events.size).toBe(0);
  });
  test('a declined network switch while connecting is reported as declined', async () => {
    const f = setup(); onChain(f, '0x1', { switchError: { code: 4001 } });
    await f.c.connect(f.provider); expect(f.c.getSnapshot()).toMatchObject({ evmAccount: null, error: 'move.switchRejected' }); f.c.stop();
  });
  test('Disconnect forgets the Ethereum wallet here; events from it or from a replaced wallet are ignored', async () => {
    const f = setup(); await f.c.connect(f.provider, 'Rabby');
    const oldAccounts = f.events.get('accountsChanged') as unknown as (x: unknown) => void;
    const oldChain = f.events.get('chainChanged') as unknown as (x: unknown) => void;
    f.c.disconnectEvm();
    expect(f.c.getSnapshot()).toMatchObject({ evmAccount: null, evmWallet: null, evmWrongChain: false, error: null });
    expect(f.events.size).toBe(0);
    const before = f.c.getSnapshot(); oldAccounts([OTHER]); oldChain('0x1'); expect(f.c.getSnapshot()).toBe(before);
    await f.c.connect(f.provider);
    const liveAccounts = f.events.get('accountsChanged') as unknown as (x: unknown) => void;
    const liveChain = f.events.get('chainChanged') as unknown as (x: unknown) => void;
    f.c.stop();
    const after = f.c.getSnapshot(); liveAccounts([OTHER]); liveChain('0x1'); expect(f.c.getSnapshot()).toBe(after);
  });
  test('a new signer object from the same extension keeps the move review; another extension for the same address closes it', async () => {
    const f = setup(); await f.c.connect(f.provider); f.c.setAccount({ address: ALICE, source: 'talisman', signer: { tag: 'first enable' } });
    f.c.setForm({ direction: 'out' }); await f.c.review();
    expect(f.c.getSnapshot().review).not.toBeNull();
    f.c.setAccount({ address: ALICE, source: 'talisman', signer: { tag: 'second enable' } });
    expect(f.c.getSnapshot().review).not.toBeNull();
    f.c.setAccount({ address: ALICE, source: 'subwallet-js', signer: { tag: 'another extension' } });
    expect(f.c.getSnapshot().review).toBeNull(); f.c.stop();
  });
});


test('a finished outbound move without its source block gets one lookup for the explorer link', async () => {
  const f = setup();
  f.c.setForm({ direction: 'out' });
  await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
  const sent = f.handlers(); sent.onSentBlock!(12); sent.onTxHash!(TX);
  vi.mocked(f.chain.source).mockResolvedValue({ state: 'sent', commitment: COMMITMENT, block: 12 });
  await f.c.poll();
  vi.mocked(f.evm.delivered).mockResolvedValue(true);
  await f.c.poll();
  expect(f.c.getSnapshot().record?.state).toBe('delivered');
  f.c.stop();

  const key = 'polkapool:v2:polkadex-testnet:moves';
  const saved = JSON.parse(f.storage.getItem(key)!) as Array<Record<string, unknown>>;
  delete saved[0]!.finalSource;
  f.storage.setItem(key, JSON.stringify(saved));
  const resumed = new MoveController(f.deps);
  vi.mocked(f.chain.source).mockResolvedValue({ state: 'sent', commitment: COMMITMENT, block: 12 });
  vi.mocked(f.chain.source).mockClear();
  resumed.start();
  await flush();
  // Reload does not read finished rows implicitly; the Activity row requests this repair when its link is missing.
  expect(f.chain.source).not.toHaveBeenCalled();
  const reloaded = resumed.getSnapshot().history[0]!;
  expect(await resumed.repairFinished(reloaded.id)).toBe('complete');
  expect(f.chain.source).toHaveBeenCalledTimes(1);
  expect(resumed.getSnapshot().history[0]).toMatchObject({ state: 'delivered', finalSource: { hash: TX, block: 12 } });
  resumed.stop();
});

const MOVES_KEY = 'polkapool:v2:polkadex-testnet:moves';
function finishedMoveStorage(patch: Partial<ReturnType<typeof savedMove>> = {}) {
  const storage = memoryStorage();
  storage.setItem(MOVES_KEY, encodeMoves([savedMove({ id: 'repair', state: 'delivered', ...patch })]));
  return storage;
}

test.each([
  ['missing', 'not-there', {}],
  ['inbound', 'repair', { form: { direction: 'in', asset: 'USDT', text: '1', recipient: ALICE } }],
  ['unfinished', 'repair', { state: 'source' }],
  ['unreadable', 'repair', { state: 'unreadable' }],
  ['missing hash', 'repair', { hash: null }],
  ['already positioned', 'repair', { finalSource: { hash: TX, block: 12 } }],
  ['ended', 'repair', { state: 'failed', ended: 'notSent' }],
  ['unpinned', 'repair', { route: { ...route, contract: ETH } }],
] as const)('finished move repair returns complete for %s records without reading', async (_name, id, patch) => {
  const f = setup(finishedMoveStorage(patch));
  vi.mocked(f.chain.source).mockClear();
  expect(await f.c.repairFinished(id)).toBe('complete');
  expect(f.chain.source).not.toHaveBeenCalled();
  f.c.stop();
});

test('finished move repair returns pending when the source has no authenticated block', async () => {
  const f = setup(finishedMoveStorage());
  vi.mocked(f.chain.source).mockResolvedValue({ state: 'pending' });
  expect(await f.c.repairFinished('repair')).toBe('pending');
  expect(f.c.getSnapshot().history[0]!.finalSource).toBeUndefined();
  f.c.stop();
});

test('finished move repair returns error after a source read failure', async () => {
  const f = setup(finishedMoveStorage());
  vi.mocked(f.chain.source).mockRejectedValue(new Error('offline'));
  expect(await f.c.repairFinished('repair')).toBe('error');
  f.c.stop();
});

test('finished move repair is busy while its source read is in flight', async () => {
  const f = setup(finishedMoveStorage());
  let release!: (value: { state: 'sent'; commitment: string; block: number }) => void;
  vi.mocked(f.chain.source).mockImplementation(() => new Promise((resolve) => { release = resolve; }));
  const first = f.c.repairFinished('repair'); await flush();
  expect(await f.c.repairFinished('repair')).toBe('busy');
  release({ state: 'sent', commitment: COMMITMENT, block: 12 });
  expect(await first).toBe('complete');
  expect(f.c.getSnapshot().history[0]).toMatchObject({ finalSource: { hash: TX, block: 12 }, state: 'delivered' });
  f.c.stop();
});

test('finished move repair drops a stale result after stop', async () => {
  const f = setup(finishedMoveStorage());
  let release!: (value: { state: 'sent'; commitment: string; block: number }) => void;
  vi.mocked(f.chain.source).mockImplementation(() => new Promise((resolve) => { release = resolve; }));
  const repair = f.c.repairFinished('repair'); await flush(); f.c.stop();
  release({ state: 'sent', commitment: COMMITMENT, block: 12 });
  expect(await repair).toBe('unavailable');
});

test('finished move repair refuses a stopped controller before reading', async () => {
  const f = setup(finishedMoveStorage()); f.c.stop();
  expect(await f.c.repairFinished('repair')).toBe('unavailable');
  expect(f.chain.source).not.toHaveBeenCalled();
});

test('a finished startup row still leaves automatic polling active for the next move', async () => {
  const f = setup(finishedMoveStorage());
  f.timers.runAll(); await flush();
  expect(f.chain.source).not.toHaveBeenCalled();
  f.c.setForm({ direction: 'out' });
  await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
  f.handlers().onSentBlock!(12); f.handlers().onTxHash!(TX);
  f.timers.runAll(); await flush();
  expect(f.chain.source).toHaveBeenCalledTimes(1);
  f.c.stop();
});

test('a delayed link repair leaves another tab’s replacement untouched', async () => {
  const f = setup(finishedMoveStorage());
  vi.mocked(f.chain.source).mockResolvedValue({ state: 'sent', commitment: COMMITMENT, block: 12 });
  const repair = f.c.repairFinished('repair');
  const replacement = encodeMoves([savedMove({ id: 'repair', state: 'delivered', hash: '0x' + '66'.repeat(32) })]);
  f.storage.setItem(MOVES_KEY, replacement);
  await repair;
  expect(f.storage.getItem(MOVES_KEY)).toBe(replacement);
  expect(f.c.getSnapshot().history[0]!.finalSource).toBeUndefined();
  f.c.stop();
});

test('a finished move ignores a block outside the signing window', async () => {
  const f = setup(finishedMoveStorage());
  vi.mocked(f.chain.source).mockResolvedValue({ state: 'failed', block: -1 });
  expect(await f.c.repairFinished('repair')).toBe('pending');
  expect(f.c.getSnapshot().history[0]!.finalSource).toBeUndefined();
  f.c.stop();
});

test('a link repair cannot write when unreadable journey recovery failed', async () => {
  const storage = finishedMoveStorage();
  storage.setItem('polkapool:v1:polkadex-testnet:journey', '{');
  const write = vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('full'); });
  const f = setup(storage);
  expect(f.c.getSnapshot().unreadableKept).toBe(false);
  write.mockClear();
  vi.mocked(f.chain.source).mockResolvedValue({ state: 'sent', commitment: COMMITMENT, block: 12 });
  expect(await f.c.repairFinished('repair')).toBe('unavailable');
  expect(write).not.toHaveBeenCalled();
  f.c.stop();
});

test('a confirmed outcome without a block never produces an explorer link', async () => {
  const f = setup(finishedMoveStorage());
  vi.mocked(f.chain.source).mockResolvedValue({ state: 'failed' });
  expect(await f.c.repairFinished('repair')).toBe('pending');
  f.c.stop();
});

test('repair only changes the matching receipt and preserves another tab’s extra move', async () => {
  const f = setup(finishedMoveStorage());
  vi.mocked(f.chain.source).mockResolvedValue({ state: 'failed', block: 12 });
  const repair = f.c.repairFinished('repair');
  const extra = savedMove({ id: 'extra', hash: '0x' + '66'.repeat(32) });
  f.storage.setItem(MOVES_KEY, encodeMoves([extra, savedMove({ id: 'repair', state: 'delivered' })]));
  expect(await repair).toBe('complete');
  const rows = JSON.parse(f.storage.getItem(MOVES_KEY)!);
  expect(rows[0]).toEqual(JSON.parse(encodeMoves([extra]))[0]);
  expect(rows[1]).toMatchObject({ finalSource: { block: 12, hash: TX }, state: 'delivered', amount: '1000000', received: '999900' });
  f.c.stop();
});

test('repair supports the legacy single receipt and only adds its position', async () => {
  const storage = memoryStorage();
  const original = savedMove({ id: 'repair', state: 'delivered' });
  storage.setItem('polkapool:v1:polkadex-testnet:move', encodeMoves([original]).slice(1, -1));
  const f = setup(storage);
  vi.mocked(f.chain.source).mockResolvedValue({ state: 'failed', block: 12 });
  expect(await f.c.repairFinished('repair')).toBe('complete');
  expect(storage.getItem(MOVES_KEY)).toBe(encodeMoves([{ ...original, finalSource: { hash: TX, block: 12 } }]));
  f.c.stop();
});

test.each(['', '[]', '{', encodeMoves([savedMove(), savedMove()])])('repair refuses removed or ambiguous storage %#', async raw => {
  const f = setup(finishedMoveStorage());
  vi.mocked(f.chain.source).mockResolvedValue({ state: 'failed', block: 12 });
  const repair = f.c.repairFinished('repair');
  f.storage.setItem(MOVES_KEY, raw);
  expect(await repair).toBe('unavailable');
  expect(f.storage.getItem(MOVES_KEY)).toBe(raw);
  f.c.stop();
});

test('a link cannot grow valid history beyond the reload limit', async () => {
  const storage = finishedMoveStorage();
  const row = JSON.parse(storage.getItem(MOVES_KEY)!)[0];
  row.extra = '';
  row.extra = 'x'.repeat(2_000_000 - JSON.stringify([row]).length);
  const raw = JSON.stringify([row]);
  storage.setItem(MOVES_KEY, raw);
  const f = setup(storage);
  vi.mocked(f.chain.source).mockResolvedValue({ state: 'failed', block: 12 });
  expect(await f.c.repairFinished('repair')).toBe('unavailable');
  expect(f.storage.getItem(MOVES_KEY) === raw).toBe(true);
  expect(f.c.getSnapshot().history[0]!.finalSource).toBeUndefined();
  f.c.stop();
});
