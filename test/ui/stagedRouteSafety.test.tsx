// @vitest-environment happy-dom
// #225. Status can change between steps, during review or before the wallet opens.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EvmBridge } from '../../src/bridge/evm.ts';
import { StatusClient } from '../../src/chain/statusClient.ts';
import { t } from '../../src/copy/en.ts';
import { flush } from '../helpers/fakeSession.ts';
import { COMMITMENT } from '../helpers/moveSetup.ts';
import { connectPolkadex, mountApp, settle } from '../helpers/mountApp.tsx';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fixtures only')));
  vi.spyOn(EvmBridge.prototype, 'nonce').mockResolvedValue(null);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const button = (name: string) => screen.getByRole('button', { name });
async function select(mode: 'buy' | 'sell' | 'across') {
  let paused = '';
  vi.spyOn(StatusClient.prototype, 'allows').mockImplementation(op => op !== paused);
  const m = mountApp(), user = userEvent.setup();
  await settle(m);
  await user.click(button(t(mode === 'across' ? 'move.across' : mode === 'buy' ? 'route.buy' : 'route.sell')));
  await connectPolkadex(user);
  const pause = async (feature: string) => {
    paused = feature;
    await act(async () => { await m.services().status!.refresh(); await flush(); });
  };
  return { m, user, pause };
}

async function stage(mode: 'buy' | 'sell' | 'across') {
  const { m, user, pause } = await select(mode);
  if (mode === 'sell') {
    await user.type(screen.getByLabelText(t('move.amount', { asset: 'PDEX' })), '1');
    await user.click(button(t('move.startSwap')));
  } else {
    await user.click(button(t('move.connectEthereum')));
    if (mode === 'across') {
      await user.selectOptions(screen.getByLabelText(t('move.token')), 'USDT');
      await pause('swap');
    }
    await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
    await user.click(button(t('move.review')));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: t('move.confirm') }));
    await act(async () => { await flush(); });
    expect(m.send).toHaveBeenCalledOnce();
    expect(() => m.send.mock.calls[0]![2]!()).not.toThrow();
    m.sent.mockResolvedValue(COMMITMENT);
    vi.mocked(m.chain.delivered).mockResolvedValue(true);
    if (mode === 'across') await pause('moveIn');
    await user.click(button(t('move.recheck')));
    await act(async () => { await flush(); });
    expect(m.services().move!.getSnapshot().record?.state).toBe('delivered');
    if (mode === 'buy') await user.click(button(t('move.continueSwap')));
  }
  return { m, user, pause };
}

test('a swap pause permits a direct transfer and a later transfer pause permits recovery', async () => {
  await stage('across');
});

for (const [mode, feature] of [
  ['sell', 'moveOut'], ['sell', 'routeSell'], ['sell', 'swap'],
  ['buy', 'moveIn'], ['buy', 'routeBuy'], ['buy', 'swap'],
] as const) {
  test.each(['confirm', 'wallet'])(mode + ' checks ' + feature + ' again at %s', async timing => {
    const { m, user, pause } = await stage(mode);
    await screen.findByLabelText(/You pay/);
    await act(async () => { m.timers.runAll(); await flush(); });
    await user.click(button(t('swap.review')));
    const confirm = within(await screen.findByRole('dialog')).getByRole('button', { name: t('swap.confirm') });
    if (timing === 'confirm') await pause(feature);
    await user.click(confirm);
    await act(async () => { await flush(); });
    if (timing === 'confirm') {
      expect(m.f.sent).toHaveLength(0);
      // A paused standalone swap already disables Confirm. Route-only pauses
      // are checked after refreshing the status document during confirmation.
      if (feature === 'swap') expect(m.services().swap!.getSnapshot().confirmEnabled).toBe(false);
      else expect(m.services().swap!.getSnapshot().review).toBeNull();
    } else {
      expect(m.f.sent).toHaveLength(1);
      await pause(feature);
      expect(() => m.f.sent[0]!.h.beforeWallet!()).toThrow();
    }
  });
}

test('Buy refuses account access after its swap pauses', async () => {
  const { m, pause } = await select('buy');
  await pause('swap');
  const request = vi.fn().mockResolvedValue([]);
  await act(async () => { await m.services().move!.connect({ request }); });
  expect(request).not.toHaveBeenCalled();
  expect(m.services().move!.getSnapshot().error).toBe('move.paused');
});

test.each(['eth_requestAccounts', 'eth_chainId', 'eth_accounts'])('Buy stops connecting if paused during %s', async pending => {
  const { m, pause } = await select('buy');
  const request = vi.fn(async ({ method }: { method: string }) => {
    if (method === pending) await pause('routeBuy');
    return method === 'eth_chainId' ? (pending === method ? '0x1' : '0xaa36a7') : ['0x' + '11'.repeat(20)];
  });
  await act(async () => { await m.services().move!.connect({ request }); });
  expect(request.mock.calls.at(-1)![0].method).toBe(pending);
  expect(m.services().move!.getSnapshot()).toMatchObject({ error: 'move.paused', evmAccount: null, busy: false });
});
