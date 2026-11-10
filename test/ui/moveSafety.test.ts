import { describe, expect, test, vi } from 'vitest';
import { ALICE, CONTRACT, ETH, TOKEN, moveSetup } from '../helpers/moveSetup.ts';

// These routes use 12 local decimals; the testnet cap is in 6-decimal units.
const uncapped = { advisoryCaps: { in: { PDEX: null, USDT: null }, out: { PDEX: null, USDT: null } } };
const big = { native: { free: 10n ** 18n, reserved: 0n, frozen: 0n }, usdt: { balance: 10n ** 18n, status: 'Liquid' as const } };

describe('outbound amounts are rounded down to what Ethereum can receive (FR-B10)', () => {
  test('the review and the call both carry the rounded amount, and the typed amount is kept for display', async () => {
    const f = moveSetup({ route: { localDecimals: 12, evmDecimals: 6 }, bridge: uncapped }); f.f.setBalances(big);
    f.c.setForm({ direction: 'out', text: '1.0000001' }); await f.c.review();
    const r = f.c.getSnapshot().review!;
    expect(r).toMatchObject({ amount: 1_000_000_000_000n, received: 1_000_000n, typed: 1_000_000_100_000n });
    expect(r.plan?.amount).toBe(1_000_000_000_000n);
    expect(vi.mocked(f.chain.fee).mock.calls[0]![0].amount).toBe(1_000_000_000_000n);
    f.c.confirmRecipient(true); await f.c.confirm(); expect(f.c.getSnapshot().record).toMatchObject({ amount: '1000000000000', received: '1000000' });
    expect(vi.mocked(f.chain.send).mock.calls[0]![0].amount).toBe(1_000_000_000_000n); f.c.stop();
  });
  test('an exact amount is not marked as rounded', async () => {
    const f = moveSetup({ route: { localDecimals: 12, evmDecimals: 6 }, bridge: uncapped }); f.f.setBalances(big);
    f.c.setForm({ direction: 'out', text: '2' }); await f.c.review();
    expect(f.c.getSnapshot().review).toMatchObject({ amount: 2_000_000_000_000n, typed: 2_000_000_000_000n }); f.c.stop();
  });
  test('an amount that would arrive as nothing is refused before any approval, naming the smallest amount', async () => {
    const f = moveSetup({ route: { localDecimals: 12, evmDecimals: 6 }, bridge: uncapped }); f.f.setBalances(big);
    f.c.setForm({ direction: 'out', text: '0.0000009' }); await f.c.review();
    expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'move.roundsToZero', errorVars: { min: '0.000001 tUSDT' } });
    expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
  test('moving in still refuses an amount the receiving side cannot hold exactly', async () => {
    const f = moveSetup({ route: { evmDecimals: 12 } }); await f.c.connect(f.provider);
    f.c.setForm({ text: '0.000000000001' }); await f.c.review(); expect(f.c.getSnapshot().error).toBe('move.precision'); f.c.stop();
  });
});

describe('issuer block list before any approval (FR-B10)', () => {
  const supported = { blockListCheck: { PDEX: false, USDT: true } };
  test('a token not marked as supported shows "not checked" and makes no extra call', async () => {
    const f = moveSetup(); const spy = vi.spyOn(f.evm, 'blockList');
    f.c.setForm({ direction: 'out' }); await f.c.review();
    expect(f.c.getSnapshot().review?.blockList).toBe('notChecked');
    expect(spy.mock.calls.every((call) => call[2] === false)).toBe(true); f.c.stop();
  });
  test('a supported token checks the recipient and the token contract itself', async () => {
    const f = moveSetup({ bridge: supported }); const spy = vi.spyOn(f.evm, 'blockList').mockResolvedValue('clear');
    f.c.setForm({ direction: 'out' }); await f.c.review();
    expect(f.c.getSnapshot().review?.blockList).toBe('clear');
    expect(spy).toHaveBeenCalledWith(TOKEN, ETH, true); expect(spy).toHaveBeenCalledWith(TOKEN, CONTRACT, true); f.c.stop();
  });
  test.each([
    ['recipient', ETH, 'move.recipientListed'],
    ['token contract', CONTRACT, 'move.contractListed'],
  ])('a listed %s refuses the move with nothing to approve', async (_name, listed, error) => {
    const f = moveSetup({ bridge: supported });
    vi.spyOn(f.evm, 'blockList').mockImplementation(async (_token, who) => who === listed ? 'listed' : 'clear');
    f.c.setForm({ direction: 'out' }); await f.c.review();
    expect(f.c.getSnapshot()).toMatchObject({ review: null, error }); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
  test('a supported token whose answer cannot be read is not offered (no guessed pass)', async () => {
    const f = moveSetup({ bridge: supported }); vi.spyOn(f.evm, 'blockList').mockResolvedValue('notChecked');
    f.c.setForm({ direction: 'out' }); await f.c.review();
    expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'move.blockListUnavailable' }); f.c.stop();
  });
  test('moving in checks the sending Ethereum address before the token permission', async () => {
    const f = moveSetup({ bridge: supported }); await f.c.connect(f.provider);
    const spy = vi.spyOn(f.evm, 'blockList').mockResolvedValue('listed');
    await f.c.review();
    expect(spy).toHaveBeenCalledWith(TOKEN, ETH, true);
    expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'move.senderListed' }); expect(f.evm.send).not.toHaveBeenCalled();
    spy.mockResolvedValue('clear'); await f.c.review(); expect(f.c.getSnapshot().review).toMatchObject({ blockList: 'clear', recipient: ALICE }); f.c.stop();
  });
  test('the confirm step re-reads the list and stops if the answer changed', async () => {
    const f = moveSetup({ bridge: supported }); const spy = vi.spyOn(f.evm, 'blockList').mockResolvedValue('clear');
    f.c.setForm({ direction: 'out' }); await f.c.review(); spy.mockImplementation(async (_token, who) => who === ETH ? 'listed' : 'clear');
    f.c.confirmRecipient(true); await f.c.confirm(); expect(f.c.getSnapshot().error).toBe('move.recipientListed'); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
});


describe('Polkadex signing readiness before cross-network approvals (M16)', () => {
  const signing = { ok: false as const, reason: 'runtime.approvalsUnavailable' };
  test.each(['out', 'buy', 'sell'] as const)('%s refuses before review or any wallet approval', async (kind) => {
    const f = moveSetup({ sell: kind === 'sell', capabilities: { signing } });
    if (kind === 'out') f.c.setForm({ direction: 'out' });
    if (kind === 'buy') f.c.setWorkspace({ route: 'buy' });
    await f.c.review();
    expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'runtime.approvalsUnavailable' });
    expect(f.chain.route).not.toHaveBeenCalled(); expect(f.chain.send).not.toHaveBeenCalled(); expect(f.evm.send).not.toHaveBeenCalled();
    f.c.stop();
  });
  test('a standalone incoming move remains available because it only signs on Ethereum', async () => {
    const f = moveSetup({ capabilities: { signing } }); await f.c.connect(f.provider);
    await f.c.review(); expect(f.c.getSnapshot().review).not.toBeNull();
    f.c.stop();
  });
  test('a runtime change during an outbound review prevents send and lets a later supported runtime recover', async () => {
    const caps = { signing: { ok: true } } as Partial<import('../../src/chain/capabilities.ts').Capabilities>;
    const f = moveSetup({ capabilities: caps }); f.c.setForm({ direction: 'out' });
    await f.c.review(); expect(f.c.getSnapshot().review).not.toBeNull();
    caps.signing = signing; f.f.upgrade();
    await f.c.confirm(); await f.c.review();
    expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'runtime.approvalsUnavailable' });
    expect(f.chain.send).not.toHaveBeenCalled();
    caps.signing = { ok: true }; f.f.upgrade(395); await f.c.review();
    expect(f.c.getSnapshot().review).not.toBeNull(); f.c.stop();
  });
});


test('an upgrade during an outgoing route read ignores the late review and explains the pending check', async () => {
  const caps = { signing: { ok: true } } as Partial<import('../../src/chain/capabilities.ts').Capabilities>;
  const f = moveSetup({ capabilities: caps }); f.c.setForm({ direction: 'out' });
  let release!: (r: typeof f.route) => void;
  vi.mocked(f.chain.route).mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  const pending = f.c.review();
  await vi.waitFor(() => expect(f.chain.route).toHaveBeenCalledOnce());
  caps.signing = { ok: false, reason: 'runtime.checking' }; f.f.upgrade();
  release(f.route); await pending;
  expect(f.c.getSnapshot().review).toBeNull();
  await f.c.review(); expect(f.c.getSnapshot().error).toBe('runtime.checking');
  expect(f.chain.send).not.toHaveBeenCalled(); expect(f.evm.send).not.toHaveBeenCalled(); f.c.stop();
});


test.each(['out', 'buy', 'sell'] as const)('a stalled runtime check explains why %s approvals cannot start', async (kind) => {
  const f = moveSetup({ sell: kind === 'sell', capabilities: { signing: { ok: false, reason: 'runtime.updateDelayed' } } });
  if (kind === 'out') f.c.setForm({ direction: 'out' });
  if (kind === 'buy') f.c.setWorkspace({ route: 'buy' });
  await f.c.review();
  expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'runtime.updateDelayed' });
  expect(f.chain.send).not.toHaveBeenCalled(); expect(f.evm.send).not.toHaveBeenCalled();
  f.c.stop();
});
