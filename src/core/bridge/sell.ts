// Sell as one approval (PRD FR-R4, LLD C1): utility.batch_all of the exact-in
// swap PDEX to USDT and a move of the swap's protected minimum. Both happen or
// neither does. What is sent is fixed before approval; whatever the swap
// returns above it stays in the Polkadex wallet as USDT. Import-free.

import { minReceived } from '../amm/protection.ts';
import { roundDownForDestination } from './amount.ts';

export interface SellAmounts {
  /** The swap's amount_out_min (rounded up, against the user). */
  minOut: bigint;
  /** The move amount in Polkadex base units: minOut less the move fee, rounded down to what Ethereum holds. */
  send: bigint;
  /** What arrives on Ethereum, in its base units. */
  arrives: bigint;
  /** What stays on Polkadex at the quoted price (the executed price decides the real figure). */
  leftover: bigint;
}

/**
 * The move fee is charged in USDT next to the amount, so the batch must not
 * rely on USDT the account held before: send + fee + reserve <= minOut, where
 * `reserve` is the USDT wallet minimum kept back like every move out does.
 * An amount that leaves nothing to arrive is refused ('zero').
 */
export function planSell(quoteOut: bigint, protectionBps: number, tokenFee: bigint, reserve: bigint, localDecimals: number, evmDecimals: number): SellAmounts {
  const minOut = minReceived(quoteOut, protectionBps);
  const spendable = minOut - tokenFee - reserve;
  if (spendable <= 0n) throw new Error('zero');
  const { sent, received } = roundDownForDestination(spendable, localDecimals, evmDecimals);
  return { minOut, send: sent, arrives: received, leftover: quoteOut - sent - tokenFee };
}

/** What stayed behind, from the executed swap. Null when the figures cannot be reconciled (never a guessed zero). */
export function sellLeftover(actualOut: bigint, sent: bigint, tokenFee: bigint): bigint | null {
  const left = actualOut - sent - tokenFee;
  return left >= 0n ? left : null;
}
