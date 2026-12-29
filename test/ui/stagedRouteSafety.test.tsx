// @vitest-environment happy-dom
// #225. Status can change between steps, during review or before the wallet opens.
import { guided, guidedTitle } from '../helpers/guided.ts';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { savedMove } from '../helpers/savedMove.ts';
import { savedJourney } from '../helpers/swapRecovery.ts';
import { movesKey } from '../../src/features/bridge/shared.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { loaders } from '../../src/features/bridge/loaders.ts';
import { EvmBridge } from '../../src/bridge/evm.ts';
import { StatusClient } from '../../src/chain/statusClient.ts';
import { t } from '../../src/copy/en.ts';
import { flush, memoryStorage, TX_HASH } from '../helpers/fakeSession.ts';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { ALICE, COMMITMENT, ETH, moveSetup } from '../helpers/moveSetup.ts';
import { connectPolkadex, mountApp, screenRoute, settle } from '../helpers/mountApp.tsx';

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
  await user.click(mode === 'across' ? button(t('move.across')) : guided(mode));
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
      await user.selectOptions(screen.getByLabelText(/^To (Sepolia|Polkadex testnet)$/), 'USDT');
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

async function stageReview(mode: 'buy' | 'sell') {
  const { m, user } = await stage(mode);
  await screen.findByLabelText(/You pay/);
  expect(document.querySelector('.swap-form select')).toBeNull();
  await act(async () => { m.timers.runAll(); await flush(); });
  await user.click(button(t('swap.review')));
  const dialog = await screen.findByRole('dialog');
  return { m, user, dialog };
}

test('the existing staged flip remains independent of the local selectors', async () => {
  const { user, m } = await stage('sell');
  await screen.findByLabelText(/You pay PDEX/);
  expect(document.querySelector('.swap-form select')).toBeNull();
  await user.click(button(t('swap.flip')));
  expect(m.services().swap!.getSnapshot().form).toMatchObject({ from: 'USDT', text: '' });
  expect(m.f.sent).toHaveLength(0);
});

test('a staged review holds its label until dismissed', async () => {
  const { user } = await stageReview('sell');
  expect(guided('buy').disabled).toBe(true);
  await user.keyboard('{Escape}');
  expect(guided('buy').disabled).toBe(false);
});

test.each(['buy', 'sell'] as const)('a pending %s swap retains its tracker when returning through Across', async mode => {
  const { m, user, dialog } = await stageReview(mode);
  await user.click(within(dialog).getByRole('button', { name: t('swap.confirm') }));
  await act(async () => { await flush(); });
  const move = m.services().move!;
  const h = m.f.sent[0]!.h;
  await act(async () => { h.onSentBlock?.(10); h.onTxHash?.(TX_HASH); await flush(); });
  expect(move.getSnapshot().checkpoint?.hash).toBe(TX_HASH);
  const tracker = () => screen.getByRole('list', { name: t('route.tracker') }).textContent;
  const initial = tracker();
  await user.click(button(t('move.local')));
  await user.click(button(t('move.across')));
  expect(move.getSnapshot().workspace.route).toBe(mode);
  expect(tracker()).toBe(initial);
  expect(move.getSnapshot().checkpoint?.hash).toBe(TX_HASH);
  const other = mode === 'buy' ? 'sell' : 'buy';
  expect(guided(other).disabled).toBe(true);
  await act(async () => { h.emit({ type: 'finalized', blockHash: TX_HASH, outcome: { ok: true } }); await flush(); });
  // A Sell still has a transfer left. Only a Buy has completed both legs.
  expect(guided(other).disabled).toBe(mode === 'sell');
  if (mode === 'buy') {
    await user.click(guided(other));
    expect(move.getSnapshot().workspace.route).toBe('sell');
    expect(move.getSnapshot().checkpoint).toBeNull();
    await user.click(guided('buy'));
    expect(move.getSnapshot().workspace.route).toBe('buy');
    expect(screen.queryByRole('button', { name: t('move.continueSwap') })).toBeNull();
    expect(move.getSnapshot().history.some(row => row.state === 'delivered')).toBe(true);
  }
  expect(m.f.sent).toHaveLength(1);
});

test.each(['fresh', 'older tab'])('completed incoming receipt survives reload in Activity only (%s)', async tab => {
  const { m, user, dialog } = await stageReview('buy');
  const storage = m.storage;
  const older = moveSetup({ storage }).c;
  const receipt = older.getSnapshot().record!;
  expect(receipt.state).toBe('delivered');
  await user.click(within(dialog).getByRole('button', { name: t('swap.confirm') }));
  await act(async () => { await flush(); });
  const h = m.f.sent[0]!.h;
  await act(async () => {
    h.onSentBlock?.(10); h.onTxHash?.(TX_HASH);
    h.emit({ type: 'finalized', blockHash: TX_HASH, outcome: { ok: true } });
    await flush();
  });
  await user.click(guided('sell'));
  if (tab === 'older tab') expect(older.retrySaveHistory()).toBe(true);
  older.stop(); cleanup();
  const next = mountApp({ storage }); await settle(next);
  await act(async () => { await next.services().wallet!.connect('polkadot-js'); await flush(); });
  await user.click(guided('buy'));
  await screen.findByRole('heading', { name: guidedTitle.buy });
  expect(next.services().move!.getSnapshot().history).toContainEqual(expect.objectContaining({ id: receipt.id, state: 'delivered' }));
  expect(screen.queryByRole('button', { name: t('move.continueSwap') })).toBeNull();
  expect(next.f.sent).toHaveLength(0);
});

test('a new Buy leaves an earlier arrival in Other Networks and history, outside its tracker', async () => {
  const storage = memoryStorage();
  const arrival = savedMove({
    form: { direction: 'in', asset: 'USDT', text: '1', recipient: ALICE }, sender: ETH, recipient: ALICE,
    evmTx: { from: ETH, to: savedMove().route.contract, data: '0x4800', value: '0x0' },
    state: 'delivered', created: 999, // The new route opens at 1000.
  });
  storage.setItem(movesKey(TESTNET.id), encodeMoves([arrival]));
  const next = mountApp({ storage }), user = userEvent.setup(); await settle(next);
  await act(async () => { await next.services().wallet!.connect('polkadot-js'); await flush(); });
  await user.click(guided('buy'));
  const tracker = await screen.findByRole('list', { name: t('route.tracker') }, { timeout: 5000 });
  const legs = within(tracker).getAllByRole('listitem');
  expect(legs[0]!.getAttribute('aria-current')).toBe('step');
  expect(legs[1]!.textContent).toContain(t('route.state.todo'));
  expect(screen.queryByRole('button', { name: t('move.continueSwap') })).toBeNull();
  expect(screen.queryByRole('heading', { name: t('move.progressTitle') })).toBeNull();
  const move = next.services().move!;
  expect(move.getSnapshot().history).toContainEqual(expect.objectContaining({ id: arrival.id, state: 'delivered' }));
  await user.click(button(t('move.across')));
  expect(screen.getByRole('heading', { name: t('move.progressTitle') })).toBeTruthy();
  await user.click(button(t('move.continueSwap')));
  expect(move.getSnapshot().workspace.stage).toBe('localIn');
  expect(next.f.sent).toHaveLength(0);
  expect(next.send).not.toHaveBeenCalled();
  expect(next.chain.send).not.toHaveBeenCalled();
});

test('an unfinished delivery remains resumable until this tab sees completion in saved history', async () => {
  const { m } = await stage('buy');
  const storage = m.storage;
  cleanup();
  const next = mountApp({ storage }), user = userEvent.setup(); await settle(next);
  await act(async () => { await next.services().wallet!.connect('polkadot-js'); await flush(); });
  await user.click(button(t('move.across')));
  const move = next.services().move!;
  expect((await screen.findByRole('button', { name: t('move.continueSwap') }) as HTMLButtonElement).disabled).toBe(false);
  const key = movesKey(TESTNET.id);
  const rows = JSON.parse(storage.getItem(key)!);
  rows[0].swapCompleted = true;
  storage.setItem(key, JSON.stringify(rows));
  act(() => { expect(move.retrySaveHistory()).toBe(true); });
  expect(move.getSnapshot().history[0]?.swapCompleted).toBe(true);
  expect(screen.queryByRole('button', { name: t('move.continueSwap') })).toBeNull();
  await user.click(guided('buy'));
  expect(screen.queryByRole('button', { name: t('move.continueSwap') })).toBeNull();
  expect(next.f.sent).toHaveLength(0);
});

test('a rejected staged swap releases the route choice', async () => {
  const { m, user, dialog } = await stageReview('sell');
  await user.click(within(dialog).getByRole('button', { name: t('swap.confirm') }));
  await act(async () => { await flush(); });
  expect(guided('buy').disabled).toBe(true);
  await act(async () => { m.f.sent[0]!.h.emit({ type: 'walletRejected' }); await flush(); });
  expect(guided('buy').disabled).toBe(false);
});

test.each(['walletRejected', 'finalized'] as const)('after a guided Buy swap that ended with %s without an exchange, the arrival guidance is back', async type => {
  const { m, user, dialog } = await stageReview('buy');
  await user.click(within(dialog).getByRole('button', { name: t('swap.confirm') }));
  await act(async () => { await flush(); });
  expect(screen.queryByText(t('move.arrivedForSwap'))).toBeNull();
  await act(async () => {
    const h = m.f.sent[0]!.h;
    if (type === 'walletRejected') h.emit({ type });
    else { h.onSentBlock?.(10); h.onTxHash?.(`0x${'ab'.repeat(32)}`); h.emit({ type, blockHash: '0x01', outcome: { ok: false, code: 'x' } } as never); }
    await flush();
  });
  expect(screen.getByText(t('move.arrivedForSwap'))).toBeTruthy();
  expect(screen.getByText(t('route.buyApproval'))).toBeTruthy();
});

test('a guided Buy swap that was sent and then called invalid is not announced as fresh: it is checked first', async () => {
  const { m, user, dialog } = await stageReview('buy');
  await user.click(within(dialog).getByRole('button', { name: t('swap.confirm') }));
  await act(async () => { await flush(); });
  await act(async () => {
    const h = m.f.sent[0]!.h;
    h.onSentBlock?.(10); h.onTxHash?.(`0x${'ab'.repeat(32)}`); h.emit({ type: 'pool', status: 'Invalid' });
    await flush();
  });
  expect(screen.queryByText(t('move.arrivedForSwap'))).toBeNull();
  expect(screen.queryByText(t('route.buyApproval'))).toBeNull();
});

test.each(['buy', 'local', 'edit', 'account', 'late failure'])('ignore a superseded Sell lookup after %s', async next => {
  const { m, user } = await select('sell');
  const move = m.services().move!;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  vi.mocked(m.chain.route).mockImplementationOnce(async () => {
    await held;
    if (next === 'late failure') throw new Error('stale');
    return screenRoute;
  });
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'PDEX' })), '1');
  await user.click(button(t('move.startSwap')));
  expect(m.chain.route).toHaveBeenCalledOnce();
  if (next === 'local') {
    await user.click(button(t('move.local')));
    await user.type(screen.getByLabelText(/You pay/), '22');
  } else if (next === 'account') act(() => move.setAccount(null));
  else if (next === 'edit') act(() => move.setForm({ text: '2' }));
  else await user.click(guided('buy'));
  await act(async () => { release(); await flush(); });
  expect(move.getSnapshot().workspace.stage).toBe('move');
  expect(move.getSnapshot().error).toBe(next === 'account' ? 'move.accountChanged' : null);
  if (next === 'local') expect((screen.getByLabelText(/You pay/) as HTMLInputElement).value).toBe('22');
  else if (next === 'account') expect(move.getSnapshot().account).toBeNull();
  else if (next === 'edit') expect(move.getSnapshot().form.text).toBe('2');
  else expect(move.getSnapshot()).toMatchObject({ workspace: { route: 'buy' }, form: { direction: 'in' } });
  expect(m.f.sent).toHaveLength(0);
});

test.each(['resolve', 'reject'])('Back invalidates a pending continuation even on %s', async outcome => {
  const storage = memoryStorage(), key = 'polkapool:v1:polkadex-testnet:journey';
  storage.setItem(key, JSON.stringify(savedJourney()));
  const m = mountApp({ storage, chain: { localSwap: vi.fn(async () => ({ state: 'complete' as const, received: 2000000n })) } });
  const user = userEvent.setup(); await settle(m);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); });
  await user.click(button(t('move.across')));
  const move = m.services().move!;
  await user.click(await screen.findByRole('button', { name: t('move.checkSwap') }));
  await act(async () => { await flush(); });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  vi.mocked(m.chain.route).mockImplementationOnce(async () => {
    await held;
    if (outcome === 'reject') throw new Error('move.notRegistered');
    return screenRoute;
  });
  await user.click(button(t('move.continueMove')));
  expect(m.chain.route).toHaveBeenCalledOnce();
  await user.click(button(t('move.back')));
  await user.selectOptions(screen.getByLabelText(t('move.direction')), 'in');
  await user.selectOptions(screen.getByLabelText(/^To (Sepolia|Polkadex testnet)$/), 'PDEX');
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'PDEX' })), '22');
  const form = move.getSnapshot().form;
  expect(form).toMatchObject({ direction: 'in', asset: 'PDEX', text: '22' });
  await act(async () => { release(); await flush(); });
  expect(move.getSnapshot().form).toBe(form);
  expect(move.getSnapshot().error).toBeNull();
  expect(m.chain.send).not.toHaveBeenCalled();
});

test('verifying a completed incoming swap releases future routes', async () => {
  const storage = memoryStorage(), key = 'polkapool:v1:polkadex-testnet:journey';
  const checkpoint = { id: 'local1', account: ALICE, from: 'USDT', to: 'PDEX', callHex: '0x2e00', hash: TX_HASH, firstBlock: 10, sourceMoveId: 'in123' };
  storage.setItem(key, JSON.stringify({ network: TESTNET.genesisHash, checkpoint, form: { direction: 'in', asset: 'USDT', text: '10', recipient: '' } }));
  const m = mountApp({ storage, chain: { localSwap: vi.fn(async () => ({ state: 'complete' as const, received: 10000000000000n })) } });
  const user = userEvent.setup(); await settle(m);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); });
  await user.click(button(t('move.across')));
  expect(guided('sell').disabled).toBe(true);
  await screen.findByText(t('move.restoreSwap'));
  expect(screen.queryByText(t('move.separate'))).toBeNull();
  expect(screen.queryByText(t('route.buyApproval'))).toBeNull();
  expect(screen.queryByText(t('move.arrivedForSwap'))).toBeNull();
  await user.click(await screen.findByRole('button', { name: t('move.checkSwap') }));
  await act(async () => { await flush(); });
  expect(m.services().move!.getSnapshot().recovered).toBe(10000000000000n);
  expect(guided('sell').disabled).toBe(false);
  await user.click(guided('sell'));
  expect(storage.getItem(key)).toBe('');
});

test('leaving recovery and editing the transfer cannot change the saved swap on reload', async () => {
  const storage = memoryStorage(), key = 'polkapool:v1:polkadex-testnet:journey';
  const checkpoint = { id: 'local1', account: ALICE, from: 'PDEX', to: 'USDT', callHex: '0x2e00', hash: TX_HASH, firstBlock: 10 };
  storage.setItem(key, JSON.stringify({ network: TESTNET.genesisHash, checkpoint, form: { direction: 'out', asset: 'USDT', text: '10', recipient: '' } }));
  const m = mountApp({ storage }), user = userEvent.setup(); await settle(m);
  await user.click(button(t('move.across')));
  await user.click(await screen.findByRole('button', { name: t('move.back') }));
  await user.selectOptions(screen.getByLabelText(t('move.direction')), 'in');
  await user.selectOptions(screen.getByLabelText(/^To (Sepolia|Polkadex testnet)$/), 'PDEX');
  cleanup();
  const next = mountApp({ storage }); await settle(next);
  expect(next.services().move!.getSnapshot()).toMatchObject({ checkpoint, form: { direction: 'out', asset: 'USDT', text: '10' } });
});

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
    await user.click(guided(mode));
    await screen.findByRole('heading', { name: guidedTitle[mode] });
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
    await user.click(guided('buy'));
    expect(m.services().move).toBeNull();
    await act(async () => { release(); await flush(); });
  } else {
    expect(guided('buy').disabled).toBe(true);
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

test.each(['across', 'buy'] as const)('a paused continuation explains the stop after %s delivery and reopens without resending', async mode => {
  const { m, user, pause } = await stage(mode);
  if (mode === 'buy') await user.click(button(t('move.back')));
  const move = m.services().move!, id = move.getSnapshot().record!.id;
  const next = () => button(t('move.continueSwap')) as HTMLButtonElement;
  for (const feature of ['moveIn', 'routeBuy', 'swap']) {
    await pause(feature);
    expect(next().disabled).toBe(true);
    const reason = document.getElementById(next().getAttribute('aria-describedby')!);
    expect(reason?.textContent).toBe(t('route.blocked.route'));
    expect(screen.getByRole('link', { name: t('move.statusLink') }).getAttribute('href')).toBe('/status');
    await user.click(next());
    expect(move.getSnapshot().workspace.stage).toBe('move');
    expect(move.getSnapshot().record).toMatchObject({ id, state: 'delivered' });
    await pause('');
    expect(next().disabled).toBe(false);
    expect(next().hasAttribute('aria-describedby')).toBe(false);
    expect(reason?.isConnected).toBe(false);
  }
  next().focus();
  await user.keyboard('{Enter}');
  expect(move.getSnapshot().workspace.stage).toBe('localIn');
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: t('nav.swap'), level: 2 }));
  await user.tab();
  expect(document.activeElement).toBe(button(t('swap.settings')));
  expect(m.send).toHaveBeenCalledOnce();
  expect(m.chain.send).not.toHaveBeenCalled();
  expect(m.f.sent).toHaveLength(0);
});

test('arrival preserves a chosen focus target and does not focus the card on a restored stage', async () => {
  const { m, user } = await stage('buy');
  await user.click(button(t('move.back')));
  const next = button(t('move.continueSwap')), local = button(t('move.local'));
  next.addEventListener('click', () => local.focus(), { once: true });
  next.focus();
  await user.keyboard('{Enter}');
  expect(m.services().move!.getSnapshot().workspace.stage).toBe('localIn');
  expect(document.activeElement).toBe(local);
  await user.click(button(t('move.back')));
  act(() => m.services().move!.setWorkspace({ stage: 'localIn' }));
  expect(screen.getByRole('heading', { name: t('nav.swap'), level: 2 })).toBeTruthy();
  expect(document.activeElement).toBe(document.body);
});

async function restoredProceeds() {
  const storage = memoryStorage(), key = 'polkapool:v1:polkadex-testnet:journey';
  storage.setItem(key, JSON.stringify(savedJourney()));
  let blocked = '';
  vi.spyOn(StatusClient.prototype, 'allows').mockImplementation(op => op !== blocked);
  const m = mountApp({ storage, chain: { localSwap: vi.fn(async () => ({ state: 'complete' as const, received: 2000000n })) } });
  const user = userEvent.setup(); await settle(m);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); });
  await user.click(button(t('move.across')));
  const move = m.services().move!;
  await user.click(await screen.findByRole('button', { name: t('move.checkSwap') }));
  await act(async () => { await flush(); });
  const next = button(t('move.continueMove')) as HTMLButtonElement;
  expect(next.disabled).toBe(false);
  expect(next.textContent).toBe('Swap complete. Set up a move');
  const block = (feature: string) => { blocked = feature; };
  const refresh = async (feature: string) => {
    block(feature);
    await act(async () => { await m.services().status!.refresh(); await flush(); });
  };
  return { m, move, next, user, block, refresh, key };
}

test('outgoing proceeds stay recoverable while transfers are paused and resume independently of a guided pause', async () => {
  const { m, move, next, user, refresh, key } = await restoredProceeds();
  const saved = m.storage.getItem(key);
  await refresh('moveOut');
  expect(next.disabled).toBe(true);
  expect(document.getElementById(next.getAttribute('aria-describedby')!)?.textContent).toBe(t('route.blocked.move'));
  expect(screen.getByRole('link', { name: t('move.statusLink') }).getAttribute('href')).toBe('/status');
  await user.click(next);
  expect(m.chain.route).not.toHaveBeenCalled();
  expect(m.storage.getItem(key)).toBe(saved);
  expect(move.getSnapshot().recovered).toBe(2000000n);
  await refresh('routeSell');
  expect(next.disabled).toBe(false);
  expect(next.hasAttribute('aria-describedby')).toBe(false);
  next.focus();
  await user.keyboard('{Enter}');
  expect(move.getSnapshot()).toMatchObject({ workspace: { stage: 'move', swapFirst: false }, form: { text: '1.899999', asset: 'USDT' } });
  expect(m.chain.send).not.toHaveBeenCalled();
  expect(m.f.sent).toHaveLength(0);
});

test.each(['activation', 'lookup'])('outgoing proceeds cannot advance after signing closes at %s', async timing => {
  const { m, move, next, user } = await restoredProceeds();
  const session = m.services().session!, caps = session.capabilities();
  const close = () => vi.spyOn(session, 'capabilities').mockReturnValue({ ...caps, signing: { ok: false, reason: 'runtime.checking' } });
  if (timing === 'activation') close();
  else vi.mocked(m.chain.route).mockImplementationOnce(async () => { close(); return screenRoute; });
  await user.click(next);
  await act(async () => { await flush(); });
  expect(m.chain.route).toHaveBeenCalledTimes(timing === 'activation' ? 0 : 1);
  expect(move.getSnapshot()).toMatchObject({ workspace: { stage: 'localOut' }, recovered: 2000000n });
  expect(next.disabled).toBe(true);
  expect(m.chain.send).not.toHaveBeenCalled();
});

test('outgoing proceeds ignore a late route answer during a transfer pause', async () => {
  const { m, move, next, user, block, refresh } = await restoredProceeds();
  const form = move.getSnapshot().form;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  vi.mocked(m.chain.route).mockImplementationOnce(async () => { await held; return screenRoute; });
  await user.click(next);
  expect(m.chain.route).toHaveBeenCalledOnce();
  block('moveOut'); // No refresh yet. The lookup must recheck before using the answer.
  await act(async () => { release(); await flush(); });
  expect(move.getSnapshot().form).toBe(form);
  expect(next.disabled).toBe(true);
  await refresh('');
  expect(move.getSnapshot().workspace.stage).toBe('localOut');
  await user.click(next);
  expect(m.chain.route).toHaveBeenCalledTimes(2);
  expect(move.getSnapshot().form.text).toBe('1.899999');
  expect(m.chain.send).not.toHaveBeenCalled();
});

test('guided outgoing proceeds keep their Sell gate after the swap has finalized', async () => {
  const { m, user, dialog } = await stageReview('sell');
  await user.click(within(dialog).getByRole('button', { name: t('swap.confirm') }));
  await act(async () => { await flush(); });
  const h = m.f.sent[0]!.h, alice = { toU8a: () => new Uint8Array(32).fill(7) };
  await act(async () => {
    h.onSentBlock?.(10); h.onTxHash?.(TX_HASH);
    h.onIncluded?.({ blockHash: TX_HASH, finalized: true, events: [{ event: { section: 'assetConversion', method: 'SwapExecuted',
      data: [alice, alice, 1000000000000n, 2000000n, [['Native', 1], [{ WithId: '777001' }, 2]]] } }] });
    h.emit({ type: 'finalized', blockHash: TX_HASH, outcome: { ok: true } });
    await flush();
  });
  const next = button(t('move.continueMove')) as HTMLButtonElement;
  expect(next.disabled).toBe(false);
  const move = m.services().move!;
  expect(next.textContent).toBe('Swap complete. Set up a move');
  vi.mocked(m.chain.route).mockClear();
  vi.mocked(StatusClient.prototype.allows).mockImplementation(op => op !== 'routeSell');
  await user.click(next);
  expect(m.chain.route).not.toHaveBeenCalled();
  expect(next.disabled).toBe(true);
  expect(document.getElementById(next.getAttribute('aria-describedby')!)?.textContent).toBe(t('route.blocked.route'));
  expect(move.getSnapshot().workspace).toMatchObject({ route: 'sell', stage: 'localOut' });
  expect(m.chain.send).not.toHaveBeenCalled();
});

test('outgoing proceeds need a new action if a transfer closes and reopens during lookup', async () => {
  const { m, move, next, user, refresh } = await restoredProceeds();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  vi.mocked(m.chain.route).mockImplementationOnce(async () => { await held; return screenRoute; });
  await user.click(next);
  expect(m.chain.route).toHaveBeenCalledOnce();
  await refresh('moveOut');
  await refresh('');
  await act(async () => { release(); await flush(); });
  expect(move.getSnapshot().workspace.stage).toBe('localOut');
  expect(next.disabled).toBe(false);
  await user.click(next);
  expect(move.getSnapshot().workspace.stage).toBe('move');
  expect(m.chain.send).not.toHaveBeenCalled();
});

test.each(['pending', 'complete', 'unchanged'])('outgoing proceeds ignore a route lookup when a second swap check is %s', async timing => {
  const { m, move, next, user } = await restoredProceeds();
  const form = move.getSnapshot().form;
  let routeReady!: () => void, swapReady!: () => void;
  const route = new Promise<void>(resolve => { routeReady = resolve; });
  const swap = new Promise<void>(resolve => { swapReady = resolve; });
  vi.mocked(m.chain.route).mockImplementationOnce(async () => { await route; return screenRoute; });
  vi.mocked(m.chain.localSwap!).mockImplementationOnce(async () => { await swap; return { state: 'complete', received: timing === 'unchanged' ? 2000000n : 3000000n }; });
  await user.click(next);
  expect(m.chain.route).toHaveBeenCalledOnce();
  await user.click(button(t('move.checkSwap')));
  expect(move.getSnapshot()).toMatchObject({ busy: true, recovered: null });
  if (timing !== 'pending') await act(async () => { swapReady(); await flush(); });
  await act(async () => { routeReady(); await flush(); });
  expect(move.getSnapshot().workspace.stage).toBe('localOut');
  expect(move.getSnapshot().form).toBe(form);
  if (timing === 'pending') await act(async () => { swapReady(); await flush(); });
  expect(next.disabled).toBe(false);
  await user.click(next);
  expect(move.getSnapshot().form.text).toBe(timing === 'unchanged' ? '1.899999' : '2.899999');
  expect(m.chain.send).not.toHaveBeenCalled();
  expect(m.f.sent).toHaveLength(0);
});

test.each(['disconnect', 'source'])('outgoing proceeds stay in recovery after a wallet change (%s) during lookup', async change => {
  const { m, move, next, user } = await restoredProceeds();
  const form = move.getSnapshot().form;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  vi.mocked(m.chain.route).mockImplementationOnce(async () => { await held; return screenRoute; });
  await user.click(next);
  expect(m.chain.route).toHaveBeenCalledOnce();
  act(() => move.setAccount(change === 'disconnect' ? null : { address: ALICE, source: 'another-wallet', signer: {} }));
  await act(async () => { release(); await flush(); });
  expect(move.getSnapshot().workspace.stage).toBe('localOut');
  expect(move.getSnapshot().form).toBe(form);
  expect(move.getSnapshot().recovered).toBeNull();
  expect(next.disabled).toBe(true);
  if (change === 'disconnect') expect(screen.getByText(t('move.accountChanged'))).toBeTruthy();
  expect(m.chain.send).not.toHaveBeenCalled();
});
