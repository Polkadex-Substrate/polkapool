// @vitest-environment happy-dom
// FR-S4 in the screens: the wallet minimum toggle is off by default, warns plainly
// when on, applies to the reviewed call, and cannot stay on out of sight.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SwapPage } from '../../src/features/swap/SwapPage.tsx';
import { t } from '../../src/copy/en.ts';
import { flush, P } from '../helpers/fakeSession.ts';
import { setupM6, m6Stops } from '../helpers/m6Setup.tsx';
import { nb, plain } from '../helpers/nb.ts';

afterEach(() => { cleanup(); m6Stops.splice(0).forEach((s) => s()); vi.restoreAllMocks(); });
const open = async () => { const m = await setupM6(), user = userEvent.setup(); render(<MemoryRouter><SwapPage /></MemoryRouter>); await user.click(screen.getByRole('button', { name: t('swap.settings') })); return { m, user }; };

test('the toggle is off by default with a short note, and the plan keeps the wallet alive', async () => {
  const { m } = await open();
  expect(screen.getByText('PDEX to keep in your wallet')).toBeTruthy();
  expect((screen.getByRole('checkbox', { name: t('swap.keepMinToggle', { walletMin: nb('1 PDEX') }) }) as HTMLInputElement).checked).toBe(false);
  expect(screen.getByText(plain(t('swap.keepMinOff', { walletMin: nb('1 PDEX') })))).toBeTruthy();
  expect(screen.queryByText(plain(t('swap.keepMinWarn', { walletMin: nb('1 PDEX') })))).toBeNull();
  m.swap.openReview(); expect(m.swap.getSnapshot().review!.plan.keepAlive).toBe(true);
});
test('turning it on shows the removal warning and the reviewed call is keep_alive false; the review repeats the warning', async () => {
  const { m, user } = await open();
  await user.click(screen.getByRole('checkbox', { name: t('swap.keepMinToggle', { walletMin: nb('1 PDEX') }) }));
  expect(screen.getByText('PDEX to keep in your wallet')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toBe(t('swap.keepMinWarn', { walletMin: nb('1 PDEX') }));
  expect(screen.queryByText(plain(t('swap.keepMinOff', { walletMin: nb('1 PDEX') })))).toBeNull();
  m.swap.openReview(); expect(m.swap.getSnapshot().review!.plan.keepAlive).toBe(false);
  cleanup(); render(<MemoryRouter><SwapPage /></MemoryRouter>);
  expect(screen.getByText(plain(t('swap.keepMinWarn', { walletMin: nb('1 PDEX') })))).toBeTruthy();
});
test('typing an exact receive amount switches mode, hides the toggle and puts keep_alive back on', async () => {
  const { m } = await open(); m.swap.setKeepAlive(false);
  m.swap.setKind('exactOut');
  expect(m.swap.getSnapshot().form.keepAlive).toBe(true);
  cleanup(); render(<MemoryRouter><SwapPage /></MemoryRouter>);
  await userEvent.setup().click(screen.getByRole('button', { name: t('swap.settings') }));
  expect(screen.queryByText('PDEX to keep in your wallet')).toBeNull();
  expect(screen.queryByRole('checkbox', { name: t('swap.keepMinToggle', { walletMin: nb('1 PDEX') }) })).toBeNull();
});

test('typing the whole balance explains the minimum when it already covers the freeze', async () => {
  const { f, timers } = await setupM6();
  f.setBalances({ native: { free: 20n * P, reserved: 0n, frozen: P / 2n }, usdt: { balance: 0n, status: 'none' } });
  f.emitHead(11);
  await flush();
  render(<MemoryRouter><SwapPage /></MemoryRouter>);
  fireEvent.change(screen.getByRole('textbox', { name: 'You pay PDEX' }), { target: { value: '20' } });
  await act(async () => { timers.runAll(); await flush(); });
  expect(screen.getByText(/Use at most/).textContent).toBe(nb('1 PDEX stays in your wallet and the network fee comes from the same balance. Use at most 18.97671 PDEX.'));
});
