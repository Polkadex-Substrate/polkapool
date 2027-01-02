// @vitest-environment happy-dom
// J2 step 3 on screen: the review says whether the Ethereum address is the
// connected wallet or a typed one, and a typed one needs the tick.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../src/copy/en.ts';
import { flush } from '../helpers/fakeSession.ts';
import { connectPolkadex, mountApp, settle } from '../helpers/mountApp.tsx';
import { pickDirection } from '../helpers/direction.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const OTHER = `0x${'ab'.repeat(20)}`;

async function moveOut(m: ReturnType<typeof mountApp>, user: ReturnType<typeof userEvent.setup>, recipient: string, clear = false) {
  await settle(m);
  await user.click(screen.getByRole('button', { name: t('move.across') })); await connectPolkadex(user);
  await user.click(screen.getByRole('button', { name: t('move.connectEthereum') })); await act(async () => { await flush(); });
  await user.selectOptions(screen.getByLabelText(/^To (Sepolia|Polkadex testnet)$/), 'USDT');
  await pickDirection(user, 'out');
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  if (recipient) await user.click(screen.getByRole('button', { name: 'Send to another address' }));
  if (recipient) await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), recipient);
  if (clear) await user.click(screen.getByRole('button', { name: 'Clear other address' }));
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  return screen.findByRole('dialog');
}

test('a typed Ethereum address is labelled as typed and the confirm button waits for "this is my address"', async () => {
  const m = mountApp(), user = userEvent.setup(), dialog = await moveOut(m, user, OTHER);
  expect(within(dialog).getByText(OTHER)).toBeTruthy(); expect(within(dialog).getByText(t('move.pastedLabel'))).toBeTruthy();
  expect(within(dialog).queryByText(t('move.recipientConnected'))).toBeNull();
  const confirm = within(dialog).getByRole('button', { name: t('move.confirm') }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  await user.click(within(dialog).getByRole('checkbox', { name: 'This is my address on Sepolia. If I send tokens to the wrong address, I cannot get them back.' }));
  expect(confirm.disabled).toBe(false);
  await user.click(confirm); await act(async () => { await flush(); });
  expect(m.chain.send).toHaveBeenCalledOnce();
});

test('the connected Ethereum wallet is labelled as such and needs no tick', async () => {
  const m = mountApp(), user = userEvent.setup(), dialog = await moveOut(m, user, '');
  expect(within(dialog).getByText('Yes. It is the address of the wallet you connected.')).toBeTruthy();
  expect(within(dialog).queryByRole('checkbox')).toBeNull();
  await user.click(within(dialog).getByRole('button', { name: t('move.confirm') })); await act(async () => { await flush(); });
  expect(m.chain.send).toHaveBeenCalledOnce();
});

test('explicitly clearing a typed destination restores the connected wallet at review', async () => {
  const m = mountApp(), dialog = await moveOut(m, userEvent.setup(), OTHER, true);
  expect(within(dialog).queryByText(OTHER)).toBeNull();
  expect(within(dialog).getByText(t('move.recipientConnected'))).toBeTruthy();
  expect(m.chain.send).not.toHaveBeenCalled();
});
