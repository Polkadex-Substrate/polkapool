// @vitest-environment happy-dom
// UI-22 5.2: Enter in a field does exactly what the primary button does, when and only when that button
// opens an enabled review. One test per form and state.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { COPY, t } from '../../src/copy/en.ts';
import { LP_SUPPLY, flush, type manualTimers } from '../helpers/fakeSession.ts';
import { startForm as start } from '../helpers/formsMount.tsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const settle = async (timers?: ReturnType<typeof manualTimers>) => { await act(async () => { timers?.runAll(); await flush(); }); };
const dialog = () => screen.queryByRole('dialog');
const menuOpen = () => screen.queryByRole('group', { name: COPY['wallet.chooseWallet'] });

test('Swap: Enter in the pay field opens the review, focus goes to its heading, and Escape returns it to the field', async () => {
  const { user, timers } = await start('/'); const pay = screen.getByLabelText(/You pay/);
  await user.click(pay); await user.keyboard('10'); await settle(timers);
  await user.keyboard('{Enter}');
  expect(dialog()).toBeTruthy(); expect(document.activeElement).toBe(screen.getByRole('heading', { name: COPY['swap.reviewTitle'] }));
  await user.keyboard('{Escape}'); expect(dialog()).toBeNull(); expect(document.activeElement).toBe(pay);
});
test('Swap: Enter in the receive field opens the review of the same primary', async () => {
  const { user, timers } = await start('/');
  await user.click(screen.getByLabelText(/You receive/)); await user.keyboard('1'); await settle(timers);
  await user.keyboard('{Enter}'); expect(dialog()).toBeTruthy();
});
test('Swap: Enter with nothing typed does nothing and moves no focus', async () => {
  const { user } = await start('/'); const pay = screen.getByLabelText(/You pay/); await user.click(pay);
  await user.keyboard('{Enter}'); expect(dialog()).toBeNull(); expect(menuOpen()).toBeNull(); expect(document.activeElement).toBe(pay);
});
test('Swap: Enter while no wallet is connected never opens the wallet menu', async () => {
  const { user } = await start('/', { connect: false }); const pay = screen.getByLabelText(/You pay/); await user.click(pay);
  await user.keyboard('10{Enter}'); expect(menuOpen()).toBeNull(); expect(dialog()).toBeNull(); expect(document.activeElement).toBe(pay);
});
test('Swap: Enter while the review button is disabled does nothing', async () => {
  const { user, timers } = await start('/'); const pay = screen.getByLabelText(/You pay/); await user.click(pay);
  await user.keyboard('99999999'); await settle(timers);
  expect((screen.getByRole('button', { name: /Insufficient|Review/ }) as HTMLButtonElement).disabled).toBe(true);
  await user.keyboard('{Enter}'); expect(dialog()).toBeNull(); expect(document.activeElement).toBe(pay);
});
test('Pool Add: Enter opens the review when enabled and returns focus to the field on Escape', async () => {
  const { user, timers } = await start('/pool'); const usdt = screen.getByLabelText(/You add tUSDT/);
  await user.click(usdt); await user.keyboard('1'); await settle(timers);
  expect((screen.getByRole('button', { name: COPY['pool.cta.reviewAdd'] }) as HTMLButtonElement).disabled).toBe(false);
  await user.keyboard('{Enter}');
  await waitFor(() => expect(dialog()).toBeTruthy()); expect(screen.getByRole('dialog', { name: COPY['pool.review.addTitle'] })).toBeTruthy();
  await user.keyboard('{Escape}'); expect(dialog()).toBeNull(); expect(document.activeElement).toBe(usdt);
});
test('Pool Add: Enter with nothing typed, or not connected, does nothing', async () => {
  const { user } = await start('/pool'); const usdt = screen.getByLabelText(/You add tUSDT/); await user.click(usdt);
  await user.keyboard('{Enter}'); expect(dialog()).toBeNull(); expect(menuOpen()).toBeNull(); expect(document.activeElement).toBe(usdt);
  cleanup();
  const b = await start('/pool', { connect: false }); const f = screen.getByLabelText(/You add tUSDT/); await b.user.click(f);
  await b.user.keyboard('10{Enter}'); expect(menuOpen()).toBeNull(); expect(dialog()).toBeNull();
});
test('Pool Add: Enter while the review button is disabled does nothing', async () => {
  const { user, timers } = await start('/pool'); const usdt = screen.getByLabelText(/You add tUSDT/);
  await user.click(usdt); await user.keyboard('99999999'); await settle(timers);
  expect(document.querySelector<HTMLButtonElement>('.cta-bar button')!.disabled).toBe(true);
  await user.keyboard('{Enter}'); expect(dialog()).toBeNull(); expect(document.activeElement).toBe(usdt);
});
test('Pool Withdraw: Enter in the exact shares field opens the review once a percent is chosen; nothing before', async () => {
  const { user, timers } = await start('/pool', { held: LP_SUPPLY / 100n });
  await user.click(screen.getByRole('radio', { name: COPY['pool.tab.remove'] }));
  const shares = screen.getByLabelText(COPY['pool.remove.exactLabel']); await user.click(shares);
  await user.keyboard('{Enter}'); expect(dialog()).toBeNull(); expect(document.activeElement).toBe(shares);
  await user.click(screen.getByRole('radio', { name: t('pool.remove.percentOf', { x: '50' }) })); await settle(timers);
  shares.focus(); await user.keyboard('{Enter}');
  await waitFor(() => expect(screen.getByRole('dialog', { name: COPY['pool.review.removeTitle'] })).toBeTruthy());
  await user.keyboard('{Escape}'); expect(document.activeElement).toBe(shares);
});
