// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EvmBridge } from '../../src/bridge/evm.ts';
import { COPY, t } from '../../src/copy/en.ts';
import { mountApp, screenRoute, settle } from '../helpers/mountApp.tsx';
import { ALICE, CONTRACT, ETH } from '../helpers/moveSetup.ts';
import { pickDirection } from '../helpers/direction.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function open(direction: 'in' | 'out', value = '12.50') {
  const m = mountApp(), user = userEvent.setup();
  await settle(m);
  await user.click(screen.getByRole('button', { name: COPY['move.across'] }));
  await pickDirection(user, direction);
  await user.selectOptions(screen.getByLabelText(/^From (Sepolia|Polkadex testnet)$/), 'USDT');
  const amount = screen.getByLabelText<HTMLInputElement>('Amount of tUSDT');
  await user.type(amount, value);
  const action = amount.form!.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const recipient = screen.getByLabelText(direction === 'in' ? COPY['move.pasteRecipient'] : 'Address that gets the funds on Sepolia');
  return { m, user, amount, action, recipient, c: m.services().move! };
}

const extension = t('wallet.connectWith', { name: 'polkadot.js' });

test.each(['in', 'out'] as const)('direct %s: Enter opens the Polkadex picker and Escape preserves the transfer', async direction => {
  const { user, amount, action, m, c } = await open(direction);
  expect(action.textContent).toBe(direction === 'in' ? 'Connect Polkadex to receive' : 'Connect Polkadex to send');
  await user.keyboard('{Enter}');
  await screen.findByRole('button', { name: extension });
  await user.keyboard('{Escape}');
  await waitFor(() => expect(document.activeElement === action).toBe(true));
  expect(amount.value).toBe('12.50');
  expect(c.getSnapshot().form).toMatchObject({ direction, asset: 'USDT' });
  await user.click(action);
  await user.click(await screen.findByRole('button', { name: extension }));
  await waitFor(() => expect(action.textContent).toBe(direction === 'in' ? 'Connect Ethereum to send' : 'Connect Ethereum to receive'));
  await user.click(action);
  await waitFor(() => expect(action.textContent).toBe(COPY['move.review']));
  expect(c.getSnapshot().review).toBeNull();
  expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

test('a pasted Polkadex address needs only the sending wallet and still needs confirmation', async () => {
  const { user, action, recipient, c } = await open('in');
  fireEvent.change(recipient, { target: { value: ALICE } });
  expect(action.textContent).toBe('Connect Ethereum to send');
  await user.click(action);
  await waitFor(() => expect(c.getSnapshot().evmAccount).toBe(ETH));
  expect(c.getSnapshot().account).toBeNull();
  await user.click(action);
  await waitFor(() => expect(c.getSnapshot().review?.recipient).toBe(ALICE));
  expect(c.getSnapshot().recipientConfirmed).toBe(false);
});

test('a pasted Ethereum recipient needs only the sending wallet', async () => {
  const { user, action, recipient, c } = await open('out');
  fireEvent.change(recipient, { target: { value: ETH } });
  await user.click(action);
  await user.click(await screen.findByRole('button', { name: extension }));
  await waitFor(() => expect(action.textContent).toBe(COPY['move.review']));
  expect(c.getSnapshot().evmAccount).toBeNull();
  await user.click(action);
  await waitFor(() => expect(c.getSnapshot().review?.recipient).toBe(ETH));
  expect(c.getSnapshot().recipientConfirmed).toBe(false);
});

test.each([
  ['in', '0', '', 'move.amountInvalid'],
  ['in', '-1', '', 'move.amountInvalid'],
  ['out', '1e2', '', 'move.amountInvalid'],
  ['out', '1.2.3', '', 'move.amountInvalid'],
  ['out', '1.0000001', '', 'move.amountInvalid'],
  ['in', '2501', '', 'move.capExceeded'],
  ['out', '2501', '', 'move.capExceeded'],
  ['in', '1', 'es', 'move.pastedInvalid'],
  ['out', '1', '0x11', 'move.evmAddress'],
  ['out', '1', '0x' + '0'.repeat(40), 'move.evmAddress'],
  ['out', '1', '0x' + 'g'.repeat(40), 'move.evmAddress'],
  ['out', '1', CONTRACT, 'move.evmRecipientContract'],
] as const)('%s refuses %s with recipient "%s" before wallet access', async (direction, text, to, key) => {
  const { user, action, c, recipient, amount } = await open(direction, text);
  fireEvent.change(recipient, { target: { value: to } });
  const connect = vi.spyOn(c, 'connect');
  await user.click(action);
  await waitFor(() => expect(c.getSnapshot().error).toBe(key));
  const warnings = {
    'move.pastedInvalid': 'This address failed the Polkadex check. It must start with "es". Copy the full address from your wallet and paste it again.',
    'move.evmAddress': 'Nothing was sent. After 0x, use 40 digits or letters (20 bytes). Use 0 to 9, a to f or A to F. They cannot all be zero. Paste the full Ethereum address again.',
    'move.evmRecipientContract': 'Nothing was sent. This is a token or network contract. You can never claim tokens sent to it. Paste the Ethereum wallet address that should get them.',
  };
  if (key === 'move.pastedInvalid' || key === 'move.evmAddress' || key === 'move.evmRecipientContract') {
    expect(amount.value).toBe(text);
    expect((recipient as HTMLInputElement).value).toBe(to);
    expect(amount.form!.querySelector('[role="alert"]')?.textContent).toBe(warnings[key]);
  }
  if (key === 'move.amountInvalid') {
    expect(screen.getByText('Use digits and at most one point. Stay above zero. Check the token limit on decimal places.')).toBeTruthy();
    expect(amount.value).toBe(text);
  }
  expect(document.querySelector('.wallet-panel')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(connect).not.toHaveBeenCalled();
});

test('a valid source amount that cannot arrive exactly needs fewer digits, not automatic rounding', async () => {
  const { user, action, amount, m, c } = await open('in', '0.0000001');
  vi.mocked(m.chain.route).mockResolvedValue({ ...screenRoute, evmDecimals: 12 });
  const connect = vi.spyOn(c, 'connect');
  await user.click(action);
  await waitFor(() => expect(c.getSnapshot().error).toBe('move.precision'));
  expect(screen.getByText('This exact amount will not work on the other network. Try fewer digits after the point.')).toBeTruthy();
  expect(amount.value).toBe('0.0000001');
  expect(document.querySelector('.wallet-panel')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(connect).not.toHaveBeenCalled();
});

test('a failed route read does not open a wallet', async () => {
  const { user, action, c } = await open('out');
  vi.mocked(EvmBridge.prototype.checkRoute).mockRejectedValue(new Error('offline'));
  await user.click(action);
  await waitFor(() => expect(c.getSnapshot().error).toBe('move.routeUnchecked'));
  expect(document.querySelector('.wallet-panel')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
});

test.each(['pause', 'account', 'edit', 'leave', 'runtime', 'late failure'] as const)('a late wallet check is invalidated by %s', async change => {
  const { m, user, action, c } = await open('out');
  let finish!: () => void;
  vi.mocked(m.chain.route).mockImplementationOnce(() => new Promise((resolve, reject) => {
    finish = () => change === 'late failure' ? reject(new Error('move.rpc')) : resolve(screenRoute);
  }));
  await user.click(action);
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  if (change === 'pause') vi.spyOn(c, 'allows').mockReturnValue(false);
  if (change === 'runtime' || change === 'late failure') act(() => m.f.upgrade());
  if (change === 'account') await act(async () => { await m.services().wallet!.connect('polkadot-js'); });
  if (change === 'edit') act(() => c.setForm({ text: '' }));
  if (change === 'leave') await user.click(screen.getByRole('button', { name: COPY['move.local'] }));
  await act(async () => finish());
  if (change === 'late failure') expect(c.getSnapshot().error).toBe('move.changed');
  expect(document.querySelector('.wallet-panel')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(c.getSnapshot().review).toBeNull();
  expect(m.chain.send).not.toHaveBeenCalled();
});

test('editing the amount behind a wallet menu revokes the request', async () => {
  const { user, action, c, m } = await open('out');
  const connect = vi.spyOn(m.services().wallet!, 'connect');
  await user.click(action);
  const access = await screen.findByRole('button', { name: extension });
  act(() => c.setForm({ text: '0' }));
  await user.click(access);
  expect(connect).not.toHaveBeenCalled();
});

test.each(['offline', 'upgradeRequired', 'routeMismatch', 'wrongNetwork'] as const)('a new %s warning comes before the wallet prompt', async reason => {
  const { user, action, c, m } = await open('in');
  const session = m.services().session!;
  if (reason === 'offline') vi.spyOn(session, 'state').mockReturnValue('offline');
  if (reason === 'upgradeRequired') vi.spyOn(m.chain, 'ready').mockReturnValue(false);
  if (reason === 'routeMismatch') vi.spyOn(session, 'selfCheck').mockResolvedValue(['wrong token']);
  if (reason === 'wrongNetwork') vi.spyOn(EvmBridge.prototype, 'checkRoute').mockRejectedValue(new Error('move.wrongNetwork'));
  await user.click(action);
  await waitFor(() => expect(c.getSnapshot().error).toBe('move.' + reason));
  expect(document.querySelector('.wallet-panel')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('a connection lost with the account picker open stops wallet access', async () => {
  const { user, action, m } = await open('out');
  const connect = vi.spyOn(m.services().wallet!, 'connect');
  await user.click(action);
  const access = await screen.findByRole('button', { name: extension });
  vi.spyOn(m.services().session!, 'state').mockReturnValue('offline');
  await user.click(access);
  expect(connect).not.toHaveBeenCalled();
  expect((await screen.findByRole('alert')).textContent).toContain('Connect to Polkadex testnet');
});

test('a change to the pasted address while checking never opens the sending wallet', async () => {
  const { user, action, m, c, recipient } = await open('in');
  const connect = vi.spyOn(c, 'connect');
  fireEvent.change(recipient, { target: { value: ALICE } });
  let finish!: () => void;
  vi.mocked(m.chain.route).mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(screenRoute); }));
  await user.click(action);
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  act(() => c.setPastedRecipient(''));
  await act(async () => finish());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(connect).not.toHaveBeenCalled();
  expect(action.textContent).toBe('Connect Polkadex to receive');
});

test.each(['runtime', 'pause', 'signing', 'upgrade'] as const)('rechecks %s on wallet access, after the picker opens', async change => {
  const { user, action, c, m } = await open('out');
  const connect = vi.spyOn(m.services().wallet!, 'connect');
  await user.click(action);
  const access = await screen.findByRole('button', { name: extension });
  if (change === 'runtime') act(() => m.f.upgrade());
  if (change === 'pause') vi.spyOn(c, 'allows').mockReturnValue(false);
  if (change === 'upgrade') vi.spyOn(m.chain, 'ready').mockReturnValue(false);
  if (change === 'signing') {
    const session = m.services().session!;
    vi.spyOn(session, 'capabilities').mockReturnValue({ ...session.capabilities(), signing: { ok: false, reason: 'runtime.checking' } });
  }
  await user.click(access);
  expect(connect).not.toHaveBeenCalled();
});

test.each([
  ['Liquid', 'move.feeUnavailable', 'The move fee or the unit for this amount failed a check.'],
  ['Frozen', 'move.receivingBalance', 'The Polkadex wallet cannot accept this amount. Check its token status. For a new wallet, check how much PDEX you need.'],
  ['Blocked', 'move.receivingBalance', 'The Polkadex wallet cannot accept this amount. Check its token status. For a new wallet, check how much PDEX you need.'],
] as const)('incoming tUSDT stops before review for a %s wallet with %s', async (status, key, message) => {
  const { user, amount, action, recipient, m, c } = await open('in');
  fireEvent.change(recipient, { target: { value: ALICE } });
  await user.click(action);
  await waitFor(() => expect(c.getSnapshot().evmAccount).toBe(ETH));
  m.f.setBalances({ native: { free: 10n ** 18n, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status } });
  const quote = vi.mocked(EvmBridge.prototype.quote).mockRejectedValue(new Error('move.feeUnavailable'));
  await user.click(action);
  await waitFor(() => expect(c.getSnapshot().error).toBe(key));
  expect(quote).toHaveBeenCalledTimes(status === 'Liquid' ? 1 : 0);
  expect(c.getSnapshot().review).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(amount.value).toBe('12.50');
  expect(m.send).not.toHaveBeenCalled();
  expect(m.chain.send).not.toHaveBeenCalled();
  expect(amount.form!.querySelector('[role="alert"]')?.textContent).toBe(message);
});
