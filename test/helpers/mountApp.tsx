// Mounts the real app routes with a fake chain session, a scriptable bridge
// chain and stubbed Ethereum reads. Used by the route and move safety screens.
import { vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { appRoutes } from '../../src/App.tsx';
import type { PolkadexNetworkConfig } from '../../src/config/networks.ts';
import { UNKEYED_TESTNET as TESTNET } from './unkeyedTestnet.ts';
import { t } from '../../src/copy/en.ts';
import { EvmBridge } from '../../src/bridge/evm.ts';
import type { BridgeChain, Route } from '../../src/bridge/polkadex.ts';
import type { Capabilities } from '../../src/chain/capabilities.ts';
import { fakeSession, flush, manualTimers, memoryStorage, TX_HASH } from './fakeSession.ts';
import { useAppServices, type AppServicesValue } from '../../src/ui/AppServices.tsx';
import { ALICE, BOB, CONTRACT, ETH, hash } from './moveSetup.ts';

export const screenRoute: Route = { asset: 'USDT', assetId: '777001', contract: CONTRACT, localDecimals: 6, evmDecimals: 6, tokenFee: 100000n, collector: BOB, spec: 394 };

export interface MountOptions {
  storage?: ReturnType<typeof memoryStorage>;
  capable?: boolean;
  net?: Readonly<PolkadexNetworkConfig>;
  capabilities?: Partial<Capabilities>;
  chain?: Partial<BridgeChain>;
  polkadexWallet?: boolean;
  /** The accounts the fake polkadot.js extension lists (default Alice only). */
  polkadexAccounts?: Array<{ address: string; name: string }>;
  /** Replaces the chain connection, for a page opened with no connection (a promise that never settles). */
  connect?: () => Promise<never>;
  /** Replaces the wallet-crypto chunk load (a rejection is the failed chunk). */
  loadHash?: () => Promise<typeof hash>;
  /** The route the app opens on (default the Swap page). */
  path?: string;
}

export function mountApp(o: MountOptions = {}) {
  const storage = o.storage ?? memoryStorage();
  const f = fakeSession(), timers = manualTimers();
  const capable = o.capable ?? true;
  const chain: BridgeChain = {
    ready: () => capable, route: vi.fn(async () => screenRoute), describe: () => '0x4800', fee: async () => 1000n, head: async () => 10,
    source: vi.fn(async () => ({ state: 'pending' as const })), delivered: vi.fn(async () => false),
    send: vi.fn(() => ({ cancelWatch() {}, done: Promise.resolve() })),
    localSwap: vi.fn(async () => ({ state: 'pending' as const })),
    ...o.chain,
  };
  const base = f.session.capabilities();
  const session = { ...f.session, bridge: chain, capabilities: () => ({ ...base, hftSend: { ok: true as const }, ...o.capabilities }) };
  vi.spyOn(EvmBridge.prototype, 'checkRoute').mockResolvedValue(CONTRACT);
  vi.spyOn(EvmBridge.prototype, 'quote').mockResolvedValue({ token: CONTRACT, tokenFee: 100000n, value: 0n, allowance: 1000000000n, balance: 1000000000n,
    nativeBalance: 1000000000n, gasFee: 1000n, approvalGasFee: 0n, approval: null, send: { from: ETH, to: CONTRACT, value: '0x0', data: '0xaabb' } });
  const sent = vi.spyOn(EvmBridge.prototype, 'sent').mockResolvedValue(null);
  vi.spyOn(EvmBridge.prototype, 'walletBalances').mockResolvedValue({ pdex: 0n, usdt: 0n, gas: 0n });
  const evmDelivered = vi.spyOn(EvmBridge.prototype, 'delivered').mockResolvedValue(false);
  const send = vi.spyOn(EvmBridge.prototype, 'send').mockResolvedValue(TX_HASH);
  const win: Record<string, unknown> = {
    ethereum: { request: async ({ method }: { method: string }) => method === 'eth_chainId' ? '0xaa36a7' : [ETH] },
  };
  if (o.polkadexWallet !== false) win.injectedWeb3 = { 'polkadot-js': { enable: async () => ({ signer: {}, accounts: { get: async () => o.polkadexAccounts ?? [{ address: ALICE, name: 'Alice' }] } }) } };
  let svc!: AppServicesValue;
  function Capture() { svc = useAppServices()!; return null; }
  const routes = appRoutes({ net: o.net ?? TESTNET, build: { version: 'test', commit: 'abc', network: 'polkadex-testnet' }, pathGateway: false, configOk: true,
    factories: { connect: o.connect ?? (async () => session), loadHash: o.loadHash ?? (async () => hash), win, storage, ...timers, now: () => 1000, random: () => 0.5, randomId: () => 'abcd1234' } });
  const index = routes[0]!.children![0]!; index.element = <><Capture />{index.element}</>;
  const router = createMemoryRouter(routes, { initialEntries: [o.path ?? '/'] });
  render(<RouterProvider router={router} />);
  return { f, timers, storage, chain, router, sent, send, evmDelivered, services: () => svc };
}

export async function settle(m: ReturnType<typeof mountApp>): Promise<void> {
  await act(async () => { await flush(); });
  await act(async () => { m.f.emitHead(10); await flush(); });
}

export async function connectPolkadex(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(await screen.findByRole('button', { name: t('move.connectPolkadex') }));
  await user.click(screen.getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }));
  await act(async () => { await flush(); });
}
