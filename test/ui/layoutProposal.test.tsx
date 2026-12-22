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
    expect(hint.textContent).toBe(COPY['move.enterAmount']);
    expect(hint.closest('details')).toBeNull();
    expect(hint.classList.contains('sr-only')).toBe(true);
    expect(screen.getAllByText(COPY['move.enterAmount'])).toEqual([hint]);
    expect(card.querySelector('.quote-summary > .row span')?.textContent).toBe('-');
    expect(card.querySelector('.quote-summary > .small')?.textContent).toBe(
      state === 'incoming' ? 'Most moves take about 20 minutes' : 'Funds can arrive in about 5 minutes');
    expect(card.querySelector('.move-details')?.textContent).toContain(COPY[state === 'incoming' ? 'move.waitIn' : 'move.waitOut']);
    expect(card.querySelector('.trade-support')).toBeNull();
    expect(card.querySelector('header .wallet-menu button')?.textContent).toContain(COPY['wallet.connectWallet']);
    const details = card.querySelector('.move-steps')!.closest('details')!;
    expect(details.open).toBe(false);
    expect(details.textContent).toContain(COPY['move.separate']);
    expect(details.textContent).toContain(COPY['move.expiryNoteNone']);
    expect(card.querySelector('.quote-summary > .row')!.textContent).toContain('Total fees');
    const toggle = screen.getByRole('button', { name: 'Send to another address' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await user.click(toggle);
    const address = card.querySelector<HTMLInputElement>('.recipient-choice input')!;
    await user.type(address, state === 'incoming' ? 'es123' : '0x123');
    expect(address.value).not.toBe('');
    await user.click(toggle);
    expect(address.value).toBe('');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(card.querySelectorAll('.move-wallets button')).toHaveLength(2);
    expect(card.querySelector('.move-fields input[autocomplete="off"][spellcheck="false"]')).toBeTruthy();
    expect(card.querySelector('select')!.value).toBe(state === 'incoming' ? 'in' : 'out');
    const panels = card.querySelectorAll('.move-fields .token-panel');
    expect(panels).toHaveLength(2);
    const wallets = [COPY['move.connectEthereum'], COPY['move.connectPolkadex']];
    const row = card.querySelector('.move-fields > .move-wallets')!;
    expect(row.nextElementSibling).toBe(panels[0]);
    expect(Array.from(row.querySelectorAll('button'), b => b.textContent)).toEqual(state === 'incoming' ? wallets : wallets.reverse());
    expect(card.querySelector('.token-panel .move-wallets')).toBeNull();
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
    expect(document.getElementById(amount.getAttribute('aria-describedby')!)!.textContent).toBe(COPY['move.enterAmount']);
    expect(card.querySelector('.quote-summary dt')?.textContent).toBe('Move fee (PDEX)');
    expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
  });
}

test('a staged transfer keeps the swap and move costs separate until each review', async () => {
  const m = mountApp(), user = userEvent.setup(); await settle(m);
  await user.click(screen.getByRole('button', { name: COPY['move.across'] }));
  await user.selectOptions(await screen.findByLabelText(COPY['move.direction']), 'out');
  await user.selectOptions(screen.getByLabelText(/^To Sepolia/), 'PDEX');
  const details = document.querySelector<HTMLDetailsElement>('.move-details')!;
  expect(details.querySelector('input[type=checkbox]')).toBeTruthy();
  const summary = details.querySelector('summary')!;
  await user.click(summary);
  await user.click(screen.getByRole('checkbox', { name: /First swap/ }));
  expect(summary.textContent).toContain('First swap tUSDT');
  expect(screen.getByText('Check what you will get in the move review after the swap.')).toBeTruthy();
  const fees = document.querySelectorAll('.move-card .quote-summary dl');
  expect(fees).toHaveLength(2);
  expect(fees[0]!.textContent).toContain('Pool fee (tUSDT)');
  expect(fees[1]!.textContent).toContain('Move fee (PDEX)');
  await user.type(screen.getByLabelText('Amount of tUSDT'), '1');
  expect((screen.getByRole('button', { name: COPY['move.startSwap'] }) as HTMLButtonElement).disabled).toBe(false);
});
