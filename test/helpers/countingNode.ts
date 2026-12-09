// A node for counting the RPC calls of the Activity re-checks (DECISIONS 276). verifyByHash reads it through
// apiBlockSource, as the session does, and every RPC call is counted. The head starts where the test says and
// moves on one block at a time, the finalized head is FINALITY_LAG blocks behind it, no block holds a
// transaction, and the blocks in `pruned` are not served.
import { apiBlockSource, verifyByHash, type VerifyResult } from '../../src/chain/verifyTx.ts';
import type { SwapWant } from '../../src/chain/events.ts';
import { TESTNET } from '../../src/config/networks.ts';

/** How many blocks the finalized head is behind the head, as in the load estimate of the review of PR 177. */
export const FINALITY_LAG = 2;

export function countingNode(head: number, pruned: readonly number[] = []) {
  let calls = 0;
  const answer = <T>(v: T): Promise<T> => { calls++; return Promise.resolve(v); };
  const header = (n: number) => ({ number: { toString: () => String(n) } });
  const api = { rpc: { chain: {
    getHeader: (at?: string) => answer(header(at === undefined ? head : head - FINALITY_LAG)),
    getFinalizedHead: () => answer('0xf'),
    getBlockHash: (n: number) => answer({ toHex: () => (pruned.includes(n) ? `0x${'0'.repeat(64)}` : `0x${n.toString(16).padStart(64, '1')}`) }),
    getBlock: () => answer({ block: { extrinsics: [] } }),
  } } };
  return {
    /** The session's verify, wired as src/chain/swapSession.ts wires it. */
    read: (txHash: string, sentBlock: number, want?: SwapWant, from?: number): Promise<VerifyResult> =>
      verifyByHash(apiBlockSource(api), txHash, sentBlock, TESTNET.limits.mortalityBlocks, {}, want, from),
    /** One more block. */
    next: (): void => { head++; },
    /** The RPC calls so far. */
    calls: (): number => calls,
  };
}
