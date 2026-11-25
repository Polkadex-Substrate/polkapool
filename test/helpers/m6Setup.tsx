// Mounts the real controllers over the fake session, like test/ui/pageStates.test.tsx.
import { vi } from 'vitest';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import type { PolkadexNetworkConfig } from '../../src/config/networks.ts';
import { UNKEYED_TESTNET as TESTNET } from './unkeyedTestnet.ts';
import * as services from '../../src/ui/AppServices.tsx';
import { SwapController } from '../../src/features/swap/controller.ts';
import { PoolController } from '../../src/features/pool/controller.ts';
import { WalletController } from '../../src/wallets/walletController.ts';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { fakeSession, flush, manualTimers, memoryStorage } from './fakeSession.ts';

const hash = (b: Uint8Array) => blake2AsU8a(b, 512);
export const M6_ACCOUNT = encodeSs58(new Uint8Array(32).fill(7), hash);
export const m6Stops: Array<() => void> = [];

export async function setupM6(net: Readonly<PolkadexNetworkConfig> = TESTNET, extra: Partial<services.AppServicesValue> = {}) {
  const f = fakeSession(), timers = manualTimers(), storage = memoryStorage(), activity = new ActivityStore(storage, net.id);
  const deps = { session: f.session, net, hash, activity, storage, ...timers, statusAllows: () => true, statusAllowsAdd: () => true,
    configOk: true, approvalsAllowed: true, now: () => 1000, randomId: () => 'abcd1234', appCommit: 'abc' };
  const swap = new SwapController(deps), pool = new PoolController(deps);
  const wallet = new WalletController({ win: { injectedWeb3: { k: { enable: async () => ({ signer: {}, accounts: { get: async () => [{ address: M6_ACCOUNT }] } }) } } }, storage, hash, genesisHash: net.genesisHash, ...timers });
  swap.start(); pool.start(); f.emitHead(10); swap.setAccount({ address: M6_ACCOUNT, signer: {} }); pool.setAccount({ address: M6_ACCOUNT, signer: {} }); await wallet.connect('k');
  await flush(); swap.setText('10'); timers.runAll(); await flush();
  const svc: services.AppServicesValue = { net, swap, pool, wallet, hash, session: f.session, conn: 'connected', capabilities: null, activity, configOk: true, appCommit: 'abc', connectionError: null, sessionLoadFailed: false, retryConnection: () => {}, hashLoadFailed: false, retryHash: () => {}, move: null, loadMove: () => {}, moveLoadFailed: false, moveGate: { allows: () => true, allowsRoute: () => true }, statusAllows: () => true,
    factories: { ...timers, now: () => 1000, connect: async () => f.session, loadHash: async () => hash, win: null, storage, random: () => 0.5, randomId: () => 'abcd1234' }, approvalsAllowed: true, ...extra };
  vi.spyOn(services, 'useAppServices').mockReturnValue(svc);
  m6Stops.push(() => { swap.stop(); pool.stop(); wallet.stop(); });
  return { f, swap, pool, svc, timers, wallet };
}
