// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { captureReview, captureStage } from '../helpers/payoutPreview.ts';
import { t } from '../../src/copy/en.ts';
import { CONTRACT, ETH } from '../helpers/moveSetup.ts';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { EvmBridge } from '../../src/bridge/evm.ts';
import { connectPolkadex, mountApp, screenRoute, settle } from '../helpers/mountApp.tsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const uncapped = { ...TESTNET, bridge: { ...TESTNET.bridge!, advisoryCaps: { in: { PDEX: null, USDT: null }, out: { PDEX: null, USDT: null } } } };

test('an outbound review shows the rounded amount, what it was rounded from, and an unchecked block list honestly', async () => {
  const m = mountApp({ net: uncapped }), user = userEvent.setup(); await settle(m);
  vi.mocked(m.chain.route).mockResolvedValue({ ...screenRoute, localDecimals: 12, evmDecimals: 6 });
  m.f.setBalances({ native: { free: 10n ** 18n, reserved: 0n, frozen: 0n }, usdt: { balance: 10n ** 18n, status: 'Liquid' } });
  await user.click(screen.getByRole('button', { name: t('move.across') })); await connectPolkadex(user);
  await user.selectOptions(screen.getByLabelText(t('move.direction')), 'out');
  await user.selectOptions(screen.getByLabelText(/^To (Sepolia|Polkadex testnet)$/), 'USDT');
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1.0000001');
  await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), ETH);
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('We round down from 1.0000001 tUSDT. The other network takes fewer digits after the point. The rest stays in your wallet.')).toBeTruthy();
  expect(within(dialog).getAllByText('1 tUSDT').length).toBeGreaterThan(0);
  captureReview(dialog, 'rounding');
  expect(within(dialog).getByText('Not checked for this token')).toBeTruthy();
});

test('an amount too small to arrive names the smallest amount on screen', async () => {
  const m = mountApp(), user = userEvent.setup(); await settle(m);
  vi.mocked(m.chain.route).mockResolvedValue({ ...screenRoute, localDecimals: 12, evmDecimals: 6 });
  await user.click(screen.getByRole('button', { name: t('move.across') })); await connectPolkadex(user);
  await user.selectOptions(screen.getByLabelText(t('move.direction')), 'out');
  await user.selectOptions(screen.getByLabelText(/^To (Sepolia|Polkadex testnet)$/), 'USDT');
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '0.0000001');
  await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), ETH);
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  expect(await screen.findByText(t('move.roundsToZero', { min: '0.000001 tUSDT', chain: 'Sepolia' }), { selector: '[role=alert]' })).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(m.chain.send).not.toHaveBeenCalled();
  expect(m.send).not.toHaveBeenCalled();
  captureStage('minimum');
});

test('a token that offers the issuer check shows the answer in the review', async () => {
  const net = { ...TESTNET, bridge: { ...TESTNET.bridge!, blockListCheck: { PDEX: false, USDT: true } } };
  const m = mountApp({ net }), user = userEvent.setup(); await settle(m);
  const list = vi.spyOn(EvmBridge.prototype, 'blockList').mockResolvedValue('clear');
  await user.click(screen.getByRole('button', { name: t('move.across') })); await connectPolkadex(user);
  await user.selectOptions(screen.getByLabelText(/^To (Sepolia|Polkadex testnet)$/), 'USDT');
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  expect(within(await screen.findByRole('dialog')).getByText('The address you send from is not on the list.')).toBeTruthy();
  expect(list).toHaveBeenCalledWith(CONTRACT, ETH, true);
});

test('moving out checks the address that will get the tokens', async () => {
  const net = { ...TESTNET, bridge: { ...TESTNET.bridge!, blockListCheck: { PDEX: false, USDT: true } } };
  const m = mountApp({ net }), user = userEvent.setup(); await settle(m);
  const list = vi.spyOn(EvmBridge.prototype, 'blockList').mockResolvedValue('clear');
  m.f.setBalances({ native: { free: 10n ** 18n, reserved: 0n, frozen: 0n }, usdt: { balance: 10n ** 15n, status: 'Liquid' } });
  await user.click(screen.getByRole('button', { name: t('move.across') })); await connectPolkadex(user);
  await user.selectOptions(screen.getByLabelText(t('move.direction')), 'out');
  await user.selectOptions(screen.getByLabelText(/^To (Sepolia|Polkadex testnet)$/), 'USDT');
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), ETH);
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText('List of bans from the token issuer')).toBeTruthy();
  expect(dialog.getByText('The address you send to is not on the list.')).toBeTruthy();
  expect(list).toHaveBeenCalledWith(CONTRACT, ETH, true);
  expect(m.chain.send).not.toHaveBeenCalled();
});

test('the advisory cap is stated in the review and named when an amount is above it', async () => {
  const m = mountApp(), user = userEvent.setup(); await settle(m);
  m.f.setBalances({ native: { free: 10n ** 18n, reserved: 0n, frozen: 0n }, usdt: { balance: 10n ** 15n, status: 'Liquid' } });
  await user.click(screen.getByRole('button', { name: t('move.across') })); await connectPolkadex(user);
  await user.selectOptions(screen.getByLabelText(t('move.direction')), 'out');
  await user.selectOptions(screen.getByLabelText(/^To (Sepolia|Polkadex testnet)$/), 'USDT');
  await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), ETH);
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '2501');
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  expect(await screen.findByText(t('move.capExceeded', { cap: '2500 tUSDT' }))).toBeTruthy();
  await user.clear(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' }))); await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '10');
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  expect(within(await screen.findByRole('dialog')).getByText('During launch, this app caps each move at 2500 tUSDT. The network does not set this limit.')).toBeTruthy();
});
