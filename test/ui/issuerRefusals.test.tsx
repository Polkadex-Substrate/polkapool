// @vitest-environment happy-dom
// #225. Only the test configuration enables the simulated issuer check.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { EvmBridge } from '../../src/bridge/evm.ts';
import { t } from '../../src/copy/en.ts';
import { connectPolkadex, mountApp, settle } from '../helpers/mountApp.tsx';
import { CONTRACT, ETH } from '../helpers/moveSetup.ts';
import { payoutPreview } from '../helpers/payoutPreview.ts';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { pickDirection } from '../helpers/direction.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const warnings = {
  'move.senderListed': 'Nothing was sent. The token issuer does not let you send from this Ethereum address.',
  'move.recipientListed': 'Nothing was sent. This address cannot get this token on Sepolia. Choose another address.',
  'move.contractListed': 'Nothing was sent. Moves to Sepolia are on hold. The token issuer does not allow the receiving contract.',
  'move.blockListUnavailable': 'Nothing was sent. We could not check if the token issuer allows this address. Try again in a moment.',
};

test.each([
  ['move.senderListed', ETH],
  ['move.recipientListed', ETH],
  ['move.contractListed', CONTRACT],
  ['move.blockListUnavailable', ETH],
] as const)('issuer refusal on the transfer card: %s', async (key, target) => {
  const net = { ...TESTNET, bridge: { ...TESTNET.bridge!, blockListCheck: { PDEX: false, USDT: true } } };
  const m = mountApp({ net }), user = userEvent.setup();
  await settle(m);
  const read = vi.spyOn(EvmBridge.prototype, 'blockList').mockImplementation(async (_token, who) => {
    if (who !== target) return 'clear';
    return key === 'move.blockListUnavailable' ? 'notChecked' : 'listed';
  });
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  await connectPolkadex(user);
  const incoming = key === 'move.senderListed';
  if (incoming) await user.click(screen.getByRole('button', { name: t('move.connectEthereum') }));
  else await pickDirection(user, 'out');
  await user.selectOptions(screen.getByLabelText(/^To (Sepolia|Polkadex testnet)$/), 'USDT');
  if (!incoming) await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), ETH);
  const amount = screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })) as HTMLInputElement;
  await user.type(amount, '1');
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  const alert = await screen.findByText(t(key, { chain: 'Sepolia' }));
  expect(alert.textContent).toBe(warnings[key]);
  expect(alert.getAttribute('role')).toBe('alert');
  expect(read).toHaveBeenCalledWith(expect.any(String), target, true);
  expect(amount.value).toBe('1');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(m.chain.send).not.toHaveBeenCalled();
  expect(m.send).not.toHaveBeenCalled();
  const dir = process.env.POLKAPOOL_PAYOUT_PREVIEWS;
  if (dir) writeFileSync(join(dir, key + '.html'), payoutPreview(alert.closest<HTMLElement>('.move-card')!), { flag: 'wx' });
});
