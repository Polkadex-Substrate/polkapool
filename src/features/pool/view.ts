// What the Pool card shows, decided without React (UX rule 10.1): the label
// and action of the one primary button for Add and Withdraw, and the linked
// field values. Imports only core modules and types, so every branch is
// tested in test/unit/poolView.test.ts.
//
// Ask for input before a wallet. A network or validation problem always
// takes precedence over a connection prompt.

import { formatAmount } from '../../core/amounts/format.ts';
import type { PoolIssue } from '../../core/pool/preflight.ts';
import type { PoolSide } from '../../core/pool/plan.ts';
import { FIELD_DECIMALS, type CtaAction, type WalletPhase } from '../swap/view.ts';

export type PoolTab = 'add' | 'remove';

export type PoolCtaKey =
  | 'pool.cta.add' | 'pool.tab.remove' | 'wallet.connectWallet'
  | 'pool.cta.notEnough' | 'pool.cta.noShares' | 'pool.cta.reviewAdd' | 'pool.cta.reviewRemove';

export interface PoolCta {
  key: PoolCtaKey;
  /** The token that is short, for 'pool.cta.notEnough'. */
  asset: PoolSide | null;
  action: CtaAction;
  disabled: boolean;
}

export interface PoolCtaInput {
  tab: PoolTab;
  wallet: WalletPhase;
  hasAccount: boolean;
  /** Add: the typed text. Withdraw: a chosen percentage or typed shares. */
  hasAmount: boolean;
  issues: readonly PoolIssue[];
}

const cta = (key: PoolCtaKey, action: CtaAction, disabled: boolean, asset: PoolSide | null = null): PoolCta => ({ key, asset, action, disabled });

function shortAsset(issue: PoolIssue): PoolSide | null {
  if (issue.code === 'feeShort') return 'PDEX'; // the network fee is paid in PDEX
  if (issue.code !== 'notEnough') return null;
  const v = issue.vars.asset;
  return v && 'text' in v && (v.text === 'PDEX' || v.text === 'USDT') ? v.text : null;
}

export function poolCta(i: PoolCtaInput): PoolCta {
  const review: PoolCtaKey = i.tab === 'add' ? 'pool.cta.reviewAdd' : 'pool.cta.reviewRemove';
  if (i.tab === 'remove' && i.issues.some(x => x.code === 'noShares')) return cta('pool.cta.noShares', 'none', true);
  if (!i.hasAmount) return cta(i.tab === 'add' ? 'pool.cta.add' : 'pool.tab.remove', 'none', true);
  const blocking = i.issues.find((x) => x.severity === 'block');
  if (blocking) {
    const short = shortAsset(blocking);
    if (short) return cta('pool.cta.notEnough', 'none', true, short);
    return cta(review, 'none', true);
  }
  if (i.issues.some(x => x.code !== 'connect')) return cta(review, 'none', true);
  if (i.wallet !== 'connected' || !i.hasAccount) return cta('wallet.connectWallet', 'connect', false);
  if (i.issues.length > 0) return cta(review, 'none', true); // wallet and pool snapshots have not caught up
  return cta(review, 'review', false);
}

/**
 * The two deposit fields: the typed one shows the text exactly as typed; the
 * other shows the linked amount at the pool price (what the call will offer
 * at most on that side), ungrouped so it can be edited, rounded up because it
 * is paid, or empty while it cannot be stated (never a zero standing in for
 * "not known", UX rule 1.5).
 */
export function addFieldTexts(i: {
  side: PoolSide; text: string; plan: { pdexDesired: bigint; usdtDesired: bigint } | null; decimals: { PDEX: number; USDT: number };
}): { PDEX: string; USDT: string; computed: PoolSide } {
  const other: PoolSide = i.side === 'PDEX' ? 'USDT' : 'PDEX';
  const value = i.plan ? (other === 'PDEX' ? i.plan.pdexDesired : i.plan.usdtDesired) : null;
  const shown = value === null ? '' : formatAmount(value, i.decimals[other], { maxFrac: FIELD_DECIMALS, round: 'up', group: false });
  return i.side === 'PDEX' ? { PDEX: i.text, USDT: shown, computed: 'USDT' } : { PDEX: shown, USDT: i.text, computed: 'PDEX' };
}

/** Withdrawal percentages offered as one tap each. */
export const REMOVE_PERCENTS: readonly number[] = Object.freeze([25, 50, 75, 100]);

/** Pool shares have no decimals; shown grouped. */
export function sharesOf(v: bigint): string {
  return formatAmount(v, 0, { maxFrac: 0, round: 'down' });
}
