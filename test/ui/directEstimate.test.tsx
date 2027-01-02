// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EvmBridge } from '../../src/bridge/evm.ts';
import { t } from '../../src/copy/en.ts';
import { connectPolkadex, mountApp, screenRoute, settle } from '../helpers/mountApp.tsx';
import { ETH } from '../helpers/moveSetup.ts';
import { pickDirection } from '../helpers/direction.ts';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

async function setup(direction: 'in' | 'out') {
  const m = mountApp(), user = userEvent.setup();
  await settle(m);
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  await connectPolkadex(user);
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  await screen.findByText(t('move.ethereumLinked'));
  await pickDirection(user, direction);
  await user.selectOptions(screen.getByLabelText(/^From (Sepolia|Polkadex testnet)$/), 'USDT');
  const input = screen.getByLabelText('Amount of tUSDT');
  const enter = (value: string) => fireEvent.change(input, { target: { value } });
  vi.useFakeTimers();
  return { m, enter, c: m.services().move!, quote: vi.mocked(EvmBridge.prototype.quote) };
}

const tick = (ms = 500) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const minimum = () => screen.getByLabelText('You get at least (estimate)').textContent;
const fees = () => document.querySelector('.quote-summary > .row')!.textContent;

test.each(['in', 'out'] as const)('direct %s uses the review minimum and rounds the gas budget up', async direction => {
  const { m, enter, c, quote } = await setup(direction);
  if (direction === 'out') {
    vi.mocked(m.chain.route).mockResolvedValue({ ...screenRoute, evmDecimals: 4 });
    vi.spyOn(m.chain, 'fee').mockResolvedValue(1001n);
  }
  enter('1.234567');
  await tick();
  const shown = minimum();
  expect(shown).toBe(direction === 'in' ? '1.234567 tUSDT' : '1.2345 tUSDT');
  expect(fees()).toContain('Fees to pay (estimate)');
  expect(fees()).toContain(direction === 'in' ? '0.1 tUSDT + 0.0000000000000012 ETH' : '0.1 tUSDT + 0.000000001202 PDEX');
  expect(c.getSnapshot().review).toBeNull();
  await act(async () => { await c.review(); });
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText(t('move.receiveAmount')).nextElementSibling?.textContent).toBe(shown);
  expect(direction === 'in' ? quote : m.chain.fee).toHaveBeenCalledTimes(2);
  expect(m.send).not.toHaveBeenCalled();
  expect(m.chain.send).not.toHaveBeenCalled();
});

test('permission gas is shown on its own and never passed off as a transfer total', async () => {
  const { quote, enter } = await setup('in');
  const base = await quote(screenRoute, ETH, ETH, 1n);
  quote.mockResolvedValue({ ...base, approval: base.send, allowance: 0n, approvalGasFee: 1001n, gasFee: 0n });
  enter('1');
  await tick();
  expect(fees()).toContain('Fee to let the app spend (estimate)');
  expect(fees()).toContain('0.000000000000001202 ETH');
  expect(screen.getByText('We can check the fee to send once you set the new limit.')).toBeTruthy();
  expect(fees()).not.toContain('0 ETH');
});

test('failed reads explain missing fees without opening review or reusing an earlier amount', async () => {
  const { quote, enter, c } = await setup('in');
  enter('1');
  await tick();
  expect(minimum()).toBe('1 tUSDT');
  quote.mockRejectedValueOnce(new Error('offline'));
  enter('2');
  expect(screen.queryByText('1 tUSDT')).toBeNull();
  await tick();
  expect(screen.getByText('We could not read the quote.')).toBeTruthy();
  expect(fees()).toContain(t('value.unknown'));
  expect(c.getSnapshot().error).toBeNull();
});

test('late results cannot overwrite a new quote or survive wallet disconnect', async () => {
  const { quote, enter, c } = await setup('in');
  const base = await quote(screenRoute, ETH, ETH, 1n);
  let finish!: () => void;
  quote.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(base); }));
  enter('1');
  await tick();
  enter('2');
  await tick();
  await act(async () => { finish(); });
  expect(minimum()).toBe('2 tUSDT');
  act(() => c.disconnectEvm());
  expect(screen.queryByText('2 tUSDT')).toBeNull();
});

test('refresh hides an expired estimate until a new read completes', async () => {
  const { enter, quote } = await setup('in');
  enter('1');
  await tick();
  expect(minimum()).toBe('1 tUSDT');
  await tick(30_000);
  expect(screen.queryByText('1 tUSDT')).toBeNull();
  await tick();
  expect(minimum()).toBe('1 tUSDT');
  expect(quote).toHaveBeenCalledTimes(2);
});

test('outbound native fees include token fee once in the same unit', async () => {
  const { enter, m, c } = await setup('out');
  vi.mocked(m.chain.route).mockResolvedValue({ ...screenRoute, asset: 'PDEX', localDecimals: 12, evmDecimals: 18, tokenFee: 100000000000n });
  act(() => c.setForm({ asset: 'PDEX' }));
  enter('1');
  await tick();
  expect(fees()).toContain('0.1000000012 PDEX');
  expect(fees()).not.toContain('+');
  expect(minimum()).toBe('1 PDEX');
});

test('while waiting for a wallet, explain the missing quote without sending a request', async () => {
  const { enter, c, quote } = await setup('in');
  act(() => c.disconnectEvm());
  enter('1');
  await tick();
  expect(screen.getByText('Connect your wallet to check the fees.')).toBeTruthy();
  expect(quote).not.toHaveBeenCalled();
});

test('a partial allowance needs a reset before the new grant', async () => {
  const { quote, enter } = await setup('in');
  const base = await quote(screenRoute, ETH, ETH, 1n);
  quote.mockResolvedValue({ ...base, approval: base.send, allowance: 1n, approvalGasFee: 1000n, gasFee: 0n });
  enter('1');
  await tick();
  expect(fees()).toContain('Fee to clear the old limit (estimate)');
  expect(screen.getByText('Set the old limit to zero first. Then check the new fee.')).toBeTruthy();
});

test('a route that reopens cannot resurrect an expired quote during the next read', async () => {
  const { enter, c, m, quote } = await setup('in');
  enter('1');
  await tick();
  expect(minimum()).toBe('1 tUSDT');
  const gate = vi.spyOn(c, 'allows').mockReturnValue(false);
  const previous = c.getSnapshot();
  act(() => m.services().swap!.setText('1'));
  expect(screen.queryByText('1 tUSDT')).toBeNull();
  await tick(31_000);
  gate.mockRestore();
  quote.mockImplementationOnce(() => new Promise(() => {}));
  act(() => m.services().swap!.setText('2'));
  expect(c.getSnapshot()).toBe(previous);
  await tick();
  expect(screen.queryByText('1 tUSDT')).toBeNull();
  expect(quote).toHaveBeenCalledTimes(2);
});

test.each([
  ['move.balance', 'You need more funds for this move.'],
  ['move.noFeeToken', 'You need some ETH in your wallet to pay the network fee.'],
  ['move.capExceeded', 'This amount is over the limit.'],
  ['move.roundsToZero', 'Check the amount you want to send.'],
  ['move.precision', 'Check the amount you want to send.'],
  ['move.pastedInvalid', 'Check the address you want to use.'],
  ['move.amountInvalid', 'Check the amount you want to send.'],
  ['move.evmAddress', 'Check the address you want to use.'],
] as const)('explain %s without showing raw errors', async (key, line) => {
  const { enter, c } = await setup('in');
  vi.spyOn(c, 'readQuote').mockRejectedValue(new Error(key));
  enter('1');
  await tick();
  expect(screen.getByText(line)).toBeTruthy();
  expect(screen.queryByText(key)).toBeNull();
});
