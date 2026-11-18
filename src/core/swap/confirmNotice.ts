// What a confirm that could not read fresh figures says, and how long a head
// stream may be silent before Confirm calls the connection stalled.

/**
 * Longest silence of the head stream before Confirm will not read at the last
 * head: five block times, from the block time the network reports (60 s at
 * Polkadex's 12 s; audit MON-20). A healthy stream misses one or two blocks at
 * most; past five the head is no longer "the head", and pinning it would send
 * the same old block again and again.
 */
export const HEAD_STALL_BLOCKS = 5;

export function headStallMs(blockTimeMs: number): number {
  return HEAD_STALL_BLOCKS * blockTimeMs;
}

export type ConfirmFailure = 'notConfirmed' | 'notConfirmedBalances' | 'notConfirmedConnection' | 'notConfirmedStalled';

/** Which read failed: the prices (or pool), the balances, both (the connection), or no head for too long. */
export function confirmFailure(pricesOk: boolean, balancesOk: boolean): ConfirmFailure {
  if (!pricesOk && !balancesOk) return 'notConfirmedConnection';
  return pricesOk ? 'notConfirmedBalances' : 'notConfirmed';
}

export function isConfirmFailure(notice: string | null): notice is ConfirmFailure {
  return notice === 'notConfirmed' || notice === 'notConfirmedBalances' || notice === 'notConfirmedConnection' || notice === 'notConfirmedStalled';
}

/** The head stream has been silent for longer than five block times. */
export function headStalled(lastHeadMs: number, nowMs: number, blockTimeMs: number): boolean {
  return nowMs - lastHeadMs > headStallMs(blockTimeMs);
}
