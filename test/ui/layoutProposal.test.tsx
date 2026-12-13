// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { COPY } from '../../src/copy/en.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { layoutProposal } from '../../e2e/support/layoutProposal.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

for (const state of ['incoming', 'outgoing'] as const) {
  test(`detached ${state} preview preserves the original form and visible protections`, async () => {
    const m = mountApp({ path: '/', polkadexWallet: false }), user = userEvent.setup(); await settle(m);
    await user.click(screen.getByRole('button', { name: COPY['move.across'] }));
    const direction = await screen.findByLabelText(COPY['move.direction']);
    await user.selectOptions(direction, state === 'incoming' ? 'in' : 'out');
    const source = document.body, original = source.innerHTML;
    const preview = layoutProposal({ source, state, copy: COPY });
    expect(source.innerHTML === original).toBe(true);
    const button = preview.querySelector<HTMLButtonElement>('form .btn-cta')!;
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe('Review move');
    const hint = preview.querySelector('#' + button.getAttribute('aria-describedby'))!;
    expect(hint.textContent).toBe(COPY['swap.cta.enterAmount']);
    expect(hint.closest('details')).toBeNull();
    expect(preview.querySelector('.trade-support')).toBeNull();
    expect(preview.querySelector('header .wallet-menu button')?.textContent).toContain(COPY['wallet.connectWallet']);
    expect(preview.querySelector('.move-card .note')!.textContent).toBe(COPY['move.separate']);
    expect(preview.querySelector('.move-steps')!.closest('details')).toBeNull();
    expect(preview.querySelectorAll('.move-wallets button')).toHaveLength(2);
    expect(preview.querySelector('.move-fields input[autocomplete="off"][spellcheck="false"]')).toBeTruthy();
    expect(preview.querySelector('select')!.value).toBe(state === 'incoming' ? 'in' : 'out');
  });
}
