// @vitest-environment happy-dom
// UI-14 / rule 7: no rendered screen shows an unfilled {variable}. Each screen is mounted with the testnet config.
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../src/copy/en.ts';
import { loaders } from '../../src/features/bridge/loaders.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { plain } from '../helpers/nb.ts';
import { directionButton, findDirection, pickDirection } from '../helpers/direction.ts';

beforeAll(async () => { await Promise.all([loaders.screen(), loaders.controller()]); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const body = () => document.body.textContent ?? '';

test.each(['/', '/pool', '/activity', '/status', '/help', '/nope'])('%s renders no brace', async (path) => {
  const m = mountApp(); await settle(m);
  if (path !== '/') { await act(async () => { await m.router.navigate(path); }); await settle(m); await screen.findByRole('heading', { level: 1 }); }
  expect(body()).not.toContain('{');
});

test('Swap with the settings and the keep-minimum toggle on, Pool with settings and fees, show config values', async () => {
  const m = mountApp(), user = userEvent.setup(); await settle(m);
  await user.click(screen.getByRole('button', { name: t('swap.settings') }));
  await user.click(screen.getByRole('checkbox', { name: /Allow my wallet to go below/ }));
  expect(plain(body())).toContain('Allow my wallet to go below 1 PDEX');
  expect(plain(screen.getByRole('alert').textContent ?? '')).toBe('If your wallet falls below 1 PDEX, the network may remove it. You could lose the PDEX left in it. Turn this on only to sell all your PDEX.');
  expect(body()).not.toContain('{');
  await act(async () => { await m.router.navigate('/pool'); }); await settle(m);
  await user.click(await screen.findByRole('button', { name: t('swap.settings') }));
  expect(body()).toContain('The limit can be at most 5%.'); expect(body()).toContain('0.3% of every swap, kept in the pool'); expect(body()).not.toContain('{');
});

test('the Move screen names the chain and the network from config on the arrow, the recipient label and the steps', async () => {
  const m = mountApp(), user = userEvent.setup(); await settle(m);
  await user.click(await screen.findByRole('button', { name: t('move.across') }));
  await findDirection();
  expect(directionButton().getAttribute('aria-label')).toBe('Send the other way: Polkadex testnet to Sepolia');
  await pickDirection(user, 'out');
  expect(directionButton().getAttribute('aria-label')).toBe('Send the other way: Sepolia to Polkadex testnet');
  await user.click(screen.getByRole('button', { name: 'Send to another address' }));
  expect(screen.getByRole('textbox', { name: 'Address that gets the funds on Sepolia' })).toBeTruthy();
  expect(screen.getByLabelText('From Polkadex testnet')).toBeTruthy();
  expect(screen.getByLabelText('To Sepolia')).toBeTruthy(); expect(body()).toContain('Move to Sepolia');
  expect(body()).not.toContain('{');
});
