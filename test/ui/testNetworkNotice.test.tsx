// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MAINNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { connectionName } from '../../src/ui/connectionName.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const badge = t('network.testnet.badge');
const notice = t('network.testnet.banner');
const connected = t('network.connection.connected');
const indicator = (label = badge, network = TESTNET.label) =>
  screen.getByRole('link', { name: connectionName(label, connected, network) });

test('test network warning moves from the notice to the header, while the connected state and accessible name stay', async () => {
  const m = mountApp(); const user = userEvent.setup();
  await settle(m);
  const link = indicator();
  const close = screen.getByRole('button', { name: t('shell.dismissNotice') });
  expect(screen.getByText(notice).closest('[role="note"]')).toBeTruthy();
  expect.soft(within(link).queryByText(badge, { exact: true })).toBeNull();
  expect(within(link).getByRole('status').textContent).toBe(connected);
  close.focus();
  await user.keyboard('{Enter}');
  expect(screen.queryByText(notice)).toBeNull();
  expect(indicator()).toBe(link);
  expect(within(link).getByText(badge, { exact: true })).toBeTruthy();
  expect(within(link).getByRole('status').textContent).toBe(connected);
  await user.click(screen.getByRole('link', { name: t('nav.pool') }));
  expect(indicator()).toBe(link);
  expect(within(link).getByText(badge, { exact: true })).toBeTruthy();
  expect(screen.queryByText(notice)).toBeNull();
});

test('testnet without the banner feature still identifies the test network in the header', async () => {
  const m = mountApp({ net: { ...TESTNET, features: { ...TESTNET.features, testnetBanner: false } } });
  await settle(m);
  expect(screen.queryByText(notice)).toBeNull();
  expect(within(indicator()).getByText(badge, { exact: true })).toBeTruthy();
  expect(within(indicator()).getByRole('status').textContent).toBe(connected);
});

test('the mainnet network label and connected state remain unchanged in a fixture', async () => {
  const m = mountApp({ net: MAINNET });
  await settle(m);
  expect(screen.queryByText(notice)).toBeNull();
  const link = indicator(t('network.mainnet.badge'), MAINNET.label);
  expect(within(link).getByText(t('network.mainnet.badge'), { exact: true })).toBeTruthy();
  expect(within(link).queryByText(badge, { exact: true })).toBeNull();
  expect(within(link).getByRole('status').textContent).toBe(connected);
});
