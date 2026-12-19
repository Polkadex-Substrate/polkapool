import { describe, expect, test, vi } from 'vitest';
import { tKey } from '../../src/copy/en.ts';
import { MoveController } from '../../src/features/bridge/controller.ts';
import { getAmountOut } from '../../src/core/amm/formula.ts';
import { minReceived } from '../../src/core/amm/protection.ts';
import { P, R_PDEX, R_USDT, flush, headAt } from '../helpers/fakeSession.ts';
import { ALICE, BOB, COMMITMENT, ETH, TX, market, moveSetup } from '../helpers/moveSetup.ts';
import { parseMoves, encodeMoves } from '../../src/features/bridge/history.ts';
import { TESTNET } from '../../src/config/networks.ts';

const quoteOut = (pdex: bigint) => { const r = getAmountOut(pdex, R_PDEX, R_USDT); if (!r.ok) throw new Error('quote'); return r.value; };
// The move fee (100) and the USDT wallet minimum (1) stay out of what is sent.
const q10 = quoteOut(10n * P), min10 = minReceived(q10, 50), send10 = min10 - 100n - 1n;

describe('the one-approval sell is offered only behind its flag and capabilities (FR-R4)', () => {
  test('testnet today: the flag is off, so the staged two-approval path is used', () => {
    const f = moveSetup(); f.c.setForm({ direction: 'out' }); f.c.setWorkspace({ swapFirst: true });
    expect(f.c.sellAsOneApproval()).toBe(false); expect(f.c.sellMode()).toBe(false); f.c.stop();
  });
  test.each([
    ['batch call missing', { capabilities: { batchAll: { ok: false as const, reason: 'cap.batchMissing' } } }],
    ['move call missing', { capabilities: { hftSend: { ok: false as const, reason: 'cap.moveMissing' } } }],
    ['sell route flag off', { net: { features: { ...TESTNET.features, sellAsOneApproval: true, routeSell: false } } }],
  ])('%s keeps it off', (_name, o) => {
    const f = moveSetup({ sell: true, ...o }); expect(f.c.sellAsOneApproval()).toBe(false); f.c.stop();
  });
  test('a runtime without the move fee settings or without the batch adapter keeps it off', () => {
    const f = moveSetup({ sell: true }); expect(f.c.sellAsOneApproval()).toBe(true);
    vi.mocked(f.chain.ready).mockReturnValue(false); expect(f.c.sellAsOneApproval()).toBe(false);
    vi.mocked(f.chain.ready).mockReturnValue(true); delete f.chain.sendSell; expect(f.c.sellAsOneApproval()).toBe(false); f.c.stop();
  });
  test('only "swap first" towards USDT out of Polkadex is a sell', () => {
    const f = moveSetup({ sell: true }); expect(f.c.sellMode()).toBe(true);
    f.c.setWorkspace({ swapFirst: false }); expect(f.c.sellMode()).toBe(false);
    f.c.setWorkspace({ swapFirst: true }); f.c.setForm({ asset: 'PDEX' }); expect(f.c.sellMode()).toBe(false);
    f.c.setForm({ asset: 'USDT', direction: 'in' }); expect(f.c.sellMode()).toBe(false); f.c.stop();
  });
});

describe('sell review: one batch of the exact-in swap and a move of the minimum (FR-R4)', () => {
  test('the review sends the protected minimum less the move fee, and states what stays behind', async () => {
    const f = moveSetup({ sell: true }); await f.c.review();
    const r = f.c.getSnapshot().review!;
    expect(r.sell).toMatchObject({ amountIn: 10n * P, quoteOut: q10, minOut: min10, leftover: q10 - send10 - 100n, protectionBps: 50 });
    expect(r).toMatchObject({ amount: send10, received: send10, tokenFee: 100n, networkFee: 20000n, recipient: ETH });
    const plan = vi.mocked(f.chain.describeSell!).mock.calls[0]![0];
    expect(plan.swap).toMatchObject({ kind: 'exactIn', path: ['Native', { WithId: '777001' }], amountIn: 10n * P, amountOutMin: min10, sendTo: ALICE, keepAlive: true });
    expect(plan.move).toMatchObject({ assetId: '777001', destination: { Evm: 11155111 }, recipient: ETH, amount: send10, timeout: 0 });
    expect(r.callHex).toBe(vi.mocked(f.chain.describeSell!).mock.results[0]!.value); expect(f.chain.describe).not.toHaveBeenCalled(); f.c.stop();
  });
  test('the move fee collector pays no fee, so it sends the whole minimum', async () => {
    const f = moveSetup({ sell: true, account: BOB }); await f.c.review();
    expect(f.c.getSnapshot().review).toMatchObject({ tokenFee: 0n, amount: min10 - 1n }); f.c.stop();
  });
  test.each([
    ['no head yet', (f: ReturnType<typeof moveSetup>) => f.c.observeSwap(market({ head: null })), 'move.priceCheck'],
    ['invalid price protection', (f: ReturnType<typeof moveSetup>) => f.c.observeSwap(market({ protectionError: 'protection.custom' })), 'move.priceCheck'],
    ['no cross-check yet', (f: ReturnType<typeof moveSetup>) => f.c.observeSwap(market({ crossCheck: null })), 'move.priceCheck'],
    ['cross-check mismatch', (f: ReturnType<typeof moveSetup>) => f.c.observeSwap(market({ crossCheck: { result: 'mismatch', reference: null, agreeing: 0, at: 1, excluded: [] } })), 'move.priceCheck'],
    ['price far from the reference', (f: ReturnType<typeof moveSetup>) => f.c.observeSwap(market({ crossCheck: { result: 'match', reference: { number: 10, reserves: [R_PDEX, R_USDT * 2n] }, agreeing: 1, at: 10, excluded: [] } })), 'move.priceCheck'],
    ['large price change', (f: ReturnType<typeof moveSetup>) => f.c.setForm({ text: '200000' }), 'move.sellImpact'],
    ['too small to arrive', (f: ReturnType<typeof moveSetup>) => f.c.setForm({ text: '0.0000001' }), 'move.sellTooSmall'],
    ['not a number', (f: ReturnType<typeof moveSetup>) => f.c.setForm({ text: 'x' }), 'move.amountInvalid'],
    ['sell route paused', (f: ReturnType<typeof moveSetup>) => f.routeHalt(), 'move.paused'],
    ['not enough PDEX', (f: ReturnType<typeof moveSetup>) => f.f.setBalances({ native: { free: 11n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'none' } }), 'move.balance'],
    ['frozen USDT', (f: ReturnType<typeof moveSetup>) => f.f.setBalances({ native: { free: 1000n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'Frozen' } }), 'move.receivingBalance'],
    ['above the cap', (f: ReturnType<typeof moveSetup>) => { f.deps.net = { ...f.deps.net, bridge: { ...f.deps.net.bridge!, advisoryCaps: { in: { PDEX: null, USDT: null }, out: { PDEX: null, USDT: 1_000_000n } } } }; }, 'move.capExceeded'],
    ['listed recipient', (f: ReturnType<typeof moveSetup>) => { f.deps.net = { ...f.deps.net, bridge: { ...f.deps.net.bridge!, blockListCheck: { PDEX: false, USDT: true } } }; vi.spyOn(f.evm, 'blockList').mockImplementation(async (_t, who) => who === ETH ? 'listed' : 'clear'); }, 'move.recipientListed'],
  ] as const)('refuses before any approval: %s', async (_name, change, error) => {
    const f = moveSetup({ sell: true }); change(f);
    await f.c.review();
    expect(f.c.getSnapshot()).toMatchObject({ review: null, error });
    expect(f.chain.sendSell).not.toHaveBeenCalled();
    if (error === 'move.receivingBalance') {
      expect(tKey(f.c.getSnapshot().error!, {}, 'move.unavailable')).toBe(
        'The Polkadex wallet cannot accept this amount. Check its token status. For a new wallet, check how much PDEX you need.');
    }
    f.c.stop();
  });
  test('a quote that does not match the local recompute is refused', async () => {
    const f = moveSetup({ sell: true }); vi.spyOn(f.deps.session, 'quote').mockResolvedValue('no-quote');
    await f.c.review(); expect(f.c.getSnapshot().error).toBe('move.priceCheck');
    const real = await f.f.session.quote({ kind: 'exactIn', from: 'Native', to: { WithId: '777001' }, amount: 10n * P }, headAt(10));
    vi.mocked(f.deps.session.quote).mockResolvedValue({ ...(real as object), consistency: 'mismatch' } as never);
    await f.c.review(); expect(f.c.getSnapshot().error).toBe('move.priceCheck'); f.c.stop();
  });
  test('without independent endpoints a configured single-source cap still applies', async () => {
    const f = moveSetup({ sell: true }); f.deps.net = { ...f.deps.net, limits: { ...f.deps.net.limits, singleSourceSwapCapUsdt: 1_000_000n } };
    await f.c.review(); expect(f.c.getSnapshot().error).toBe('move.priceCheck'); f.c.stop();
  });
});

describe('sell approval and tracking (FR-R4)', () => {
  test('one approval of the reviewed batch; the record keeps what the leftover is computed from', async () => {
    const f = moveSetup({ sell: true }); await f.c.review(); const reviewed = f.c.getSnapshot().review!;
    f.c.confirmRecipient(true); await f.c.confirm();
    expect(f.chain.sendSell).toHaveBeenCalledOnce(); expect(f.chain.send).not.toHaveBeenCalled();
    const [plan, hex] = vi.mocked(f.chain.sendSell!).mock.calls[0]!;
    expect(hex).toBe(reviewed.callHex); expect(plan.swap.amountOutMin).toBe(min10); expect(plan.move.amount).toBe(send10);
    expect(f.c.getSnapshot().record).toMatchObject({ state: 'unknown', amount: send10.toString(), callHex: reviewed.callHex,
      sell: { amountIn: (10n * P).toString(), minOut: min10.toString(), quoteOut: q10.toString(), tokenFee: '100', actualOut: null, leftover: null } }); f.c.stop();
  });
  test('a better price at approval keeps the reviewed call; a worse one asks for a new review and sends nothing', async () => {
    const f = moveSetup({ sell: true }); await f.c.review(); const reviewed = f.c.getSnapshot().review!;
    f.f.setReserves([R_PDEX, R_USDT + 1_000_000n]); f.c.confirmRecipient(true); await f.c.confirm();
    expect(vi.mocked(f.chain.sendSell!).mock.calls[0]![1]).toBe(reviewed.callHex);
    const g = moveSetup({ sell: true }); await g.c.review();
    g.f.setReserves([R_PDEX, R_USDT - 1_000_000n]); g.c.confirmRecipient(true); await g.c.confirm();
    expect(g.chain.sendSell).not.toHaveBeenCalled(); expect(g.c.getSnapshot().error).toBe('move.changed');
    expect(g.c.getSnapshot().review!.sell!.minOut).toBeLessThan(min10); f.c.stop(); g.c.stop();
  });
  test('the leftover is the executed swap minus what was sent minus the move fee, read from the finalized events', async () => {
    const f = moveSetup({ sell: true }); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    f.sellHandlers().onTxHash!(TX);
    vi.mocked(f.chain.source).mockResolvedValue({ state: 'sent', commitment: COMMITMENT, swapOut: q10 + 5n, sentAmount: send10 });
    await f.c.poll();
    expect(vi.mocked(f.chain.source).mock.calls.at(-1)).toEqual([TX, 10, f.c.getSnapshot().record!.callHex, ALICE, true]);
    expect(f.c.getSnapshot().record).toMatchObject({ state: 'delivery', sell: { actualOut: (q10 + 5n).toString(), leftover: (q10 + 5n - send10 - 100n).toString() } }); f.c.stop();
  });
  test.each([
    ['the amount sent differs from the reviewed one', { swapOut: q10, sentAmount: send10 - 1n }],
    ['the swap amount is missing', { sentAmount: send10 }],
    ['the result would be negative', { swapOut: send10, sentAmount: send10 }],
  ])('the leftover is unknown, never guessed, when %s', async (_name, facts) => {
    const f = moveSetup({ sell: true }); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm(); f.sellHandlers().onTxHash!(TX);
    vi.mocked(f.chain.source).mockResolvedValue({ state: 'sent', commitment: COMMITMENT, ...facts });
    await f.c.poll(); expect(f.c.getSnapshot().record).toMatchObject({ state: 'delivery', sell: { leftover: null } }); f.c.stop();
  });
  test('a failed batch (interrupted or a failed item) is a failed sell: nothing was sold or moved', async () => {
    const f = moveSetup({ sell: true }); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm(); f.sellHandlers().onTxHash!(TX);
    vi.mocked(f.chain.source).mockResolvedValue({ state: 'failed' }); await f.c.poll();
    expect(f.c.getSnapshot().record).toMatchObject({ state: 'failed', sell: { leftover: null } }); f.c.stop();
  });
  test('a wallet rejection fails it; an interrupted broadcast after the wallet stays unknown', async () => {
    const f = moveSetup({ sell: true }); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    f.sellHandlers().emit({ type: 'walletRejected' }); expect(f.c.getSnapshot()).toMatchObject({ record: { state: 'failed' }, error: 'move.walletCancelled' });
    expect(tKey(f.c.getSnapshot().error!, {}, 'move.unavailable')).toBe('The wallet did not connect or approve this step.');
    const g = moveSetup({ sell: true }); await g.c.review();
    vi.mocked(g.chain.sendSell!).mockImplementation((_p, _hex, _a, h) => { h.onWalletRequest!(); throw new Error('lost'); });
    g.c.confirmRecipient(true); await g.c.confirm(); expect(g.c.getSnapshot().record?.state).toBe('unknown'); f.c.stop(); g.c.stop();
  });
  test('reload mid-batch: the saved record resumes tracking and recomputes the leftover from the chain', async () => {
    const f = moveSetup({ sell: true }); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm(); f.sellHandlers().onTxHash!(TX); f.c.stop();
    const g = moveSetup({ sell: true, storage: f.storage }); await flush();
    expect(g.c.getSnapshot().record).toMatchObject({ state: 'source', hash: TX, sell: { minOut: min10.toString(), actualOut: null } });
    vi.mocked(g.chain.source).mockResolvedValue({ state: 'sent', commitment: COMMITMENT, swapOut: q10, sentAmount: send10 });
    await g.c.poll(); expect(g.c.getSnapshot().record?.sell?.leftover).toBe((q10 - send10 - 100n).toString());
    expect(g.chain.sendSell).not.toHaveBeenCalled(); g.c.stop();
    const before = moveSetup({ sell: true }); await before.c.review(); before.c.confirmRecipient(true); await before.c.confirm(); before.c.stop();
    const after = new MoveController(before.deps);
    expect(after.getSnapshot().record).toMatchObject({ state: 'unknown', hash: null, sell: { leftover: null } });
  });
});

describe('saved sell records (FR-R4)', () => {
  const base = async () => { const f = moveSetup({ sell: true }); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm(); f.sellHandlers().onTxHash!(TX);
    vi.mocked(f.chain.source).mockResolvedValue({ state: 'sent', commitment: COMMITMENT, swapOut: q10, sentAmount: send10 }); await f.c.poll(); f.c.stop();
    return JSON.parse(encodeMoves([f.c.getSnapshot().record!]))[0]; };
  test('import keeps what the sale was but recomputes what happened', async () => {
    const row = await base(); expect(row.sell.leftover).not.toBeNull();
    const parsed = parseMoves(JSON.stringify(row), TESTNET);
    expect(parsed.records[0]!.sell).toEqual({ ...row.sell, actualOut: null, leftover: null }); expect(parsed.records[0]!.state).toBe('source');
    expect(parseMoves(JSON.stringify({ ...row, sell: null }), TESTNET).records[0]!.sell).toBeNull();
  });
  test.each([
    ['not an object', 1], ['amountIn', { amountIn: 1 }], ['minOut', { minOut: '-1' }], ['quoteOut', { quoteOut: 'x' }], ['tokenFee', { tokenFee: '01' }],
  ])('a malformed sale (%s) is rejected', async (_name, change) => {
    const row = await base(); const sell = typeof change === 'object' ? { ...row.sell, ...change } : change;
    expect(parseMoves(JSON.stringify({ ...row, sell }), TESTNET).rejected).toBe(1);
  });
  test('a sale must be a USDT move out of Polkadex', async () => {
    const row = await base();
    expect(parseMoves(JSON.stringify({ ...row, form: { ...row.form, asset: 'PDEX' }, route: { ...row.route, asset: 'PDEX', assetId: '0', localDecimals: 12 } }), TESTNET).rejected).toBe(1);
  });
});

describe('sell review fixes: last checks before the wallet (FR-R4)', () => {
  test('the sell route kill switch is read again right before the wallet opens', async () => {
    const f = moveSetup({ sell: true }); await f.c.review();
    vi.mocked(f.chain.head).mockImplementation(async () => { f.routeHalt(); return 10; });
    f.c.confirmRecipient(true); await f.c.confirm(); expect(f.chain.sendSell).not.toHaveBeenCalled(); expect(f.c.getSnapshot().error).toBe('move.paused'); f.c.stop();
  });
  test('approval runs a fresh price cross-check, like the swap screen does', async () => {
    const f = moveSetup({ sell: true }); await f.c.review();
    f.f.setCrossCheck({ result: 'mismatch' }); f.c.confirmRecipient(true); await f.c.confirm();
    expect(f.chain.sendSell).not.toHaveBeenCalled(); expect(f.c.getSnapshot().error).toBe('move.priceCheck');
    const g = moveSetup({ sell: true }); await g.c.review();
    vi.spyOn(g.deps.session, 'crossCheck').mockRejectedValue(new Error('offline')); g.c.confirmRecipient(true); await g.c.confirm();
    expect(g.chain.sendSell).not.toHaveBeenCalled(); expect(g.c.getSnapshot().error).toBe('move.priceCheck'); f.c.stop(); g.c.stop();
  });
});
test('the last synchronous check inside the wallet request also reads the sell route switch', async () => {
  const f = moveSetup({ sell: true }); f.deps.hasRecentStatus = () => true; await f.c.review();
  vi.mocked(f.chain.sendSell!).mockImplementation((_p, _hex, _a, h) => { f.routeHalt(); h.beforeWallet!(); return { cancelWatch() {}, done: Promise.resolve() }; });
  f.c.confirmRecipient(true); await f.c.confirm(); expect(f.c.getSnapshot()).toMatchObject({ error: 'err.approvalPaused.main', record: { state: 'failed' } }); f.c.stop();
});
