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
import { type PolkadexNetworkConfig } from '../../src/config/networks.ts';
import { UNKEYED_TESTNET as TESTNET } from './unkeyedTestnet.ts';
import { TESTNET_FLAGS } from '../../src/config/flags.ts';
import type { Capabilities } from '../../src/chain/capabilities.ts';
import type { SwapSnapshot } from '../../src/features/swap/controller.ts';
import { fakeSession, headAt, manualTimers, memoryStorage } from './fakeSession.ts';

export const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
export const ALICE = encodeSs58(new Uint8Array(32).fill(7), hash), BOB = encodeSs58(new Uint8Array(32).fill(8), hash);
// The route contract is the testnet USDT token pinned in config, so restored rows pass the pin (review S1 L2).
export const ETH = `0x${'11'.repeat(20)}`, CONTRACT: string = SEPOLIA.tokens.USDT, TOKEN = `0x${'55'.repeat(20)}`;
export const TX = `0x${'33'.repeat(32)}`, COMMITMENT = `0x${'44'.repeat(32)}`;
export const usdtRoute: Route = { asset: 'USDT', assetId: '777001', contract: CONTRACT, localDecimals: 6, evmDecimals: 6, tokenFee: 100n, collector: BOB, spec: 394 };

export interface MoveSetupOptions {
  bridge?: Partial<BridgeConfig>;
  net?: Partial<PolkadexNetworkConfig>;
  route?: Partial<Route>;
  account?: string | null;
  /** Turns the one-approval sell on: flag, capabilities, batch adapter and a market snapshot. */
  sell?: boolean;
  capabilities?: Partial<Capabilities>;
  storage?: ReturnType<typeof memoryStorage>;
  /** The sending-network read, in place from the first check at start (reload tests). */
  sourceGate?: BridgeChain['source'];
  /** What the Ethereum delivery read answers, from the first check at start. */
  evmDelivered?: boolean;
}

/** What the Move controller reads from the swap screen: head, price protection, cross-check. */
export const market = (o: Partial<SwapSnapshot> = {}): SwapSnapshot => ({
  head: headAt(10), protectionBps: 50, protectionError: null,
  crossCheck: { result: 'unavailable', reference: null, agreeing: 0, at: null, excluded: [] }, tx: null, ...o,
} as unknown as SwapSnapshot);

export function moveSetup(o: MoveSetupOptions = {}) {
  const f = fakeSession(), timers = manualTimers(), storage = o.storage ?? memoryStorage();
  let handlers: SendHandlers | null = null;
  let allowed = true, sequence = 0;
  const route: Route = { ...usdtRoute, ...o.route };
  const chain: BridgeChain = {
    ready: vi.fn(() => true), route: vi.fn(async () => ({ ...route })), describe: vi.fn(() => '0x4800'), fee: vi.fn(async () => 10000n), head: vi.fn(async () => 10),
    send: vi.fn((_p, _hex, _a, h) => { handlers = h; return { cancelWatch() {}, done: Promise.resolve() }; }),
    source: vi.fn(o.sourceGate ?? (async () => ({ state: 'pending' as const }))), delivered: vi.fn(async () => false),
  };
  let sellHandlers: SendHandlers | null = null;
  if (o.sell) {
    chain.describeSell = vi.fn((p) => `0x0102${p.swap.amountOutMin.toString(16)}${p.move.amount.toString(16)}`);
    chain.sellFee = vi.fn(async () => 20000n);
    chain.sendSell = vi.fn((_p, _hex, _a, h) => { sellHandlers = h; return { cancelWatch() {}, done: Promise.resolve() }; });
  }
  const bridge: BridgeConfig = { ...SEPOLIA, ...o.bridge };
  const net: PolkadexNetworkConfig = { ...TESTNET, bridge, ...(o.sell ? { features: { ...TESTNET_FLAGS, sellAsOneApproval: true } } : {}), ...o.net };
  const caps = f.session.capabilities();
  const session = { ...f.session, bridge: chain, capabilities: () => ({ ...caps, ...(o.sell ? { hftSend: { ok: true as const } } : {}), ...o.capabilities }) };
  const evm = new EvmBridge(bridge, async () => null);
  const sendTx = { from: ETH, to: CONTRACT, value: '0x0', data: '0xaabb' };
  const q: EvmQuote = { token: TOKEN, tokenFee: 100n, allowance: 1_000_000n, balance: 100_000_000n,
    nativeBalance: 100_000_000n, gasFee: 1000n, approvalGasFee: 1000n, value: 0n, approval: null, send: sendTx };
  vi.spyOn(evm, 'quote').mockResolvedValue(q); vi.spyOn(evm, 'checkRoute').mockResolvedValue(TOKEN);
  vi.spyOn(evm, 'send').mockResolvedValue(TX); vi.spyOn(evm, 'sent').mockResolvedValue(null);
  vi.spyOn(evm, 'receipt').mockResolvedValue(null); vi.spyOn(evm, 'delivered').mockResolvedValue(o.evmDelivered ?? false);
  const events = new Map<string, () => void>();
  const provider = { request: vi.fn<Eip1193['request']>(async ({ method }) => method === 'eth_chainId' ? '0xaa36a7' : [ETH]),
    on: (name: string, cb: () => void) => { events.set(name, cb); }, removeListener: (name: string) => { events.delete(name); } };
  const deps: MoveDeps = { net, session, evm, hash, storage, now: () => 1000, randomId: () => `record${++sequence}`,
    allowed: () => allowed, routeAllowed: () => allowed, ...timers };
  const c = new MoveController(deps); c.start();
  const account = o.account === undefined ? ALICE : o.account;
  if (account) c.setAccount({ address: account, signer: {} });
  c.setForm({ asset: 'USDT', text: '1', recipient: ETH });
  if (o.sell) { c.observeSwap(market()); c.setForm({ direction: 'out', text: '10' }); c.setWorkspace({ swapFirst: true }); }
  return { c, chain, evm, provider, deps, storage, q, events, f, timers, net, route, handlers: () => handlers!, sellHandlers: () => sellHandlers!,
    halt() { allowed = false; }, routeHalt() { deps.routeAllowed = () => false; } };
}
