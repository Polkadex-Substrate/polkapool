import { describe, expect, test, vi } from 'vitest';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { moveSetup } from '../helpers/moveSetup.ts';

const caps = (usdt: bigint | null) => ({ advisoryCaps: { in: { PDEX: null, USDT: usdt }, out: { PDEX: null, USDT: usdt } } });
const rich = { native: { free: 10n ** 18n, reserved: 0n, frozen: 0n }, usdt: { balance: 10n ** 15n, status: 'Liquid' as const } };

describe('advisory caps before any approval (FR-B8)', () => {
  test('an outbound move above the cap is refused with the limit named, and nothing is built for approval', async () => {
    const f = moveSetup({ bridge: caps(5_000_000n) }); f.f.setBalances(rich);
    f.c.setForm({ direction: 'out', text: '5.000001' }); await f.c.review();
    expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'move.capExceeded', errorVars: { cap: '5 tUSDT' } });
    expect(f.chain.fee).not.toHaveBeenCalled(); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
  test('exactly the cap is allowed and the review states the limit', async () => {
    const f = moveSetup({ bridge: caps(5_000_000n) }); f.f.setBalances(rich);
    f.c.setForm({ direction: 'out', text: '5' }); await f.c.review();
    expect(f.c.getSnapshot().review).toMatchObject({ amount: 5_000_000n, cap: 5_000_000n }); f.c.stop();
  });
  test('an inbound move is measured by what arrives on Polkadex', async () => {
    const f = moveSetup({ bridge: caps(5_000_000n), route: { evmDecimals: 18 } }); await f.c.connect(f.provider);
    f.c.setForm({ text: '5.000001' }); await f.c.review();
    expect(f.c.getSnapshot()).toMatchObject({ error: 'move.capExceeded', errorVars: { cap: '5 tUSDT' } }); expect(f.evm.quote).not.toHaveBeenCalled();
    vi.mocked(f.evm.quote).mockResolvedValue({ ...f.q, balance: 10n ** 30n, nativeBalance: 10n ** 30n });
    f.c.setForm({ text: '5' }); await f.c.review(); expect(f.c.getSnapshot().review?.cap).toBe(5_000_000n); f.c.stop();
  });
  test('no cap configured: nothing refused and the review states none', async () => {
    const f = moveSetup({ bridge: caps(null) }); f.f.setBalances(rich);
    f.c.setForm({ direction: 'out', text: '900000' }); await f.c.review();
    expect(f.c.getSnapshot().review?.cap).toBeNull(); f.c.stop();
  });
  test('testnet defaults cap USDT moves but not PDEX moves', async () => {
    expect(SEPOLIA.advisoryCaps.out.PDEX).toBeNull();
    const f = moveSetup({ route: { asset: 'PDEX', assetId: '0', localDecimals: 12, evmDecimals: 18 } }); f.f.setBalances(rich);
    f.c.setForm({ direction: 'out', asset: 'PDEX', text: '20000' }); await f.c.review();
    expect(f.c.getSnapshot().review?.cap).toBeNull(); f.c.stop();
  });
});
