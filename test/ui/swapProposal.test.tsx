// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { COPY } from '../../src/copy/en.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

test('empty Swap keeps the task, settings, network actions and amount instructions discoverable', async () => {
  const m = mountApp({ polkadexWallet: false }); await settle(m);
  const form = document.querySelector('.swap-form')!;
  const action = form.querySelector<HTMLButtonElement>('.btn-cta')!;
  expect(action.disabled).toBe(true);
  expect(action.textContent).toBe(COPY['nav.swap']);
  expect(form.querySelector('#' + action.getAttribute('aria-describedby'))?.textContent).toBe(COPY['swap.cta.enterAmount']);
  expect(screen.getByRole('button', { name: COPY['wallet.connectWallet'] }).closest('header')).toBeTruthy();
  for (const key of ['wallet.get','swap.subtitle','trade.swapGuide','trade.poolLink'] as const) expect(screen.queryByText(COPY[key])).toBeNull();
  expect(form.querySelector('.panel-balance')).toBeNull();
  expect(form.querySelector('#swap-issue')!.getAttribute('aria-live')).toBe('polite');
  expect(screen.getByRole('button', { name: COPY['swap.settings'] })).toBeTruthy();
  expect(screen.getByText(COPY['route.group']).closest('details')!.open).toBe(false);
  expect(screen.getByText(COPY['swap.amountHint']).closest('details')!.open).toBe(false);
  expect(screen.getByText(COPY['quote.singleSource.main']).closest('details')!.open).toBe(false);
  expect(form.querySelectorAll('input[aria-describedby*="swap-amount-hint"]')).toHaveLength(2);
});

test('an invalid amount stays visible outside Details and entering a valid one opens the header picker without losing it', async () => {
  const m = mountApp({ polkadexWallet: false }), user = userEvent.setup(); await settle(m);
  const field = screen.getByLabelText(/You pay/) as HTMLInputElement;
  await user.type(field, '0');
  expect(document.querySelector<HTMLButtonElement>('.btn-cta')!.disabled).toBe(true);
  const warning = document.getElementById('swap-issue')!;
  expect(warning.textContent).toBeTruthy(); expect(warning.closest('details')).toBeNull();
  await user.clear(field); await user.type(field, '10');
  const connect = within(screen.getByRole('main')).getByRole('button', { name: COPY['swap.cta.connect'] });
  connect.focus(); await user.keyboard('{Enter}');
  expect(screen.getByText(COPY['wallet.get'])).toBeTruthy();
  await user.keyboard('{Escape}');
  expect(document.activeElement === connect).toBe(true);
  await user.click(connect);
  await user.click(screen.getByRole('button', { name: COPY['wallet.close'] }));
  expect(document.activeElement === connect).toBe(true);
  expect(field.value).toBe('10'); expect(screen.queryByText(COPY['wallet.get'])).toBeNull();
});

test('Help keeps first-use instructions and the custody reminder together', async () => {
  const m = mountApp({ path: '/help' }); await settle(m);
  const guide = (await screen.findByText(COPY['trade.swapGuide'])).closest('details')!;
  expect(guide.open).toBe(false);
  for (const key of ['trade.walletControl', 'trade.guide.amount', 'trade.guide.review', 'trade.guide.approve'] as const) {
    expect(within(guide).getByText(COPY[key])).toBeTruthy();
  }
});

test('Help keeps first-use Pool steps in the shares answer', async () => {
  const m = mountApp({ path: '/help' }); await settle(m);
  const guide = (await screen.findByText(COPY['help.q.poolShares'])).closest('details')!;
  expect(within(guide).getByText(COPY['trade.guide.pool'])).toBeTruthy();
});

test('the phone Swap action scrolls with the amounts and their warning', async () => {
  const m = mountApp({ polkadexWallet: false }); await settle(m);
  const style = document.createElement('style');
  style.textContent = readFileSync('src/ui/styles.css', 'utf8');
  const viewport = (window as unknown as import('happy-dom').Window).happyDOM;
  const width = window.innerWidth;
  viewport.setViewport({ width: 320 });
  document.head.append(style);
  try {
    expect(window.matchMedia('(max-width: 520px)').matches).toBe(true);
    const bar = document.querySelector('.swap-form .cta-bar')!;
    expect(getComputedStyle(bar).display).toBe('grid');
    expect(['sticky', 'fixed', 'absolute']).not.toContain(getComputedStyle(bar).position);
  } finally {
    style.remove();
    viewport.setViewport({ width });
  }
});
