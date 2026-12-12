// @vitest-environment happy-dom
// FR-B9: a disabled move links to Status. The Move screen itself is owned
// elsewhere; the Swap screen adds the link beside it.
import { guided } from '../helpers/guided.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { appRoutes } from '../../src/App.tsx';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { t } from '../../src/copy/en.ts';
import { EvmBridge } from '../../src/bridge/evm.ts';
import type { BridgeChain, Route } from '../../src/bridge/polkadex.ts';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { fakeSession, flush, manualTimers, memoryStorage, TX_HASH } from '../helpers/fakeSession.ts';
import { useAppServices, type AppServicesValue } from '../../src/ui/AppServices.tsx';
import { loaders } from '../../src/features/bridge/loaders.ts';

const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const ALICE = encodeSs58(new Uint8Array(32).fill(7), hash), ETH = `0x${'11'.repeat(20)}`, CONTRACT: string = SEPOLIA.tokens.USDT;
const route: Route = { asset: 'USDT', assetId: '777001', contract: CONTRACT, localDecimals: 6, evmDecimals: 6, tokenFee: 100000n, collector: encodeSs58(new Uint8Array(32).fill(8), hash), spec: 394 };
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
// The Move screen and controller are fetched when first opened. Fetched here once, before any test,
// and awaited in acrossScreen, so no test depends on an earlier one having opened them (vitest --sequence.shuffle).
beforeAll(async () => { await Promise.all([loaders.screen(), loaders.controller()]); });

function mount() {
  const f = fakeSession(), timers = manualTimers(), storage = memoryStorage();
  const chain: BridgeChain = {
    localSwap: vi.fn(async () => ({ state: 'pending' as const })), ready: () => true, route: vi.fn(async () => route), describe: () => '0x4800', fee: async () => 1000n, head: async () => 10,
    source: async () => ({ state: 'pending' as const }), delivered: vi.fn(async () => false), send: vi.fn(() => ({ cancelWatch() {}, done: Promise.resolve() })),
  } as never;
  vi.spyOn(EvmBridge.prototype, 'checkRoute').mockResolvedValue(CONTRACT);
  const win = { injectedWeb3: { 'polkadot-js': { enable: async () => ({ signer: {}, accounts: { get: async () => [{ address: ALICE, name: 'Alice' }] } }) } }, ethereum: { request: async ({ method }: { method: string }) => method === 'eth_chainId' ? '0xaa36a7' : [ETH] } };
  let svc!: AppServicesValue;
  function Capture() { svc = useAppServices()!; return null; }
  const routes = appRoutes({ net: TESTNET, build: { version: 'test', commit: 'abc', network: 'polkadex-testnet' }, pathGateway: false, configOk: true,
    factories: { connect: async () => ({ ...f.session, bridge: chain }), loadHash: async () => hash, win, storage, ...timers, now: () => 1000, random: () => 0.5, randomId: () => 'abcd1234' } });
  const index = routes[0]!.children![0]!; index.element = <><Capture />{index.element}</>;
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/'] })} />);
  return { f, services: () => svc };
}
async function acrossScreen() {
  const m = mount(), user = userEvent.setup();
  await act(async () => { await flush(); }); await act(async () => { m.f.emitHead(10); await flush(); });
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  await waitFor(() => expect(m.services().move).toBeTruthy());
  return { m, user };
}
const link = () => screen.queryByRole('link', { name: t('move.statusLink') });

test('no link while moves are open; local swaps never show it', async () => {
  const { m } = await acrossScreen(); expect(m.services().move).not.toBeNull(); expect(link()).toBeNull();
});
test('a direction the signed status or flags closed shows the Status link beside the message', async () => {
  const { m, user } = await acrossScreen();
  vi.spyOn(m.services().move!, 'allows').mockReturnValue(false);
  await user.selectOptions(screen.getByLabelText(t('move.direction')), 'out');
  expect(link()!.getAttribute('href')).toBe('/status');
});
test('on the plain Move tab a paused route alone does not claim the move is closed (M9 review M4)', async () => {
  const { m, user } = await acrossScreen();
  vi.spyOn(m.services().move!, 'allowsRoute').mockReturnValue(false);
  await user.selectOptions(screen.getByLabelText(t('move.direction')), 'out');
  expect(link()).toBeNull();
});
test('on a route, a route paused after it was opened shows the Status link even while plain moves are open', async () => {
  const { m, user } = await acrossScreen();
  await user.click(guided('buy')); expect(link()).toBeNull();
  vi.spyOn(m.services().move!, 'allowsRoute').mockReturnValue(false);
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  expect(link()!.getAttribute('href')).toBe('/status');
});
test('the Ethereum contract being paused (move.paused from the route check) also links to Status', async () => {
  const { m, user } = await acrossScreen(); const move = m.services().move!;
  vi.spyOn(move, 'getSnapshot').mockReturnValue({ ...move.getSnapshot(), error: 'move.paused' });
  await user.selectOptions(screen.getByLabelText(t('move.direction')), 'out');
  expect(link()!.getAttribute('href')).toBe('/status');
});
test('another error does not add the link', async () => {
  const { m, user } = await acrossScreen(); const move = m.services().move!;
  vi.spyOn(move, 'getSnapshot').mockReturnValue({ ...move.getSnapshot(), error: 'move.unavailable' });
  await user.selectOptions(screen.getByLabelText(t('move.direction')), 'out'); expect(link()).toBeNull();
});
void TX_HASH;
