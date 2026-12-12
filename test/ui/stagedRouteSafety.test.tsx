// @vitest-environment happy-dom
// #225. Status can change between steps, during review or before the wallet opens.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { loaders } from '../../src/features/bridge/loaders.ts';
import { EvmBridge } from '../../src/bridge/evm.ts';
import { StatusClient } from '../../src/chain/statusClient.ts';
import { t } from '../../src/copy/en.ts';
import { flush, memoryStorage, TX_HASH } from '../helpers/fakeSession.ts';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { ALICE, COMMITMENT, ETH } from '../helpers/moveSetup.ts';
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
  const block = (feature: string) => { paused = feature; };
  const pause = async (feature: string) => {
    block(feature);
    await act(async () => { await m.services().status!.refresh(); await flush(); });
  };
  return { m, user, pause, block };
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
  const { m, block } = await select('buy');
  const request = vi.fn(async ({ method }: { method: string }) => {
    if (method === pending) block('routeBuy');
    return method === 'eth_chainId' ? (pending === method ? '0x1' : '0xaa36a7') : ['0x' + '11'.repeat(20)];
  });
  await act(async () => { await m.services().move!.connect({ request }); });
  expect(request.mock.calls.at(-1)![0].method).toBe(pending);
  expect(m.services().move!.getSnapshot()).toMatchObject({ error: 'move.paused', evmAccount: null, busy: false });
});

test.each(['before', 'lookup', 'switch', 'accounts'])('pause during network repair at %s stops the next wallet action', async timing => {
  const { m, user, pause, block } = await select('buy');
  let chain = '0xaa36a7', repairing = false;
  let onChain!: (data: unknown) => void;
  const request = vi.fn(async ({ method }: { method: string }) => {
    if (method === 'eth_chainId') {
      if (repairing && timing === 'lookup') block('routeBuy');
      return chain;
    }
    if (method === 'wallet_switchEthereumChain') {
      if (timing === 'switch') { block('routeBuy'); throw { code: 4902 }; }
      chain = '0xaa36a7';
      return null;
    }
    if (repairing && timing === 'accounts') block('routeBuy');
    return [ETH];
  });
  const move = m.services().move!;
  await act(async () => { await move.connect({ request, on: (name, cb) => { if (name === 'chainChanged') onChain = cb; } }); });
  expect(move.getSnapshot().evmAccount).toBe(ETH);
  repairing = true;
  chain = '0x1';
  await act(async () => { onChain(chain); await flush(); });
  request.mockClear();
  if (timing === 'before') await pause('routeBuy');
  await user.click(button(t('move.switchChain', { chain: 'Sepolia' })));
  await act(async () => { await flush(); });
  const methods = request.mock.calls.map(([call]) => call.method);
  expect(methods).not.toContain('wallet_addEthereumChain');
  if (timing === 'before' || timing === 'lookup') expect(methods).not.toContain('wallet_switchEthereumChain');
  expect(move.getSnapshot()).toMatchObject({ error: 'move.paused', evmWrongChain: true, busy: false });
});

const extension = () => button(t('wallet.connectWith', { name: 'polkadot.js' }));
async function connectHeader(user: ReturnType<typeof userEvent.setup>) {
  await user.click(within(screen.getByRole('banner')).getByRole('button', { name: t('wallet.connectWallet') }));
  await user.click(extension());
  await act(async () => { await flush(); });
}
for (const mode of ['buy', 'sell'] as const) {
  test.each(['before opening', 'while choosing'])(mode + ' checks route %s a Polkadex wallet, leaving the header usable', async timing => {
    let paused = '';
    vi.spyOn(StatusClient.prototype, 'allows').mockImplementation(op => op !== paused);
    const m = mountApp(), user = userEvent.setup();
    await settle(m);
    await user.click(button(t(mode === 'buy' ? 'route.buy' : 'route.sell')));
    await screen.findByRole('heading', { name: t(mode === 'buy' ? 'route.buy' : 'route.sell') });
    if (mode === 'sell') {
      await user.type(screen.getByLabelText(t('move.amount', { asset: 'PDEX' })), '10');
      await user.click(button(t('move.startSwap')));
      await screen.findByText(t('move.swapThenMove'));
      await act(async () => { m.timers.runAll(); await flush(); });
    }
    const trigger = mode === 'buy' ? button(t('move.connectPolkadex')) : document.querySelector<HTMLButtonElement>('.swap-form .cta-bar button')!;
    const win = m.services().factories.win as { injectedWeb3: Record<string, { enable(): Promise<unknown> }> };
    const enable = vi.spyOn(win.injectedWeb3['polkadot-js']!, 'enable');
    if (timing === 'while choosing') { await user.click(trigger); expect(extension()).toBeTruthy(); }
    paused = mode === 'buy' ? 'routeBuy' : 'routeSell';
    await act(async () => { await m.services().status!.refresh(); await flush(); });
    if (timing === 'before opening') await user.click(trigger);
    else await user.click(extension());
    expect(screen.queryByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) })).toBeNull();
    expect(enable).not.toHaveBeenCalled();
    await connectHeader(user);
    expect(enable).toHaveBeenCalledOnce();
  });
}

async function standalone(m: ReturnType<typeof mountApp>, user: ReturnType<typeof userEvent.setup>) {
  await act(async () => { m.timers.runAll(); await flush(); });
  await user.click(button(t('swap.review')));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: t('swap.confirm') }));
  await act(async () => { await flush(); });
  expect(m.f.sent).toHaveLength(1);
  expect(() => m.f.sent[0]!.h.beforeWallet!()).not.toThrow();
}

test('leaving a paused Sell for a standalone swap cannot create a journey checkpoint', async () => {
  const { m, user, pause } = await stage('sell');
  await screen.findByLabelText(/You pay/);
  await pause('routeSell');
  await user.click(button(t('move.local')));
  await standalone(m, user);
  expect(m.services().move!.getSnapshot().checkpoint).toBeNull();
});

test.each(['loaded', 'delayed'])('a %s saved swap keeps its actual recovery controls and cannot be relabeled', async timing => {
  const load = loaders.controller;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  if (timing === 'delayed') vi.spyOn(loaders, 'controller').mockImplementation(async () => { await held; return load(); });
  const storage = memoryStorage();
  const key = 'polkapool:v1:polkadex-testnet:journey';
  const checkpoint = { id: 'local1', account: ALICE, from: 'PDEX', to: 'USDT', callHex: '0x2e00', hash: TX_HASH, firstBlock: 10 };
  storage.setItem(key, JSON.stringify({ network: TESTNET.genesisHash, checkpoint, form: { direction: 'out', asset: 'USDT', text: '10', recipient: ETH } }));
  const m = mountApp({ storage }), user = userEvent.setup();
  await settle(m);
  if (timing === 'delayed') {
    await user.click(button(t('route.buy')));
    expect(m.services().move).toBeNull();
    await act(async () => { release(); await flush(); });
  } else {
    expect((button(t('route.buy')) as HTMLButtonElement).disabled).toBe(true);
    await user.click(button(t('move.across')));
  }
  expect(await screen.findByText(t('move.restoreSwap'))).toBeTruthy();
  expect(screen.getByRole('heading', { name: t('move.title') })).toBeTruthy();
  expect(screen.queryByRole('list', { name: t('route.tracker') })).toBeNull();
  expect(button(t('move.across')).getAttribute('aria-pressed')).toBe('true');
  expect(m.services().move!.getSnapshot().checkpoint).toEqual(checkpoint);
  expect(m.send).not.toHaveBeenCalled();
  expect(m.f.sent).toHaveLength(0);
});

test('a standalone swap after reload preserves the stored reference of the same asset pair', async () => {
  const storage = memoryStorage();
  const key = 'polkapool:v1:polkadex-testnet:journey';
  const checkpoint = { id: 'local1', account: ALICE, from: 'PDEX', to: 'USDT', callHex: '0x2e00', hash: TX_HASH, firstBlock: 10 };
  storage.setItem(key, JSON.stringify({ network: TESTNET.genesisHash, checkpoint, form: { direction: 'out', asset: 'USDT', text: '10', recipient: ETH } }));
  const m = mountApp({ storage }), user = userEvent.setup();
  await settle(m);
  await connectHeader(user);
  expect(m.services().move!.getSnapshot().checkpoint).toEqual(checkpoint);
  await user.type(screen.getByLabelText(/You pay/), '1');
  await standalone(m, user);
  expect(m.services().move!.getSnapshot().checkpoint).toEqual(checkpoint);
  expect(JSON.parse(storage.getItem(key)!).checkpoint).toEqual(checkpoint);
});

test('Refresh from an open Buy picker cannot request extension access after a pause', async () => {
  const { m, user, pause } = await select('buy');
  const win = m.services().factories.win as { injectedWeb3: Record<string, { enable(): Promise<unknown> }> };
  const enable = vi.spyOn(win.injectedWeb3['polkadot-js']!, 'enable');
  const trigger = button(t('move.polkadexConnected'));
  await user.click(trigger);
  const refresh = button(t('wallet.refresh'));
  await pause('routeBuy');
  await user.click(refresh);
  expect(enable).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(trigger);
});
