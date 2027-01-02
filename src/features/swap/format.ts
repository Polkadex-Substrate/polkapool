// Display formatting for the Swap and Activity screens. Every amount is
// formatted in the rounding direction the caller (core) chose: what the user
// receives rounds down, what the user pays rounds up (LLD 6.1). Token names
// come from config, never from chain metadata (FR-G2).

import type { PolkadexNetworkConfig } from '../../config/networks.ts';
import { formatAmount } from '../../core/amounts/format.ts';
import type { IssueVar, PreflightIssue, SwapAsset } from '../../core/swap/preflight.ts';
import { t, tKey } from '../../copy/en.ts';
import { LP_FEE_PER_MILLE } from '../../core/amm/formula.ts';
import { bpsToPercentText } from '../../core/swap/protectionInput.ts';

/** Fractional digits shown on screen (inputs and exports keep every digit). */
export const SHOWN_DECIMALS = 6;

export function symbolOf(net: Readonly<PolkadexNetworkConfig>, a: SwapAsset): string {
  return a === 'PDEX' ? net.assets.PDEX.symbol : (net.assets.USDT?.symbol ?? 'USDT');
}

export function decimalsOfAsset(net: Readonly<PolkadexNetworkConfig>, a: SwapAsset): number {
  return a === 'PDEX' ? net.assets.PDEX.decimals : (net.assets.USDT?.decimals ?? 0);
}

export function amountText(net: Readonly<PolkadexNetworkConfig>, v: bigint, a: SwapAsset, round: 'down' | 'up', withSymbol = true): string {
  const n = formatAmount(v, decimalsOfAsset(net, a), { maxFrac: SHOWN_DECIMALS, round });
  return withSymbol ? `${n}\u00a0${symbolOf(net, a)}` : n;
}

/** An amount the person fixed, with every digit: rounding it up could show more than the wallet holds (#546). */
export function exactText(net: Readonly<PolkadexNetworkConfig>, v: bigint, a: SwapAsset): string {
  const decimals = decimalsOfAsset(net, a);
  return `${formatAmount(v, decimals, { maxFrac: decimals, round: 'down' })}\u00a0${symbolOf(net, a)}`;
}

/** Limits named in copy, read from config: the wallet minimum, the protection maximum and the pool fee. */
export function limitVars(net: Readonly<PolkadexNetworkConfig>): { walletMin: string; protectionMax: string; poolFee: string } {
  return {
    walletMin: amountText(net, net.assets.PDEX.minBalance, 'PDEX', 'up'),
    protectionMax: t('swap.percent', { x: bpsToPercentText(net.limits.protectionMaxBps) }),
    poolFee: t('swap.percent', { x: bpsToPercentText(Number(LP_FEE_PER_MILLE) * 10) }),
  };
}

/** Issue variables to text: amounts formatted with their symbol, token keys to their names. Every caller also gets the config limits. */
export function varsText(net: Readonly<PolkadexNetworkConfig>, vars: Readonly<Record<string, IssueVar>>): Record<string, string> {
  const out: Record<string, string> = { ...limitVars(net) };
  for (const [k, v] of Object.entries(vars)) {
    if ('amount' in v) out[k] = amountText(net, v.amount, v.asset, v.round);
    else out[k] = v.text === 'PDEX' || v.text === 'USDT' ? symbolOf(net, v.text) : v.text;
  }
  return out;
}

export function percentText(bps: number): string {
  return bpsToPercentText(bps);
}

/** Address shown split so a substituted one is easier to notice (T12): first 6, last 4. */
export function shortAddress(a: string): string {
  return a.length > 12 ? `${a.slice(0, 6)}...${a.slice(-4)}` : a;
}

/** A pre-flight issue (swap or pool) as its two lines of copy, variables filled. */
export function issueText(net: Readonly<PolkadexNetworkConfig>, issue: Pick<PreflightIssue, 'copyKey' | 'secondKey' | 'vars'>): { main: string; second: string | null } {
  const vars = varsText(net, issue.vars);
  return { main: tKey(issue.copyKey, vars), second: issue.secondKey ? tKey(issue.secondKey, vars) : null };
}
