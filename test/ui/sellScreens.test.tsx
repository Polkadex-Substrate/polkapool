// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { captureReview, captureStage } from '../helpers/payoutPreview.ts';
import { t } from '../../src/copy/en.ts';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { getAmountOut } from '../../src/core/amm/formula.ts';
import { minReceived } from '../../src/core/amm/protection.ts';
import { toDecimalString } from '../../src/core/amounts/format.ts';
import { percentText } from '../../src/features/swap/format.ts';
import { COMMITMENT } from '../helpers/moveSetup.ts';
import { P, R_PDEX, R_USDT, TX_HASH, flush } from '../helpers/fakeSession.ts';
import { connectPolkadex, mountApp, settle } from '../helpers/mountApp.tsx';
import { pickDirection } from '../helpers/direction.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const sellNet = { ...TESTNET, features: { ...TESTNET.features, sellAsOneApproval: true } };
const quote = (getAmountOut(10n * P, R_PDEX, R_USDT) as { value: bigint }).value;
const send = minReceived(quote, 50) - 100000n - 1n;

function sellChain() {
  return {
    describeSell: vi.fn(() => '0x0102aa'), sellFee: vi.fn(async () => 20000n),
    sendSell: vi.fn((_p: unknown, _hex: string, _a: unknown, h: { onTxHash?(x: string): void }) => { h.onTxHash?.(TX_HASH); return { cancelWatch() {}, done: Promise.resolve() }; }),
  };
}
async function openSell(user: ReturnType<typeof userEvent.setup>, amount = '10') {
  await user.click(screen.getByRole('button', { name: t('move.across') })); await connectPolkadex(user);
  await pickDirection(user, 'out');
  await user.selectOptions(screen.getByLabelText(/^To (Sepolia|Polkadex testnet)$/), 'USDT');
  await user.click(screen.getByRole('checkbox', { name: t('move.swapFirst', { asset: 'PDEX' }) }));
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'PDEX' })), amount);
  // The connected Ethereum wallet receives, so no "this is my address" tick is asked (J2 step 3).
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') })); await act(async () => { await flush(); });
}

test('with the flag and capabilities, "swap first" becomes one reviewed approval with the minimum and the leftover stated', async () => {
  const chain = sellChain(), m = mountApp({ net: sellNet, chain }), user = userEvent.setup(); await settle(m);
  await openSell(user);
  expect(screen.getByText(t('move.stepSellOne'))).toBeTruthy();
  expect(screen.queryByText(t('move.separate'))).toBeNull();
  expect(screen.getByText(/Delivery is a separate step./)).toBeTruthy();
  expect.soft(screen.queryByText(/extra tUSDT stays/)).toBeTruthy();
  const summary = document.querySelector('.move-card .quote-summary')!;
  expect(summary).toBeTruthy(); expect(summary.textContent).toContain('Check the least you will get in the sale review.');
  expect(summary.querySelectorAll('dl')).toHaveLength(1);
  expect.soft([...summary.querySelectorAll('dt')].map(el => el.textContent)).toEqual([
    'Pool fee (PDEX)', 'Move fee (tUSDT)', 'Fee to deliver the funds (PDEX)', 'Network fees (PDEX)',
  ]);
  expect(summary.textContent).not.toContain(t('move.stepSwap'));
  await user.click(screen.getByRole('button', { name: t('move.sell.review') }));
  const dialog = await screen.findByRole('dialog', { name: t('move.sell.reviewTitle') });
  expect(within(dialog).getByText('10 PDEX')).toBeTruthy();
  expect(within(dialog).getByText(`${toDecimalString(send, 6)} tUSDT`, { selector: 'dd' })).toBeTruthy();
  expect(within(dialog).getByText(/extra tUSDT stays/)).toBeTruthy();
  expect(within(dialog).getByText(`${percentText(50)}%`)).toBeTruthy();
  const rows = [...dialog.querySelectorAll('dt')].map(dt => [dt.textContent, dt.nextElementSibling?.textContent]);
  expect(rows.slice(0, 5)).toEqual([
    ['You sell', '10 PDEX'],
    ['Least you get on Sepolia if it arrives', '1.669731 tUSDT'],
    ['About how much stays in your Polkadex wallet', '0.008894 tUSDT'],
    ['Price protection for this sale', '0.5%'],
    ['Move fee', '0.1 tUSDT'],
  ]);
  expect(chain.sendSell).not.toHaveBeenCalled();
  captureReview(dialog, 'sale');
  await user.click(within(dialog).getByRole('button', { name: t('move.sell.confirm') }));
  await act(async () => { await flush(); });
  expect(chain.sendSell).toHaveBeenCalledOnce(); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.f.sent).toHaveLength(0);
});

test('the testnet default keeps the staged two-approval path', async () => {
  const chain = sellChain(), m = mountApp({ chain }), user = userEvent.setup(); await settle(m);
  await openSell(user);
  expect(screen.getByRole('button', { name: t('move.startSwap') })).toBeTruthy();
  expect(screen.queryByText(t('move.stepSellOne'))).toBeNull();
});

test('the leftover from the events offers "Move it too" (after delivery) and "Swap it back", each a fresh review', async () => {
  const chain = sellChain(), m = mountApp({ net: sellNet, chain }), user = userEvent.setup(); await settle(m);
  await openSell(user);
  await user.click(screen.getByRole('button', { name: t('move.sell.review') }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: t('move.sell.confirm') }));
  const out = quote + 2_000_000n, leftover = out - send - 100000n;
  vi.mocked(m.chain.source).mockResolvedValue({ state: 'sent', commitment: COMMITMENT, swapOut: out, sentAmount: send });
  await user.click(screen.getByRole('button', { name: t('move.recheck') })); await act(async () => { await flush(); });
  expect(screen.getByText(t('move.sell.leftover', { amount: `${toDecimalString(leftover, 6)} tUSDT` }))).toBeTruthy();
  const moveToo = screen.getByRole('button', { name: t('move.sell.moveToo') }) as HTMLButtonElement;
  expect(moveToo.disabled).toBe(true); expect(screen.getByText(t('move.sell.moveTooLater'))).toBeTruthy();
  vi.mocked(m.chain.delivered).mockResolvedValue(true);
  m.evmDelivered.mockResolvedValue(true);
  await user.click(screen.getByRole('button', { name: t('move.recheck') })); await act(async () => { await flush(); });
  const move = m.services().move!;
  const gate = vi.spyOn(move, 'allows').mockImplementation(direction => direction !== 'out');
  act(() => move.clearError());
  expect(moveToo.disabled).toBe(true);
  expect(document.getElementById(moveToo.getAttribute('aria-describedby')!)?.textContent).toBe(t('route.blocked.move'));
  gate.mockRestore();
  act(() => move.clearError());
  expect(moveToo.disabled).toBe(false);
  await user.click(screen.getByRole('button', { name: t('move.sell.moveToo') }));
  expect((screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })) as HTMLInputElement).value).toBe(toDecimalString(leftover - 100000n - 1n, 6));
  expect((screen.getByRole('checkbox', { name: t('move.swapFirst', { asset: 'PDEX' }) }) as HTMLInputElement).checked).toBe(false);
  expect(chain.sendSell).toHaveBeenCalledOnce(); expect(m.chain.send).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: t('move.sell.swapBack') }));
  expect((screen.getByLabelText(/You pay/) as HTMLInputElement).value).toBe(toDecimalString(leftover, 6));
  expect(screen.getByRole('button', { name: t('move.local') }).getAttribute('aria-pressed')).toBe('true');
  expect(m.f.sent).toHaveLength(0);
});

test.each(['tUSDT', 'USDT'])('an unknown leftover says to check the wallet for %s instead of showing a number', async token => {
  const net = { ...sellNet, assets: { ...sellNet.assets, USDT: { ...sellNet.assets.USDT!, symbol: token } } };
  const chain = sellChain(), m = mountApp({ net, chain }), user = userEvent.setup(); await settle(m);
  await openSell(user);
  await user.click(screen.getByRole('button', { name: t('move.sell.review') }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: t('move.sell.confirm') }));
  vi.mocked(m.chain.source).mockResolvedValue({ state: 'sent', commitment: COMMITMENT, sentAmount: send });
  await user.click(screen.getByRole('button', { name: t('move.recheck') })); await act(async () => { await flush(); });
  const message = `Check your Polkadex wallet for any ${token} left after the sale.`;
  expect(screen.getByText(message)).toBeTruthy();
  if (token === 'tUSDT') captureStage('leftover');
  expect(screen.queryByRole('button', { name: t('move.sell.swapBack') })).toBeNull();
  expect(screen.queryByRole('button', { name: t('move.sell.moveToo') })).toBeNull();
  await act(async () => { await m.router.navigate('/activity'); });
  expect(await screen.findByText(message)).toBeTruthy();
});

test('"Swap it back" refuses when nothing is spendable or another swap is still open', async () => {
  const chain = sellChain(), m = mountApp({ net: sellNet, chain }), user = userEvent.setup(); await settle(m);
  await openSell(user);
  await user.click(screen.getByRole('button', { name: t('move.sell.review') }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: t('move.sell.confirm') }));
  vi.mocked(m.chain.source).mockResolvedValue({ state: 'sent', commitment: COMMITMENT, swapOut: quote + 2_000_000n, sentAmount: send });
  await user.click(screen.getByRole('button', { name: t('move.recheck') })); await act(async () => { await flush(); });
  const swap = m.services().swap!;
  m.f.setBalances({ native: { free: 1000n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'Frozen' } });
  await act(async () => { m.f.emitHead(11); await flush(); });
  await user.click(screen.getByRole('button', { name: t('move.sell.swapBack') }));
  expect(screen.getByText(t('move.smallProceeds'))).toBeTruthy();
  m.f.setBalances({ native: { free: 1000n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 50_000_000n, status: 'Liquid' } });
  await act(async () => { m.f.emitHead(12); await flush(); swap.setText('10'); m.timers.runAll(); await flush(); swap.openReview(); await swap.confirm(); });
  await user.click(screen.getByRole('button', { name: t('move.sell.swapBack') }));
  expect(screen.getByText(t('move.swapPending'))).toBeTruthy();
  expect(screen.getByRole('button', { name: t('move.across') }).getAttribute('aria-pressed')).toBe('true');
});

test.each([
  ['impact', '10', 'move.sellImpact'],
  ['small', '0.1', 'move.sellTooSmall'],
  ['price', '10', 'move.priceCheck'],
] as const)('sale refusal for %s stops before wallet approval', async (state, amount, key) => {
  const net = state === 'impact' ? { ...sellNet, limits: { ...sellNet.limits, impactWarnBps: 1 } } : sellNet;
  const chain = sellChain(), m = mountApp({ net, chain }), user = userEvent.setup();
  await settle(m);
  await openSell(user, amount);
  if (state === 'price') {
    const { swap, move } = m.services();
    act(() => move!.observeSwap({ ...swap!.getSnapshot(), crossCheck: null }));
  }
  await user.click(screen.getByRole('button', { name: t('move.sell.review') }));
  await screen.findByText(t(key, { percent: '0.01', chain: 'Sepolia' }), { selector: '[role="alert"]' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(chain.describeSell).not.toHaveBeenCalled();
  expect(chain.sendSell).not.toHaveBeenCalled();
  expect(m.chain.send).not.toHaveBeenCalled();
  expect(m.f.sent).toHaveLength(0);
  captureStage(state);
});
