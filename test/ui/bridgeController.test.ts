import { describe, expect, test, vi } from 'vitest';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { MoveController, type MoveDeps } from '../../src/features/bridge/controller.ts';
import { EvmBridge, type Eip1193, type EvmQuote } from '../../src/bridge/evm.ts';
import type { BridgeChain, Route } from '../../src/bridge/polkadex.ts';
import type { SendHandlers } from '../../src/chain/swapSession.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';

const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const ALICE = encodeSs58(new Uint8Array(32).fill(7), hash), BOB = encodeSs58(new Uint8Array(32).fill(8), hash);
const ETH = `0x${'11'.repeat(20)}`, CONTRACT = `0x${'22'.repeat(20)}`, TX = `0x${'33'.repeat(32)}`, COMMITMENT = `0x${'44'.repeat(32)}`;
const route: Route = { asset: 'USDT', assetId: '777001', contract: CONTRACT, localDecimals: 6, evmDecimals: 6, tokenFee: 100n, collector: BOB, spec: 394 };
function setup(storage = memoryStorage()) {
  const f = fakeSession(), timers = manualTimers();
  let handlers: SendHandlers | null = null;
  let allowed = true;
  const chain: BridgeChain = {
    route: vi.fn(async () => ({ ...route })), describe: vi.fn(() => '0x4800'), fee: vi.fn(async () => 10000n), head: vi.fn(async () => 10),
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
  const deps: MoveDeps = { net: TESTNET, session: { ...f.session, bridge: chain }, evm, hash, storage, now: () => 1000, randomId: () => 'record',
    allowed: () => allowed, routeAllowed: () => allowed, ...timers };
  const c = new MoveController(deps); c.start(); c.setAccount({ address: ALICE, signer: {} }); c.setForm({ asset: 'USDT', text: '1', recipient: ETH });
  return { c, chain, evm, provider, deps, storage, q, events, handlers: () => handlers!, halt() { allowed = false; } };
}
describe('move review, submission and resume', () => {
  test('outbound review uses the exact asset and fees; double clicks never send twice', async () => {
    const f = setup(); f.c.setForm({ direction: 'out' }); await f.c.review();
    const r = f.c.getSnapshot().review!;
    expect(r.plan).toMatchObject({ assetId: '777001', destination: { Evm: 11155111 }, amount: 1000000n, callData: null, recipient: ETH, relayerFee: 0n });
    expect(r.tokenFee).toBe(100n); expect(r.callHex).toBe('0x4800');
    await Promise.all([f.c.confirm(), f.c.confirm()]);
    expect(f.chain.send).toHaveBeenCalledTimes(1);
    f.handlers().onTxHash!(TX);
    expect(f.c.getSnapshot().record?.state).toBe('source');
    await f.c.review(); await f.c.confirm(); expect(f.chain.send).toHaveBeenCalledTimes(1);
    f.c.stop();
  });
  test('changing the receiving wallet invalidates review even during async preflight', async () => {
    const f = setup(); f.c.setForm({ direction: 'out' }); await f.c.review();
    let release!: () => void;
    vi.mocked(f.chain.route).mockImplementation(async () => { await new Promise<void>((r) => { release = r; }); return route; });
    const pending = f.c.confirm(); await flush();
    f.c.setAccount({ address: BOB, signer: {} }); release(); await pending;
    expect(f.chain.send).not.toHaveBeenCalled(); expect(f.c.getSnapshot().review).toBeNull(); f.c.stop();
  });
  test('fee changes and a status halt require another review or refuse signing', async () => {
    const f = setup(); f.c.setForm({ direction: 'out' }); await f.c.review();
    vi.mocked(f.chain.route).mockResolvedValue({ ...route, tokenFee: 200n }); await f.c.confirm();
    expect(f.chain.send).not.toHaveBeenCalled(); expect(f.c.getSnapshot().error).toBe('move.changed');
    expect(f.c.getSnapshot().review?.tokenFee).toBe(200n);
    f.halt(); await f.c.confirm(); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
  test('a missing route or wrong pool token fails before any wallet approval', async () => {
    const f = setup(); f.c.setForm({ direction: 'out' });
    vi.mocked(f.chain.route).mockRejectedValue(new Error('move.notRegistered')); await f.c.review();
    expect(f.c.getSnapshot().review).toBeNull(); expect(f.c.getSnapshot().error).toBe('move.notRegistered'); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
  test('inbound approval is an independent transaction and never automatically sends tokens', async () => {
    const f = setup(); await f.c.connect(f.provider);
    vi.mocked(f.evm.quote).mockResolvedValue({ ...f.q, approval: { ...f.q.send, data: '0xccdd' } });
    await f.c.review(); await f.c.confirm();
    expect(f.c.getSnapshot().record?.approval).toBe(true); expect(f.evm.send).toHaveBeenCalledTimes(1);
    vi.mocked(f.evm.receipt).mockResolvedValue({ status: '0x1' }); await f.c.poll();
    expect(f.c.getSnapshot().record?.state).toBe('approved'); expect(f.evm.send).toHaveBeenCalledTimes(1);
    vi.mocked(f.evm.quote).mockResolvedValue(f.q); await f.c.review();
    expect(f.c.getSnapshot().review?.evm?.approval).toBeNull(); expect(f.evm.send).toHaveBeenCalledTimes(1);
    f.c.stop();
  });
  test('Ethereum accountsChanged cancels review, and zero fee/unknown fee are distinct', async () => {
    const f = setup(); await f.c.connect(f.provider); await f.c.review();
    expect(f.c.getSnapshot().review).not.toBeNull(); f.events.get('accountsChanged')!();
    expect(f.c.getSnapshot().review).toBeNull(); await f.c.confirm(); expect(f.evm.send).not.toHaveBeenCalled();
    await f.c.connect(f.provider); vi.mocked(f.evm.quote).mockRejectedValue(new Error('move.feeUnavailable'));
    await f.c.review(); expect(f.c.getSnapshot().error).toBe('move.feeUnavailable'); f.c.stop();
  });
  test('source success waits for destination receipt; reload re-verifies source and never resends', async () => {
    const f = setup(); await f.c.connect(f.provider); await f.c.review(); await f.c.confirm();
    vi.mocked(f.evm.sent).mockResolvedValue(COMMITMENT); await f.c.poll();
    expect(f.c.getSnapshot().record?.state).toBe('delivery');
    vi.mocked(f.chain.delivered).mockResolvedValue(true); await f.c.poll(); expect(f.c.getSnapshot().record?.state).toBe('delivered');
    f.c.stop();
    const resumed = new MoveController(f.deps);
    expect(resumed.getSnapshot().record?.state).toBe('source'); expect(resumed.getSnapshot().record?.commitment).toBeNull();
    resumed.start(); await flush(); expect(resumed.getSnapshot().record?.state).toBe('delivered');
    expect(f.evm.send).toHaveBeenCalledTimes(1); resumed.stop();
  });
  test('wallet rejection is retryable; a lost broadcast response stays unknown, not failed', async () => {
    const f = setup(); await f.c.connect(f.provider); await f.c.review();
    vi.mocked(f.evm.send).mockRejectedValue(Object.assign(new Error('rejected'), { code: 4001 })); await f.c.confirm();
    expect(f.c.getSnapshot().record?.state).toBe('failed'); await f.c.review();
    vi.mocked(f.evm.send).mockRejectedValue(new Error('connection lost')); await f.c.confirm();
    expect(f.c.getSnapshot().record?.state).toBe('unknown'); expect(f.c.pending()).toBe(true);
    f.c.recoverHash(TX); expect(f.c.getSnapshot().record?.hash).toBe(TX); f.c.stop();
  });
  test('insufficient PDEX for fees blocks both sending and opening the review', async () => {
    const f = setup(); f.c.setForm({ direction: 'out' });
    vi.mocked(f.chain.fee).mockResolvedValue(10n ** 30n); await f.c.review();
    expect(f.c.getSnapshot().error).toBe('move.balance'); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
  test('a cancelled request stays retryable after reload; it never becomes a pending transaction', async () => {
    const f = setup(); await f.c.connect(f.provider); await f.c.review();
    vi.mocked(f.evm.send).mockRejectedValue(Object.assign(new Error('rejected'), { code: 4001 }));
    await f.c.confirm(); f.c.stop();
    const resumed = new MoveController(f.deps);
    expect(resumed.getSnapshot().record?.state).toBe('failed');
    expect(resumed.pending()).toBe(false);
    expect(f.evm.send).toHaveBeenCalledTimes(1);
  });
  test('a failure before Ethereum submission is retryable and did not open a signing request', async () => {
    const f = setup(); await f.c.connect(f.provider); await f.c.review();
    vi.mocked(f.evm.send).mockRestore(); // real adapter sees wrong RPC chain before requesting a transaction
    f.provider.request.mockClear(); await f.c.confirm();
    expect(f.provider.request).not.toHaveBeenCalled();
    expect(f.c.getSnapshot().record?.state).toBe('failed');
    expect(f.c.pending()).toBe(false); f.c.stop();
  });
  test('Polkadex preparation failure is retryable, but a lost submission response stays pending', async () => {
    const f = setup(); f.c.setForm({ direction: 'out' }); await f.c.review(); await f.c.confirm();
    f.handlers().emit({ type: 'thrown', failure: { code: 'pool.Unknown' } });
    expect(f.c.getSnapshot().record?.state).toBe('failed');
    await f.c.review(); await f.c.confirm(); f.handlers().onWalletRequest!();
    f.handlers().emit({ type: 'thrown', failure: { code: 'pool.Unknown' } });
    expect(f.c.getSnapshot().record?.state).toBe('unknown');
    f.handlers().emit({ type: 'eraExpired' });
    expect(f.c.pending()).toBe(true); f.c.stop();
  });
  test.each(['account', 'cancel', 'halt', 'stop'])('the final Polkadex signing guard refuses after %s', async (change) => {
    const f = setup(); f.c.setForm({ direction: 'out' }); await f.c.review(); await f.c.confirm();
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
