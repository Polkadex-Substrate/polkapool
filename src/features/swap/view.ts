// What the Swap card shows, decided without React (UX rule 10.1): the label
// and action of the one primary button, which field holds the typed amount,
// what the other field shows, and the rate line. Imports only core modules
// and types, so every branch is tested in test/unit/swapView.test.ts.
//
// The primary button follows UX rule 5.8: a state blocked on a prior step
// stays enabled and performs that step (open the wallet menu, focus the
// amount); only a state the user cannot fix from here is disabled, and the
// reason is always on screen next to it.

import { formatAmount } from '../../core/amounts/format.ts';
import { pow10 } from '../../core/amounts/rounding.ts';
import type { PreflightIssue, SwapAsset, SwapKind } from '../../core/swap/preflight.ts';
import type { ImpactLevel } from '../../core/swap/review.ts';
import type { TxStateName } from '../../core/lifecycle/txMachine.ts';

/** Fractional digits shown in the computed field and the rate (inputs keep every digit the user types). */
export const FIELD_DECIMALS = 6;

export type WalletPhase = 'loading' | 'none' | 'disconnected' | 'connected';

export type CtaAction = 'getWallet' | 'connect' | 'focusAmount' | 'review' | 'none';

export type CtaKey =
  | 'nav.swap' | 'swap.cta.connect'
  | 'swap.cta.insufficient' | 'swap.cta.impactHigh' | 'swap.review';

export interface CtaInput {
  wallet: WalletPhase;
  /** An account is selected in the connected wallet. */
  hasAccount: boolean;
  /** The text in the typed field. */
  text: string;
  /** The parser still runs when preflight stops on a network or settings issue. */
  amountValid: boolean;
  issues: readonly PreflightIssue[];
  /** Impact level of the current quote; null while there is none. */
  impactLevel: ImpactLevel | null;
}

export interface Cta {
  key: CtaKey;
  /** The token that is short, for 'swap.cta.insufficient'. */
  asset: SwapAsset | null;
  action: CtaAction;
  disabled: boolean;
  tone: 'primary' | 'danger';
}

const cta = (key: CtaKey, action: CtaAction, disabled: boolean, tone: Cta['tone'] = 'primary', asset: SwapAsset | null = null): Cta => ({
  key, asset, action, disabled, tone,
});

function shortAsset(issue: PreflightIssue): SwapAsset | null {
  if (issue.code === 'feeShort') return 'PDEX'; // the network fee is paid in PDEX
  if (issue.code !== 'notEnough') return null;
  const v = issue.vars.asset;
  return v && 'text' in v && (v.text === 'PDEX' || v.text === 'USDT') ? v.text : null;
}

/** Environment and settings blocks that connecting a wallet cannot resolve. */
const ENVIRONMENT_BLOCKS: ReadonlySet<PreflightIssue['code']> = new Set(['config', 'approvalsOff', 'capability', 'status', 'noPool', 'signing', 'protection']);

/** The primary button of the Swap card. */
export function swapCta(i: CtaInput): Cta {
  // The environment first: when swapping cannot happen here (settings, shared
  // gateway, no swap capability, status gate, no pool) no wallet step can fix
  // it, so the button never offers to connect a wallet. The reason is on
  // screen beside it.
  if (i.issues.some((x) => x.severity === 'block' && ENVIRONMENT_BLOCKS.has(x.code))) return cta('swap.review', 'none', true);
  if (!i.amountValid || !i.text.trim() || i.issues.some(x => ['grammar', 'zero', 'tooManyDecimals', 'overflow', 'amountOutTooHigh'].includes(x.code))) {
    return cta('nav.swap', 'none', true);
  }
  if (i.wallet !== 'connected' || !i.hasAccount) return cta('swap.cta.connect', 'connect', false);
  const blocking = i.issues.find((x) => x.severity === 'block');
  if (blocking) {
    const short = shortAsset(blocking);
    if (short) return cta('swap.cta.insufficient', 'none', true, 'primary', short);
    return cta('swap.review', 'none', true);
  }
  if (i.issues.length > 0) return cta('swap.review', 'none', true); // waiting on a price, balance or fee
  // The review asks for an acknowledgement and the amount typed again (FR-S3);
  // the button says why before it opens.
  if (i.impactLevel === 'confirm') return cta('swap.cta.impactHigh', 'review', false, 'danger');
  return cta('swap.review', 'review', false);
}

export type Field = 'pay' | 'receive';

/** The swap kind a keystroke in `field` asks for: typing in "You receive" means receive exactly. */
export function kindForField(field: Field): SwapKind {
  return field === 'pay' ? 'exactIn' : 'exactOut';
}

/** The kind to switch to before applying text typed into `field`, or null when it already holds. */
export function switchForInput(field: Field, current: SwapKind): SwapKind | null {
  const want = kindForField(field);
  return want === current ? null : want;
}

export interface FieldTextsInput {
  kind: SwapKind;
  text: string;
  /** The quote for exactly this form, or null. */
  quote: { amountIn: bigint; amountOut: bigint } | null;
  decimalsIn: number;
  decimalsOut: number;
}

export interface FieldTexts {
  pay: string;
  receive: string;
  /** Which field shows a computed figure rather than what the user typed. */
  computed: Field;
}

/**
 * The two field values. The typed field shows the text exactly as typed; the
 * other shows the quote, ungrouped so it can be edited, rounded in the user's
 * disfavour (receive rounds down, pay rounds up; LLD 6.1), or empty while
 * there is no quote (never a zero standing in for "not known", UX rule 1.5).
 */
export function fieldTexts(i: FieldTextsInput): FieldTexts {
  if (i.kind === 'exactIn') {
    const receive = i.quote ? formatAmount(i.quote.amountOut, i.decimalsOut, { maxFrac: FIELD_DECIMALS, round: 'down', group: false }) : '';
    return { pay: i.text, receive, computed: 'receive' };
  }
  const pay = i.quote ? formatAmount(i.quote.amountIn, i.decimalsIn, { maxFrac: FIELD_DECIMALS, round: 'up', group: false }) : '';
  return { pay, receive: i.text, computed: 'pay' };
}

/**
 * Units of the output token for one whole input token at this quote, in the
 * output token's base units, rounded down; null when it cannot be stated.
 */
export function rateBase(quote: { amountIn: bigint; amountOut: bigint } | null, decimalsIn: number): bigint | null {
  if (!quote || quote.amountIn <= 0n || quote.amountOut <= 0n) return null;
  return (quote.amountOut * pow10(decimalsIn)) / quote.amountIn;
}

export type StepStatus = 'done' | 'active' | 'todo' | 'error';

/**
 * The four steps the tracker draws, as a status each; the words on the main line stay the lifecycle's own (txView).
 * `sent` is true when a transaction reference exists. A failure is drawn at the step it happened in: in a block, at
 * the network after the approval, or in the wallet, where nothing was sent (#545).
 */
export function trackerSteps(state: { name: TxStateName; note?: string; blockHash?: string }, sent = false): [StepStatus, StepStatus, StepStatus, StepStatus] {
  switch (state.name) {
    case 'built':
    case 'signing': return ['active', 'todo', 'todo', 'todo'];
    case 'rejected': return ['error', 'todo', 'todo', 'todo'];
    case 'broadcast': return ['done', 'active', 'todo', 'todo'];
    case 'invalid':
    case 'dropped': return ['done', 'error', 'todo', 'todo'];
    case 'failed': return state.blockHash !== undefined ? ['done', 'done', 'error', 'todo']
      : sent ? ['done', 'error', 'todo', 'todo'] : ['error', 'todo', 'todo', 'todo'];
    case 'unconfirmed':
      // Included but nothing read says it went through: the "included" step is still open.
      return state.note === undefined ? ['done', 'done', 'done', 'active'] : ['done', 'done', 'active', 'todo'];
    case 'inBlock': return ['done', 'done', 'done', 'active'];
    case 'finalized': return ['done', 'done', 'done', 'done'];
  }
}
