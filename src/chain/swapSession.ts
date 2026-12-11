// Everything the Swap and Pool screens ask of the chain, behind one interface
// so the screens are tested with a fake (test/ui). Thin: reads, builds and
// sends; the decisions are in core. One instance per connected client.

import type { PolkadexNetworkConfig } from '../config/networks.ts';
import type { AssetKindJson } from '../core/encoding/assetKind.ts';
import type { AssetBalance, NativeBalance } from '../core/amounts/balances.ts';
import type { TxEvent } from '../core/lifecycle/txMachine.ts';
import type { Capabilities } from './capabilities.ts';
import type { ConnState, PolkadexClient } from './client.ts';
import { apiReader, rawReader, runCrossCheck, type CrossCheckRun, type CrossCheckTimers } from './crossCheck.ts';
import { LP_FEE_PER_MILLE } from '../core/amm/formula.ts';
import { MINT_MIN_LIQUIDITY } from '../core/amm/liquidity.ts';
import type { PoolReserves } from '../core/quotes/integrity.ts';
import { readAssetBalance, readAssetInfo, readBlockTimeMs, readConsumerLimit, readLpBalance, readLpSupply, readNativeBalance, readPoolLpToken, readReserves } from './queries.ts';
import { fetchQuote, type QuoteOutcome, type QuoteRequest } from './quotes.ts';
import { rawRpc, type RawRpc, type SocketFactory } from './rawRpc.ts';
import { submit, type IncludedInfo, type SubmitHandle } from './submit.ts';
import { metadataHashOf, wantsMetadataHash } from './metadataHash.ts';
import { buildPlanTx, type AnyPlan } from './liquidityTx.ts';
import { apiBlockSource, verifyByHash, type VerifyResult } from './verifyTx.ts';
import type { SwapWant } from './events.ts';
import { createBridgeChain, type BridgeChain } from '../bridge/polkadex.ts';
import { CallChangedError } from './callChanged.ts';

export { CallChangedError };

export interface Head { number: number; hash: string }

export interface CallDescription {
  section: string;
  method: string;
  /** SCALE call data, exactly what the wallet is asked to approve (T9). */
  callHex: string;
  /** polkadot.js decoded form, shown under Details. */
  args: unknown;
}

export interface SendHandlers {
  /** Synchronous last check after async preparation; it runs again right before the extension is asked (issue #202). */
  beforeWallet?(): void;
  onWalletRequest?(): void;
  emit(e: TxEvent): void;
  onSentBlock?(n: number): void;
  onTxHash?(hash: string): void;
  onIncluded?(info: IncludedInfo): void;
}

/** The pool and one account's position, read at one block. */
export interface PoolRead {
  /** Pool order [PDEX, USDT]; 'none' when there is no pool. */
  reserves: PoolReserves | 'none';
  /** Total pool shares; null when the share token does not exist (or none is configured). */
  lpSupply: bigint | null;
  /** The account's pool shares; null when no account was asked for (or none is configured). */
  held: bigint | null;
}

export interface ChainSession {
  readonly bridge?: BridgeChain;
  readonly network: PolkadexNetworkConfig;
  endpoint(): string;
  state(): ConnState;
  onState(cb: (s: ConnState) => void): () => void;
  capabilities(): Capabilities;
  onRuntimeChange(cb: (spec: number) => void): () => void;
  subscribeHeads(cb: (h: Head) => void): () => void;
  /** Start-up self-checks (FR-G4, T7): an empty list means the chain matches the settings. */
  selfCheck(): Promise<string[]>;
  /** The runtime's per-account consumer limit: the chain's constant when exposed, else the configured one. */
  maxConsumers(): number;
  /** The network's block time in ms: the chain's constant when exposed, else the configured one (audit MON-20). */
  blockTimeMs(): number;
  /** Pool reserves in pool order [PDEX, USDT] at a head; 'none' when there is no pool. */
  reserves(at: Head): Promise<PoolReserves | 'none'>;
  quote(req: QuoteRequest, at: Head): Promise<QuoteOutcome>;
  /** Reserves, total pool shares and the account's shares, all at the same head. */
  poolState(at: Head, address: string | null): Promise<PoolRead>;
  crossCheck(): Promise<CrossCheckRun>;
  balances(address: string): Promise<{ native: NativeBalance; usdt: AssetBalance }>;
  estimateFee(plan: AnyPlan, address: string): Promise<bigint>;
  describe(plan: AnyPlan): CallDescription;
  /** Sends the plan; refuses if its call data differs from what the review showed. */
  send(plan: AnyPlan, reviewedCallHex: string, account: { address: string; signer: unknown; source?: string }, h: SendHandlers): SubmitHandle;
  /**
   * With `want` (a swap), the swap result is the event with the plan's amount on its exact side (audit MON-17).
   * With `from`, the walk starts at that block: a later read of the same transaction (DECISIONS 276).
   */
  verify(txHash: string, sentBlock: number, want?: SwapWant, from?: number): Promise<VerifyResult>;
  close(): Promise<void>;
}

export interface SessionDeps extends CrossCheckTimers {
  socket: SocketFactory;
  now(): number;
}

const readConst = (c: any): bigint | null => {
  try { return c === undefined || c === null ? null : BigInt(c.toString()); } catch { return null; }
};

/**
 * Runtime constants the pool maths hard-codes (the ones the swap and
 * pool maths assume): the withdrawal fee is zero (the plans promise the whole
 * share back), the first deposit keeps 100 shares back, the swap fee is 3 per
 * thousand, and the existential deposit is the configured one. A constant that
 * cannot be read counts as a mismatch for the first three (a chain without
 * them is not the chain the maths was written for); the swap fee is compared
 * only where the runtime exposes it.
 */
export function runtimeConstantProblems(api: any, configuredEd: bigint): string[] {
  const problems: string[] = [];
  const ac = api?.consts?.assetConversion;
  const withdrawalFee = readConst(ac?.liquidityWithdrawalFee);
  if (withdrawalFee === null) problems.push('pool withdrawal fee could not be read from the chain');
  else if (withdrawalFee !== 0n) problems.push(`pool withdrawal fee on chain is ${withdrawalFee} per million, the app assumes 0`);
  const mintMin = readConst(ac?.mintMinLiquidity);
  if (mintMin === null) problems.push('pool minimum liquidity could not be read from the chain');
  else if (mintMin !== MINT_MIN_LIQUIDITY) problems.push(`pool minimum liquidity on chain is ${mintMin}, the app assumes ${MINT_MIN_LIQUIDITY}`);
  const ed = readConst(api?.consts?.balances?.existentialDeposit);
  if (ed === null) problems.push('PDEX existential deposit could not be read from the chain');
  else if (ed !== configuredEd) problems.push(`PDEX existential deposit on chain is ${ed}, configured ${configuredEd}`);
  const lpFee = readConst(ac?.lpFee);
  if (lpFee !== null && lpFee !== LP_FEE_PER_MILLE) problems.push(`pool swap fee on chain is ${lpFee} per thousand, the app assumes ${LP_FEE_PER_MILLE}`);
  return problems;
}

export function createChainSession(client: PolkadexClient, deps: SessionDeps): ChainSession {
  const net = client.network;
  const usdt = net.assets.USDT;
  const pdexKind: AssetKindJson = net.assets.PDEX.kind;
  const usdtKind: AssetKindJson | null = usdt ? usdt.kind : null;
  const headListeners = new Set<(h: Head) => void>();
  let headUnsub: (() => void) | null = null;
  let headApi: unknown = null;
  let raw: RawRpc[] | null = null;
  let headGeneration = 0, closed = false;
  const stopHeads = (): void => {
    headGeneration++; headApi = null;
    if (headUnsub) { try { headUnsub(); } catch { /* already gone */ } headUnsub = null; }
  };

  const subscribeApiHeads = async (): Promise<void> => {
    const api: any = client.api();
    if (closed || headApi === api) return;
    stopHeads();
    headApi = api;
    const generation = headGeneration;
    try {
      const unsubscribe = await api.rpc.chain.subscribeNewHeads((header: any) => {
        if (generation !== headGeneration) return;
        const h: Head = { number: Number(header.number.toString()), hash: String(header.hash.toHex()) };
        for (const cb of headListeners) { try { cb(h); } catch { /* one listener cannot end the stream */ } }
      });
      if (generation !== headGeneration) { try { unsubscribe(); } catch { /* already gone */ } }
      else headUnsub = unsubscribe;
    } catch (e) { if (generation === headGeneration) headApi = null; throw e; }
  };
  // A reconnect brings a new api object; the head stream follows it.
  const offState = client.onState((s) => { if (s === 'connected' && headListeners.size > 0) void subscribeApiHeads().catch(() => {}); });

  // One raw client per independent endpoint; a dead one is replaced on the next round.
  const independent = (): RawRpc[] => {
    const open = (u: string): RawRpc => rawRpc(u, { socket: deps.socket, setTimeout: deps.setTimeout, clearTimeout: deps.clearTimeout });
    if (raw === null) raw = net.rpc.crossCheck.map(open);
    raw = raw.map((r) => (r.alive() ? r : (r.close(), open(r.url))));
    return raw;
  };

  return {
    bridge: createBridgeChain(client),
    network: net,
    endpoint: () => client.endpoint(),
    state: () => client.state(),
    onState: (cb) => client.onState(cb),
    capabilities: () => client.capabilities(),
    onRuntimeChange: (cb) => client.onRuntimeChange((spec) => cb(spec)),
    subscribeHeads(cb) {
      headListeners.add(cb);
      if (headListeners.size === 1) void subscribeApiHeads().catch(() => {});
      return () => {
        headListeners.delete(cb);
        if (headListeners.size === 0) stopHeads();
      };
    },
    async selfCheck() {
      const api: any = client.api();
      const problems: string[] = [];
      const chainDecimals = api.registry?.chainDecimals?.[0];
      if (chainDecimals !== undefined && Number(chainDecimals) !== net.assets.PDEX.decimals) problems.push(`PDEX decimals on chain ${chainDecimals}, configured ${net.assets.PDEX.decimals}`);
      problems.push(...runtimeConstantProblems(api, net.assets.PDEX.minBalance));
      if (!usdt || !usdtKind || usdt.assetsPalletId === null) { problems.push('USDT not configured'); return problems; }
      const info = await readAssetInfo(api, usdt.assetsPalletId);
      if (!info) problems.push(`USDT asset ${usdt.assetsPalletId} does not exist`);
      else {
        if (info.decimals !== usdt.decimals) problems.push(`USDT decimals on chain ${info.decimals}, configured ${usdt.decimals}`);
        if (info.minBalance !== usdt.minBalance) problems.push(`USDT min balance on chain ${info.minBalance}, configured ${usdt.minBalance}`);
        if (usdt.mustBeSufficient && !info.isSufficient) problems.push('USDT is not sufficient on chain');
      }
      if (net.pool.lpTokenId !== null) {
        const lp = await readPoolLpToken(api, pdexKind, usdtKind);
        if (lp !== null && lp !== net.pool.lpTokenId) problems.push(`pool share token on chain ${lp}, configured ${net.pool.lpTokenId}`);
      }
      return problems;
    },
    async reserves(at) {
      if (!usdtKind) return 'none';
      const r = await readReserves(client.api(), pdexKind, usdtKind, at.hash);
      return r === null ? 'none' : [r[0], r[1]];
    },
    maxConsumers: () => readConsumerLimit(client.api(), net.limits.maxConsumers),
    blockTimeMs: () => readBlockTimeMs(client.api(), net.limits.blockTimeMs),
    quote: (req, at) => fetchQuote(client.api(), req, at, { endpoint: client.endpoint(), nowMs: deps.now() }),
    async poolState(at, address) {
      const lp = net.pool.lpTokenId;
      if (!usdtKind) return { reserves: 'none', lpSupply: null, held: null };
      const api = client.api();
      const [r, lpSupply, held] = await Promise.all([
        readReserves(api, pdexKind, usdtKind, at.hash),
        lp === null ? Promise.resolve(null) : readLpSupply(api, lp, at.hash),
        lp === null || address === null ? Promise.resolve(null) : readLpBalance(api, lp, address, at.hash),
      ]);
      return { reserves: r === null ? 'none' : [r[0], r[1]], lpSupply, held };
    },
    async crossCheck() {
      if (!usdtKind || net.genesisHash === null) return { result: 'unavailable', reference: null, agreeing: 0, at: null, excluded: [] };
      const primary = apiReader(client.api(), client.endpoint(), pdexKind, usdtKind);
      const others = independent().map((r) => rawReader(r, pdexKind, usdtKind));
      return runCrossCheck(primary, others, net.genesisHash, deps);
    },
    async balances(address) {
      const api = client.api();
      const native = await readNativeBalance(api, address);
      const asset = usdt && usdt.assetsPalletId !== null ? await readAssetBalance(api, usdt.assetsPalletId, address) : { balance: 0n, status: 'none' as const };
      return { native, usdt: asset };
    },
    async estimateFee(plan, address) {
      const info = await buildPlanTx(client.api(), plan).paymentInfo(address);
      return BigInt(info.partialFee.toString());
    },
    describe(plan) {
      const tx = buildPlanTx(client.api(), plan);
      return { section: String(tx.method.section), method: String(tx.method.method), callHex: String(tx.method.toHex()), args: tx.method.toHuman() };
    },
    send(plan, reviewedCallHex, account, h) {
      const api: any = client.api();
      const tx = buildPlanTx(api, plan);
      if (String(tx.method.toHex()) !== reviewedCallHex) throw new CallChangedError();
      const mode1 = wantsMetadataHash(net.features.metadataHashWallets, account) ? { metadataHash: () => metadataHashOf(api) } : {};
      return submit(tx, account, api.registry, { feeAsset: null, mortalityBlocks: net.limits.mortalityBlocks, ...mode1 }, h.emit, {
        ...(h.beforeWallet ? { beforeWallet: h.beforeWallet } : {}),
        ...(h.onWalletRequest ? { onWalletRequest: h.onWalletRequest } : {}),
        currentHead: async () => Number((await api.rpc.chain.getHeader()).number.toString()),
        subscribeHeads: async (cb) => api.rpc.chain.subscribeNewHeads((header: any) => cb(Number(header.number.toString()))),
        ...(h.onSentBlock ? { onSentBlock: h.onSentBlock } : {}),
        ...(h.onTxHash ? { onTxHash: h.onTxHash } : {}),
        ...(h.onIncluded ? { onIncluded: h.onIncluded } : {}),
      });
    },
    verify: (txHash, sentBlock, want, from) => verifyByHash(apiBlockSource(client.api()), txHash, sentBlock, net.limits.mortalityBlocks, client.api().registry, want, from),
    async close() {
      closed = true; headListeners.clear(); stopHeads();
      offState();
      for (const r of raw ?? []) r.close();
      await client.close();
    },
  };
}

/** Browser defaults for the session (natives wrapped, never called with a foreign `this`). */
export function browserSessionDeps(): SessionDeps {
  return {
    socket: (url) => new WebSocket(url) as unknown as ReturnType<SocketFactory>,
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof globalThis.setTimeout>),
    now: () => Date.now(),
  };
}
