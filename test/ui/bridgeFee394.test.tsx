// @vitest-environment happy-dom
// The bridge fee on the live testnet (runtime 394, CEO run 2026-11-09):
// IsmpParams.BridgeFees is 1,000,000 for tUSDT (1 tUSDT at 6 decimals) and
// 6,000,000,000,000 for PDEX (6 PDEX at 12 decimals). An outbound review shows
// it, adds it to what leaves the wallet and requires the balance for both.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../src/copy/en.ts';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import type { Route } from '../../src/bridge/polkadex.ts';
import { ETH, moveSetup } from '../helpers/moveSetup.ts';
import { connectPolkadex, mountApp, screenRoute, settle } from '../helpers/mountApp.tsx';
import { pickDirection } from '../helpers/direction.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const tokens = TESTNET.bridge!.tokens;
const liveUsdt: Route = { ...screenRoute, asset: 'USDT', assetId: '777001', contract: tokens.USDT, localDecimals: 6, evmDecimals: 6, tokenFee: 1_000_000n };
const livePdex: Route = { ...screenRoute, asset: 'PDEX', assetId: '0', contract: tokens.PDEX, localDecimals: 12, evmDecimals: 18, tokenFee: 6_000_000_000_000n };
const P = 10n ** 12n;
const uncapped = { ...TESTNET, bridge: { ...TESTNET.bridge!, advisoryCaps: { in: { PDEX: null, USDT: null }, out: { PDEX: null, USDT: null } } } };
const row = (dialog: HTMLElement, label: string) => within(dialog).getByText(label).nextElementSibling?.textContent;

describe('the review shows the live bridge fee', () => {
  test.each([
    ['USDT', liveUsdt, 'tUSDT', '5', '1 tUSDT', '6 tUSDT', '5 tUSDT'],
    ['PDEX', livePdex, 'PDEX', '10', '6 PDEX', '16 PDEX', '10 PDEX'],
  ] as const)('%s to Sepolia: fee, total and what arrives', async (asset, route, symbol, text, fee, total, arrives) => {
    const m = mountApp({ net: uncapped }), user = userEvent.setup(); await settle(m);
    vi.mocked(m.chain.route).mockResolvedValue(route);
    m.f.setBalances({ native: { free: 10n ** 18n, reserved: 0n, frozen: 0n }, usdt: { balance: 10n ** 18n, status: 'Liquid' } });
    await user.click(screen.getByRole('button', { name: t('move.across') })); await connectPolkadex(user);
    await pickDirection(user, 'out');
    await user.selectOptions(screen.getByLabelText(/^To (Sepolia|Polkadex testnet)$/), asset);
    await user.type(screen.getByLabelText(t('move.amount', { asset: symbol })), text);
    await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), ETH);
    await user.click(screen.getByRole('button', { name: t('move.review') }));
    const dialog = await screen.findByRole('dialog');
    expect(row(dialog, t('move.tokenFee'))).toBe(fee);
    expect(row(dialog, t('move.totalToken'))).toBe(total);
    expect(row(dialog, t('move.receiveAmount'))).toBe(arrives);
  });
});

describe('the balance must cover the amount and the bridge fee', () => {
  test('tUSDT: amount + 1 tUSDT + the minimum balance is enough; one unit less is refused', async () => {
    const usdtMin = TESTNET.assets.USDT!.minBalance, need = 5_000_000n + 1_000_000n + usdtMin;
    const native = { free: 1000n * P, reserved: 0n, frozen: 0n };
    const f = moveSetup({ route: liveUsdt }); f.f.setBalances({ native, usdt: { balance: need, status: 'Liquid' } });
    f.c.setForm({ direction: 'out', asset: 'USDT', text: '5' }); await f.c.review();
    expect(f.c.getSnapshot().review).toMatchObject({ amount: 5_000_000n, tokenFee: 1_000_000n, received: 5_000_000n });
    f.c.closeReview(); f.f.setBalances({ native, usdt: { balance: need - 1n, status: 'Liquid' } }); await f.c.review();
    expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'move.balance' }); f.c.stop();
  });
  test('PDEX: amount + 6 PDEX + the buffered network fee + the existential deposit is enough; one unit less is refused', async () => {
    const network = (10000n * 12n + 9n) / 10n; // moveSetup's chain.fee is 10000; the review buffers it by 20%
    const need = 10n * P + 6n * P + network + TESTNET.bridge!.relayerFee + TESTNET.assets.PDEX.minBalance;
    const usdt = { balance: 0n, status: 'Liquid' as const };
    const f = moveSetup({ route: livePdex }); f.f.setBalances({ native: { free: need, reserved: 0n, frozen: 0n }, usdt });
    f.c.setForm({ direction: 'out', asset: 'PDEX', text: '10' }); await f.c.review();
    expect(f.c.getSnapshot().review).toMatchObject({ amount: 10n * P, tokenFee: 6n * P, received: 10n * 10n ** 18n });
    f.c.closeReview(); f.f.setBalances({ native: { free: need - 1n, reserved: 0n, frozen: 0n }, usdt }); await f.c.review();
    expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'move.balance' }); f.c.stop();
  });
});
