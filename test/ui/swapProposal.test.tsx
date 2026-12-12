// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, within } from '@testing-library/react';
import { COPY } from '../../src/copy/en.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { swapProposal } from '../../e2e/support/swapProposal.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

test('the empty Swap proposal keeps the form, safety notices and a single clear next step', async () => {
  const m = mountApp({ polkadexWallet: false }); await settle(m);
  const source = document.body;
  const before = source.innerHTML;
  const preview = swapProposal({ source, copy: COPY });
  expect(source.innerHTML).toBe(before);
  const form = preview.querySelector('form')!;
  const action = form.querySelector<HTMLButtonElement>('.btn-cta')!;
  expect(action.disabled).toBe(true);
  expect(action.textContent).toBe(COPY['nav.swap']);
  expect(form.querySelector('#' + action.getAttribute('aria-describedby'))?.textContent).toBe(COPY['swap.cta.enterAmount']);
  expect(preview.querySelector('header .wallet-menu button')!.textContent).toContain(COPY['wallet.connectWallet']);
  expect(preview.textContent).not.toContain(COPY['wallet.get']);
  expect(preview.textContent).not.toContain(COPY['swap.subtitle']);
  expect(within(form).getAllByRole('textbox')).toHaveLength(2);
  expect(form.querySelector('#swap-issue')!.getAttribute('aria-live')).toBe('polite');
  expect(preview.querySelector('.settings-button')).toBeTruthy();
  expect(preview.querySelector('details .route-entries')!.textContent).toContain(COPY['route.buy']);
  expect(form.querySelector('details')!.textContent).toContain(COPY['swap.amountHint']);
});

test('the comparison cannot conceal a warning or an existing connection notice', async () => {
  const m = mountApp({ polkadexWallet: false }); await settle(m);
  const source = document.body;
  const issue = source.querySelector('#swap-issue')!;
  issue.textContent = COPY['swap.keepMinWarn'];
  const chip = document.createElement('p');
  chip.className = 'info-chip';
  chip.textContent = COPY['quote.singleSource.main'];
  issue.before(chip);
  const preview = swapProposal({ source, copy: COPY });
  expect(preview.querySelector('#swap-issue')!.textContent).toBe(issue.textContent);
  expect(preview.querySelector('#swap-issue')!.closest('details')).toBeNull();
  expect(preview.querySelector('.info-chip')!.closest('details')).toBeTruthy();
  expect(preview.querySelector('.info-chip')!.textContent).toBe(chip.textContent);
});
