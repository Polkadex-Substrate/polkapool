import type { PolkadexClient } from '../chain/client.ts';
import { bridgeContracts } from '../config/bridge.ts';
import type { AssetKey } from '../config/networks.ts';
import type { SendHandlers } from '../chain/swapSession.ts';
import type { SubmitHandle } from '../chain/submit.ts';
import { submit } from '../chain/submit.ts';
import { metadataHashOf, wantsMetadataHash } from '../chain/metadataHash.ts';
import { apiBlockSource, verifyByHash } from '../chain/verifyTx.ts';
import { swapResult } from '../core/swap/review.ts';
import { outcomeFromEvents, readSwapExecuted, type EventRecordLike } from '../chain/events.ts';
import { buildSwapTx, type SwapPlan } from '../chain/swapTx.ts';
import { moveAssetId, type PolkadexNetworkConfig } from '../config/networks.ts';
import { asciiHex, address } from './abi.ts';
import { evmRecipient20 } from '../core/bridge/evmAddress.ts';

export interface Route {
  asset: AssetKey; assetId: string; contract: string; localDecimals: number; evmDecimals: number;
  tokenFee: bigint; collector: string; spec: number;
}
export interface MovePlan {
  assetId: string; destination: { Evm: number }; recipient: string;
  amount: bigint; timeout: number; relayerFee: bigint; callData: null;
}
/** One approval: utility.batch_all([swap exact-in, hyperFungibleToken.send]) (PRD FR-R4). */
export interface SellPlan { swap: SwapPlan; move: MovePlan }
export interface SourceResult {
  /**
   * expired: every block of the sending window is final and none holds it, so nothing was sent (audit MON-9).
   * sent and failed: block is the finalized position of the matching call and sender.
   * unreadable: in final block `block`, but its result or delivery reference could not be read (audit MON-12).
   */
  state: 'pending' | 'failed' | 'sent' | 'expired' | 'unreadable'; commitment?: string; block?: number;
  /** Sell batches only: the executed swap's amount out and the amount the move took. */
  swapOut?: bigint; sentAmount?: bigint;
}
export interface BridgeChain {
  /** The live runtime exposes the send call and every fee setting a move needs (release 394). */
  ready(): boolean;
  route(asset: AssetKey): Promise<Route>;
  describe(plan: MovePlan): string;
  fee(plan: MovePlan, sender: string): Promise<bigint>;
  send(plan: MovePlan, reviewed: string, account: { address: string; signer: unknown; source?: string }, handlers: SendHandlers): SubmitHandle;
  head(): Promise<number>;
  /** `withSwap`: also read the sell batch's SwapExecuted and TokenSent amounts. */
  source(hash: string, firstBlock: number, expectedCall: string, sender: string, withSwap?: boolean): Promise<SourceResult>;
  describeSell?(plan: SellPlan): string;
  sellFee?(plan: SellPlan, sender: string): Promise<bigint>;
  sendSell?(plan: SellPlan, reviewed: string, account: { address: string; signer: unknown; source?: string }, handlers: SendHandlers): SubmitHandle;
  /**
   * Audit UI-2: true when a block of the sending window, up to the best head,
   * holds this reference with the expected signed call and signer. Another
   * call or signer under it throws move.changed. Finality is settled later by
   * the normal reads.
   */
  locate?(hash: string, firstBlock: number, expectedCall: string, sender: string): Promise<boolean>;
  /** expired: every block of the sending window is final and none holds it, so it never happened (review S2 M2). */
  localSwap?(hash: string, firstBlock: number, expectedCall: string, sender: string, from: AssetKey, to: AssetKey): Promise<{ state: 'pending' | 'failed' | 'complete' | 'expired'; received?: bigint }>;
  delivered(commitment: string): Promise<boolean>;
}
export function tokenSent(events: readonly EventRecordLike[]): string | null {
  const found = events.filter((r) => r.event.section === 'hyperFungibleToken' && r.event.method === 'TokenSent');
  if (found.length !== 1) return null;
  const value = String(found[0]!.event.data[4]);
  return /^0x[0-9a-fA-F]{64}$/.test(value) ? value.toLowerCase() : null;
}
/**
 * The sell batch's own events: exactly one SwapExecuted by and to the sender
 * ending in the configured USDT, and exactly one TokenSent. Each figure is
 * reported only when it is unambiguous; a missing one leaves the leftover unknown.
 */
export function sellFacts(events: readonly EventRecordLike[], sender: string, net: Readonly<PolkadexNetworkConfig>): { swapOut?: bigint; sentAmount?: bigint } {
  const out: { swapOut?: bigint; sentAmount?: bigint } = {};
  const swaps = events.filter((r) => r.event.section === 'assetConversion' && r.event.method === 'SwapExecuted');
  if (swaps.length === 1 && String(swaps[0]!.event.data[0]) === sender && String(swaps[0]!.event.data[1]) === sender) {
    const executed = readSwapExecuted(swaps);
    if (executed && JSON.stringify(executed.pathLast) === JSON.stringify(net.assets.USDT?.kind)) out.swapOut = executed.amountOut;
  }
  const sent = events.filter((r) => r.event.section === 'hyperFungibleToken' && r.event.method === 'TokenSent');
  if (sent.length === 1) { try { out.sentAmount = BigInt(String(sent[0]!.event.data[2])); } catch { /* unreadable: unknown */ } }
  return out;
}
const required = (v: any): any => {
  if (!v || v.isNone === true || v.isSome !== true) throw new Error('move.notRegistered');
  return v.unwrap();
};

export function createBridgeChain(client: PolkadexClient): BridgeChain {
  const net = client.network, config = net.bridge;
  /**
   * The encoding boundary: the HFT recipient is plain Bytes on chain, so exactly
   * 20 bytes is checked here, and never the host or a configured token contract.
   */
  const contracts = config ? bridgeContracts(config) : [];
  const checked = (p: MovePlan): MovePlan => ({ ...p, recipient: evmRecipient20(p.recipient, contracts) });
  const api = (): any => {
    if (!config || client.state() !== 'connected') throw new Error('move.offline');
    return client.api();
  };
  const sellTx = (a: any, p: SellPlan): any => { const move = checked(p.move); return a.tx.utility.batchAll([buildSwapTx(a, p.swap), a.tx.hyperFungibleToken.send(move)]); };
  const submitReviewed = (a: any, tx: any, reviewed: string, account: { address: string; signer: unknown; source?: string }, h: SendHandlers): SubmitHandle => {
    if (String(tx.method.toHex()) !== reviewed) throw new Error('move.changed');
    const mode1 = wantsMetadataHash(net.features.metadataHashWallets, account) ? { metadataHash: () => metadataHashOf(a) } : {};
    return submit(tx, account, a.registry, { feeAsset: null, mortalityBlocks: net.limits.mortalityBlocks, ...mode1 }, h.emit, {
      ...(h.beforeWallet ? { beforeWallet: h.beforeWallet } : {}),
      ...(h.onWalletRequest ? { onWalletRequest: h.onWalletRequest } : {}),
      currentHead: async () => Number((await a.rpc.chain.getHeader()).number.toString()),
      subscribeHeads: async (cb) => a.rpc.chain.subscribeNewHeads((head: any) => cb(Number(head.number.toString()))),
      ...(h.onTxHash ? { onTxHash: h.onTxHash } : {}), ...(h.onSentBlock ? { onSentBlock: h.onSentBlock } : {}),
      ...(h.onIncluded ? { onIncluded: h.onIncluded } : {}),
    });
  };
  return {
    ready() {
      if (!config || client.state() !== 'connected') return false;
      const a: any = client.api();
      const params = a.query.ismpParams;
      return !!(a.tx.hyperFungibleToken?.send && params?.bridgeFees && params.feeCollector && params.coprocessor);
    },
    async route(asset) {
      const a = api();
      const final = await a.rpc.chain.getFinalizedHead();
      const latest = (await a.rpc.chain.getHeader()).hash;
      const assetId = moveAssetId(net, asset);
      if (!assetId || !a.tx.hyperFungibleToken?.send) throw new Error('move.notRegistered');
      const read = async (block: unknown) => {
        const at = await a.at(block);
        if (!at.query.ismpParams?.bridgeFees || !at.query.ismpParams?.feeCollector) throw new Error('move.releaseRequired');
        const dest = { Evm: config!.chainId };
        const [token, decimals, fee, collector, coprocessor] = await Promise.all([
          at.query.hyperFungibleToken.tokenContracts(dest, assetId),
          at.query.hyperFungibleToken.precisions(assetId, dest),
          at.query.ismpParams.bridgeFees(assetId, dest), at.query.ismpParams.feeCollector(), at.query.ismpParams.coprocessor(),
        ]);
        const peer = required(coprocessor).toString();
        // Bytes: toHex() is the 20 bytes without the SCALE length prefix.
        const contract = address(required(token).toHex());
        if (contract !== config!.tokens[asset].toLowerCase()) throw new Error('move.routeMismatch');
        const reverse = required(await at.query.hyperFungibleToken.contractToAsset(dest, contract)).toString();
        if (reverse !== assetId) throw new Error('move.routeMismatch');
        const localDecimals = asset === 'PDEX' ? Number(a.registry.chainDecimals[0]) : Number((await at.query.assets.metadata(assetId)).decimals.toString());
        if (localDecimals !== net.assets[asset]?.decimals) throw new Error('move.routeMismatch');
        const evmDecimals = Number(required(decimals).toString());
        if (!Number.isInteger(evmDecimals) || evmDecimals < 0 || evmDecimals > 30) throw new Error('move.routeMismatch');
        const route: Route = { asset, assetId, contract, localDecimals, evmDecimals, tokenFee: BigInt(required(fee).toString()), collector: required(collector).toString(), spec: Number(a.runtimeVersion.specVersion.toString()) };
        return { route, peer };
      };
      const stable = await read(final);
      if (String(final) !== String(latest)) {
        const current = await read(latest);
        const fingerprint = (v: typeof stable) => JSON.stringify(v, (_, x) => typeof x === 'bigint' ? x.toString() : x);
        // A newly included governance change must not be missed just because
        // finalization is lagging. Wait for the new configuration to settle.
        if (fingerprint(stable) !== fingerprint(current)) throw new Error('move.changed');
      }
      return stable.route;
    },
    describe: (p) => { const plan = checked(p); return String(api().tx.hyperFungibleToken.send(plan).method.toHex()); },
    async fee(p, sender) { const plan = checked(p); return BigInt((await api().tx.hyperFungibleToken.send(plan).paymentInfo(sender)).partialFee.toString()); },
    send(p, reviewed, account, h) { const plan = checked(p), a = api(); return submitReviewed(a, a.tx.hyperFungibleToken.send(plan), reviewed, account, h); },
    describeSell: (p) => { checked(p.move); return String(sellTx(api(), p).method.toHex()); },
    async sellFee(p, sender) { checked(p.move); return BigInt((await sellTx(api(), p).paymentInfo(sender)).partialFee.toString()); },
    sendSell(p, reviewed, account, h) { checked(p.move); const a = api(); return submitReviewed(a, sellTx(a, p), reviewed, account, h); },
    async head() { return Number((await api().rpc.chain.getHeader()).number.toString()); },
    async localSwap(hash, firstBlock, expectedCall, sender, from, to) {
      const a = api(), src = apiBlockSource(a);
      const found = await verifyByHash(src, hash, firstBlock, net.limits.mortalityBlocks, a.registry);
      // Review S2 M2 (DECISIONS 208): absent from a complete, final sending window, it can never be included.
      if (!found.found) return { state: found.eraExpired ? 'expired' : 'pending' };
      if (!found.finalized) return { state: 'pending' };
      const txs = (await a.rpc.chain.getBlock(found.blockHash)).block.extrinsics;
      const index = txs.findIndex((tx: any) => String(tx.hash.toHex()).toLowerCase() === hash.toLowerCase());
      const tx = txs[index];
      if (String(tx.method.toHex()).toLowerCase() !== expectedCall.toLowerCase() || String(tx.signer) !== sender) throw new Error('move.changed');
      if (found.outcome.ok === false) return { state: 'failed' };
      if (found.outcome.ok !== true) return { state: 'pending' };
      const swaps = (await src.events(found.blockHash)).filter((e) => e.index === index && e.record.event.section === 'assetConversion' && e.record.event.method === 'SwapExecuted');
      if (swaps.length !== 1 || String(swaps[0]!.record.event.data[0]) !== sender || String(swaps[0]!.record.event.data[1]) !== sender) throw new Error('move.changed');
      const result = swapResult({ requested: { from: net.assets[from]!.kind, to: net.assets[to]!.kind }, executed: found.swap });
      if (result.kind !== 'amounts' || result.received <= 0n) throw new Error('move.changed');
      return { state: 'complete', received: result.received };
    },
    async locate(hash, firstBlock, expectedCall, sender) {
      const a = api(), src = apiBlockSource(a), best = await src.bestNumber();
      for (let n = firstBlock; n <= Math.min(best, firstBlock + net.limits.mortalityBlocks + 1); n++) {
        const block = await src.blockHash(n);
        if (!block) continue;
        const tx = (await a.rpc.chain.getBlock(block)).block.extrinsics.find((x: any) => String(x.hash.toHex()).toLowerCase() === hash.toLowerCase());
        if (!tx) continue;
        if (String(tx.method.toHex()).toLowerCase() !== expectedCall.toLowerCase() || String(tx.signer) !== sender) throw new Error('move.changed');
        return true;
      }
      return false;
    },
    async source(hash, firstBlock, expectedCall, sender, withSwap = false) {
      const a = api(), src = apiBlockSource(a), final = await src.finalizedNumber();
      let complete = true;
      // Source success is settled only at a finalized block, including on reload.
      for (let n = firstBlock; n <= Math.min(final, firstBlock + net.limits.mortalityBlocks + 1); n++) {
        const block = await src.blockHash(n);
        if (!block) { complete = false; continue; }
        const i = (await src.extrinsicHashes(block)).findIndex((h) => h.toLowerCase() === hash.toLowerCase());
        if (i < 0) continue;
        const tx = (await a.rpc.chain.getBlock(block)).block.extrinsics[i];
        if (String(tx.method.toHex()).toLowerCase() !== expectedCall.toLowerCase() || String(tx.signer) !== sender) throw new Error('move.changed');
        let all: Awaited<ReturnType<typeof src.events>>;
        // Review S2 M3 (DECISIONS 209): a node that discarded the block's state throws here.
        // Within the bounded wait below the error is retried by the next check; after it, the
        // events are read once more, since unreadable is final and one transient error must not
        // make it (review S3 L4): two failed reads in a row are unreadable.
        try { all = await src.events(block); }
        catch (e) {
          if (final <= n + net.limits.mortalityBlocks) throw e;
          try { all = await src.events(block); } catch { return { state: 'unreadable', block: n }; }
        }
        const events = all.filter((e) => e.index === i).map((e) => e.record);
        const outcome = outcomeFromEvents(events, a.registry).outcome;
        if (outcome.ok === false) return { state: 'failed', block: n };
        const commitment = tokenSent(events);
        if (outcome.ok === true && commitment) return { state: 'sent', block: n, commitment, ...(withSwap ? sellFacts(events, sender, net) : {}) };
        // Audit MON-12: final, but no readable result or reference. A read error gets a bounded
        // wait (one sending window of final blocks); after it the answer is what can be shown.
        return final > n + net.limits.mortalityBlocks ? { state: 'unreadable', block: n } : { state: 'pending' };
      }
      return { state: complete && final > firstBlock + net.limits.mortalityBlocks + 1 ? 'expired' : 'pending' };
    },
    async delivered(commitment) {
      if (!/^0x[0-9a-fA-F]{64}$/.test(commitment)) throw new Error('move.invalid');
      const a = api(), final = await a.rpc.chain.getFinalizedHead();
      const child = asciiHex(':child_storage:default:ISMPv2');
      const key = asciiHex('RequestReceipts') + commitment.slice(2);
      const receipt = await a.rpc.childstate.getStorage(child, key, final);
      return receipt.isSome === true && receipt.unwrap().toHex() !== '0x';
    },
  };
}
