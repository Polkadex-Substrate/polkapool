// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EvmBridge } from '../../src/bridge/evm.ts';
import { t } from '../../src/copy/en.ts';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';

beforeEach(() => { vi.spyOn(EvmBridge.prototype, 'nonce').mockResolvedValue(null); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

test.each([
  ['Sepolia', 'Polkadex testnet'],
  // Exercise configured mainnet names with fake testnet services; no live network or signing.
  ['Ethereum', 'Polkadex'],
])('Move token chips name their own side (%s / %s)', async (remote, local) => {
  const m = mountApp({ net: { ...TESTNET, label: local, bridge: { ...TESTNET.bridge!, chainName: remote } } });
  const user = userEvent.setup();
  await settle(m);
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  const directionPicker = await screen.findByLabelText(t('move.direction'));
  for (const direction of ['in', 'out', 'in'] as const) {
    await user.selectOptions(directionPicker, direction);
    const fromNetwork = direction === 'in' ? remote : local;
    const toNetwork = direction === 'in' ? local : remote;
    const from = screen.getByLabelText(t('move.from', { network: fromNetwork })) as HTMLSelectElement;
    const to = screen.getByLabelText(t('move.to', { network: toNetwork })) as HTMLSelectElement;
    for (const asset of ['PDEX', 'USDT'] as const) {
      await user.selectOptions(to, asset);
      for (const [picker, network] of [[from, fromNetwork], [to, toNetwork]] as const) {
        const chip = picker.closest('.move-token-field')!.querySelector('.token-chip')!;
        expect.soft(chip.querySelector('.token-name')!.textContent).toBe(network);
        expect(picker.value).toBe(asset);
        expect(chip.querySelector('.token-identity > span')!.textContent).toBe(asset === 'PDEX' ? 'PDEX' : 'tUSDT');
      }
      expect(m.services().move!.getSnapshot().form).toMatchObject({ direction, asset });
    }
  }
  expect(m.send).not.toHaveBeenCalled();
  expect(m.chain.send).not.toHaveBeenCalled();
  expect(m.f.sent).toHaveLength(0);
});
