// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { COPY } from '../../src/copy/en.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

for (const state of ['incoming', 'outgoing'] as const) {
  test(`live ${state} card explains its empty action and keeps protections visible`, async () => {
    const m = mountApp({ path: '/', polkadexWallet: false }), user = userEvent.setup(); await settle(m);
    await user.click(screen.getByRole('button', { name: COPY['move.across'] }));
    const direction = await screen.findByLabelText(COPY['move.direction']);
    await user.selectOptions(direction, state === 'incoming' ? 'in' : 'out');
    const card = document.body;
    const button = card.querySelector<HTMLButtonElement>('form .btn-cta')!;
    expect(button.disabled).toBe(true); fireEvent.submit(button.form!);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe('Review move');
    const hint = document.getElementById(button.getAttribute('aria-describedby')!)!;
    expect(hint.textContent).toBe(COPY['swap.cta.enterAmount']);
    expect(hint.closest('details')).toBeNull();
    expect(card.querySelector('.trade-support')).toBeNull();
    expect(card.querySelector('header .wallet-menu button')?.textContent).toContain(COPY['wallet.connectWallet']);
    expect(card.querySelector('.move-card .note')!.textContent).toBe(COPY['move.separate']);
    expect(card.querySelector('.move-steps')!.closest('details')).toBeNull();
    expect(card.querySelectorAll('.move-wallets button')).toHaveLength(2);
    expect(card.querySelector('.move-fields input[autocomplete="off"][spellcheck="false"]')).toBeTruthy();
    expect(card.querySelector('select')!.value).toBe(state === 'incoming' ? 'in' : 'out');
    const panels = card.querySelectorAll('.move-fields .token-panel');
    expect(panels).toHaveLength(2);
    expect(panels[0]!.querySelector('input')).toBe(screen.getByLabelText(/^Amount of/));
    expect(panels[1]!.querySelector('output')!.textContent).toBe(COPY['value.unknown']);
    expect(card.querySelectorAll('.move-steps li')).toHaveLength(2);
    expect(screen.getByText('Check what you will get in the move review.')).toBeTruthy();
    const amount = screen.getByLabelText(/^Amount of/);
    expect(amount.getAttribute('aria-describedby')).toBe(hint.id);
    await user.type(amount, '  '); expect(button.disabled).toBe(true);
    await user.clear(amount); await user.type(amount, '12');
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-describedby')).toBeNull();
    expect(amount.getAttribute('aria-describedby')).toBeNull();
    expect(hint.isConnected).toBe(false);
    await user.selectOptions(panels[1]!.querySelector('select')!, 'PDEX');
    expect(button.disabled).toBe(true);
    expect(amount.getAttribute('aria-describedby')).toBe(button.getAttribute('aria-describedby'));
    expect(document.getElementById(amount.getAttribute('aria-describedby')!)!.textContent).toBe(COPY['swap.cta.enterAmount']);
    expect(card.querySelector('.quote-summary dt')?.textContent).toBe('Move fee (PDEX)');
    expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
  });
}

test('a staged transfer keeps the swap and move costs separate until each review', async () => {
  const m = mountApp(), user = userEvent.setup(); await settle(m);
  await user.click(screen.getByRole('button', { name: COPY['move.across'] }));
  await user.selectOptions(await screen.findByLabelText(COPY['move.direction']), 'out');
  await user.selectOptions(screen.getByLabelText(/^To Sepolia/), 'PDEX');
  await user.click(screen.getByRole('checkbox', { name: /First swap/ }));
  expect(screen.getByText('Check what you will get in the move review after the swap.')).toBeTruthy();
  const fees = document.querySelectorAll('.move-card .quote-summary dl');
  expect(fees).toHaveLength(2);
  expect(fees[0]!.textContent).toContain('Pool fee (tUSDT)');
  expect(fees[1]!.textContent).toContain('Move fee (PDEX)');
  await user.type(screen.getByLabelText('Amount of tUSDT'), '1');
  expect((screen.getByRole('button', { name: COPY['move.startSwap'] }) as HTMLButtonElement).disabled).toBe(false);
});
