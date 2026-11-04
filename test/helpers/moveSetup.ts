// A MoveController with a scriptable bridge chain and Ethereum side, shared by
// the move safety, sell and route tests. Nothing here can reach a network.
import { vi } from 'vitest';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { MoveController, type MoveDeps } from '../../src/features/bridge/controller.ts';
import { EvmBridge, type Eip1193, type EvmQuote } from '../../src/bridge/evm.ts';
import type { BridgeChain, Route } from '../../src/bridge/polkadex.ts';
import type { SendHandlers } from '../../src/chain/swapSession.ts';
import { SEPOLIA, type BridgeConfig } from '../../src/config/bridge.ts';
import { TESTNET, type PolkadexNetworkConfig } from '../../src/config/networks.ts';
import { fakeSession, manualTimers, memoryStorage } from './fakeSession.ts';

export const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
export const ALICE = encodeSs58(new Uint8Array(32).fill(7), hash), BOB = encodeSs58(new Uint8Array(32).fill(8), hash);
export const ETH = `0x${'11'.repeat(20)}`, CONTRACT = `0x${'22'.repeat(20)}`, TOKEN = `0x${'55'.repeat(20)}`;
export const TX = `0x${'33'.repeat(32)}`, COMMITMENT = `0x${'44'.repeat(32)}`;
export const usdtRoute: Route = { asset: 'USDT', assetId: '777001', contract: CONTRACT, localDecimals: 6, evmDecimals: 6, tokenFee: 100n, collector: BOB, spec: 394 };

export interface MoveSetupOptions {
  bridge?: Partial<BridgeConfig>;
  net?: Partial<PolkadexNetworkConfig>;
  route?: Partial<Route>;
  account?: string | null;
}

export function moveSetup(o: MoveSetupOptions = {}) {
  const f = fakeSession(), timers = manualTimers(), storage = memoryStorage();
  let handlers: SendHandlers | null = null;
  let allowed = true, sequence = 0;
  const route: Route = { ...usdtRoute, ...o.route };
  const chain: BridgeChain = {
    ready: vi.fn(() => true), route: vi.fn(async () => ({ ...route })), describe: vi.fn(() => '0x4800'), fee: vi.fn(async () => 10000n), head: vi.fn(async () => 10),
    send: vi.fn((_p, _hex, _a, h) => { handlers = h; return { cancelWatch() {}, done: Promise.resolve() }; }),
    source: vi.fn(async () => ({ state: 'pending' as const })), delivered: vi.fn(async () => false),
  };
  const bridge: BridgeConfig = { ...SEPOLIA, ...o.bridge };
  const net: PolkadexNetworkConfig = { ...TESTNET, bridge, ...o.net };
  const evm = new EvmBridge(bridge, async () => null);
  const sendTx = { from: ETH, to: CONTRACT, value: '0x0', data: '0xaabb' };
  const q: EvmQuote = { token: TOKEN, tokenFee: 100n, allowance: 1_000_000n, balance: 100_000_000n,
    nativeBalance: 100_000_000n, gasFee: 1000n, approvalGasFee: 1000n, value: 0n, approval: null, send: sendTx };
  vi.spyOn(evm, 'quote').mockResolvedValue(q); vi.spyOn(evm, 'checkRoute').mockResolvedValue(TOKEN);
  vi.spyOn(evm, 'send').mockResolvedValue(TX); vi.spyOn(evm, 'sent').mockResolvedValue(null);
  vi.spyOn(evm, 'receipt').mockResolvedValue(null); vi.spyOn(evm, 'delivered').mockResolvedValue(false);
  const events = new Map<string, () => void>();
  const provider = { request: vi.fn<Eip1193['request']>(async ({ method }) => method === 'eth_chainId' ? '0xaa36a7' : [ETH]),
    on: (name: string, cb: () => void) => { events.set(name, cb); }, removeListener: (name: string) => { events.delete(name); } };
  const deps: MoveDeps = { net, session: { ...f.session, bridge: chain }, evm, hash, storage, now: () => 1000, randomId: () => `record${++sequence}`,
    allowed: () => allowed, routeAllowed: () => allowed, ...timers };
  const c = new MoveController(deps); c.start();
  const account = o.account === undefined ? ALICE : o.account;
  if (account) c.setAccount({ address: account, signer: {} });
  c.setForm({ asset: 'USDT', text: '1', recipient: ETH });
  return { c, chain, evm, provider, deps, storage, q, events, f, timers, net, route, handlers: () => handlers!, halt() { allowed = false; } };
}
