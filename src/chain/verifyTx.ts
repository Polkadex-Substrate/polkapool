// On-chain check of one swap or pool change by its transaction hash (PRD FR-H2, LLD 3.9
// reload rule). With no history indexer configured, the blocks from the first
// one of the transaction's era (the record's sentBlock, read from the signing
// payload) up to sentBlock + mortality are scanned once (at
// most mortality + 2 block reads): the extrinsic is found by hash, its events are read
// by ApplyExtrinsic(index) only (never "any SwapExecuted in the block"), and
// the outcome is decided by the same rules as live tracking. A later read of
// the same transaction can start where the read before it left off (`from`, DECISIONS 276).

import { outcomeFromEvents, readFeePaid, readLiquidity, readSwapExecuted, type EventRecordLike, type LiquidityEvent, type SwapExecuted, type SwapWant } from './events.ts';
import type { TxOutcome } from '../core/lifecycle/txMachine.ts';

interface SignedCall { signer: string; section: string; method: string }

export interface BlockSource {
  bestNumber(): Promise<number>;
  finalizedNumber(): Promise<number>;
  blockHash(n: number): Promise<string | null>;
  /** Hex hashes of the block's extrinsics, in order. */
  extrinsicHashes(blockHash: string): Promise<string[]>;
  /** Identity of the extrinsic at the matched index of the block just read. */
  callAt?(blockHash: string, index: number): SignedCall | undefined;
  /** Every event of the block, with its phase index (null for non-ApplyExtrinsic phases). */
  events(blockHash: string): Promise<Array<{ index: number | null; record: EventRecordLike }>>;
}

export type VerifyResult =
  | { found: true; call?: SignedCall; blockHash: string; blockNumber: number; finalized: boolean; outcome: TxOutcome; swap: SwapExecuted | null; liquidity: LiquidityEvent | null; feePaid: bigint | null }
  | {
    found: false; eraExpired: boolean; scannedTo: number;
    /** From verifyByHash: where a later read can start, since every block from `from` up to the one before it was served, final and without the transaction. */
    resumeFrom?: number;
    /** From verifyByHash: how many blocks of this walk the node did not serve. */
    missing?: number;
  };

/**
 * `from` (sentBlock when absent) is the first block read. A later read of the same transaction passes the
 * `resumeFrom` of the read before, so it reads only the blocks that were not final, or not served, at that
 * read (DECISIONS 276). The blocks before `from` then count as read and without the transaction.
 */
export async function verifyByHash(
  src: BlockSource, txHash: string, sentBlock: number, mortalityBlocks: number, registry: unknown, want?: SwapWant, from = sentBlock,
): Promise<VerifyResult> {
  const target = txHash.toLowerCase();
  const best = await src.bestNumber();
  const finalized = await src.finalizedNumber();
  const end = sentBlock + mortalityBlocks + 1;
  const last = Math.min(best, end);
  let missing = 0, resumeFrom = from;
  for (let n = from; n <= last; n++) {
    const hash = await src.blockHash(n);
    if (!hash) { missing++; continue; }
    const hashes = await src.extrinsicHashes(hash);
    const index = hashes.findIndex((h) => h.toLowerCase() === target);
    if (index < 0) {
      // Served, final and without it, like every block before it in this walk: no later read needs it.
      if (!missing && n <= finalized) resumeFrom = n + 1;
      continue;
    }
    const call = src.callAt?.(hash, index);
    const all = await src.events(hash);
    const mine = all.filter((e) => e.index === index).map((e) => e.record);
    const { outcome } = outcomeFromEvents(mine, registry);
    const fee = readFeePaid(mine);
    return { found: true, ...(call ? { call } : {}), blockHash: hash, blockNumber: n, finalized: n <= finalized, outcome, swap: readSwapExecuted(mine, want), liquidity: readLiquidity(mine), feePaid: fee ? fee.fee : null };
  }
  // Absence is conclusive only after every block in the sending window was
  // readable and final. A pruned block or an advancing best head proves nothing.
  return { found: false, eraExpired: !missing && finalized >= end && last === end, scannedTo: last, resumeFrom, missing };
}

/** BlockSource over a polkadot.js api (duck-typed so tests use fakes). */
export function apiBlockSource(api: any): BlockSource {
  let last: { hash: string; extrinsics: readonly any[] };
  return {
    bestNumber: async () => Number((await api.rpc.chain.getHeader()).number.toString()),
    async finalizedNumber() {
      const h = await api.rpc.chain.getFinalizedHead();
      return Number((await api.rpc.chain.getHeader(h)).number.toString());
    },
    async blockHash(n) {
      const h = await api.rpc.chain.getBlockHash(n);
      const hex = String(h.toHex());
      return /^0x0+$/.test(hex) ? null : hex;
    },
    async extrinsicHashes(blockHash) {
      const signed = await api.rpc.chain.getBlock(blockHash);
      last = { hash: blockHash, extrinsics: signed.block.extrinsics };
      return signed.block.extrinsics.map((x: any) => String(x.hash.toHex()));
    },
    callAt(blockHash, index) {
      const tx = last?.hash === blockHash && last.extrinsics[index];
      if (!tx?.isSigned) return undefined;
      return { signer: String(tx.signer), section: String(tx.method.section), method: String(tx.method.method) };
    },
    async events(blockHash) {
      const at = await api.at(blockHash);
      const records: any[] = Array.from(await at.query.system.events());
      return records.map((r) => ({
        index: r.phase && r.phase.isApplyExtrinsic ? Number(r.phase.asApplyExtrinsic.toString()) : null,
        record: { event: { section: String(r.event.section), method: String(r.event.method), data: r.event.data } },
      }));
    },
  };
}
