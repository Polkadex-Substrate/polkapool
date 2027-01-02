import { useEffect, useId, useRef, type ReactNode } from 'react';
import { t, tKey, type CopyKey } from '../copy/en.ts';
import type { PolkadexNetworkConfig } from '../config/networks.ts';
import { isFinal, type TxNote, type TxState } from '../core/lifecycle/txMachine.ts';
import { polkadexTxUrl } from './explorerLinks.ts';
import { txLine, txSucceeded } from '../core/swap/txView.ts';
import { trackerSteps } from '../features/swap/view.ts';
import { limitVars } from '../features/swap/format.ts';
import { CheckIcon, CloseIcon } from './icons.tsx';
import { ReferenceCopy } from './ReferenceCopy.tsx';
import { wholeTokens } from './wholeTokens.tsx';

const STEP_KEYS: readonly CopyKey[] = ['tx.step.wallet', 'tx.step.sent', 'tx.step.included', 'tx.step.final'];

/**
 * Unconfirmed notes whose message says the outcome is still being settled
 * (some say "Do not try again yet"): no again action until the check answers.
 */
const HOLD_AGAIN: readonly (TxNote | undefined)[] = ['expiryCheck', 'failedInBlock', 'sendUnknown', 'outcomeUnknown'];

/**
 * The tracker that replaces a form once the wallet opens, shared by Swap and
 * Pool (PRD J3 step 4, J4, J5): Waiting for your wallet, Sent, Confirmed,
 * Done, or what went wrong and what was spent, with the four steps drawn
 * beside it. Status changes are announced through one polite live region
 * (NFR-17); the step list is not announced (the main line already says it).
 * `result` is the event's exact amounts, rendered by the caller. A figure in
 * a status line keeps its token name whole (wholeTokens). The network
 * record links to the explorer where the network config names one;
 * its full reference always has a copy action and manual fallback.
 */
export function TxProgress(p: {
  net: Readonly<PolkadexNetworkConfig>;
  title: string;
  /** The title's heading level: 2 on a page, 3 when the card sits under another card (UI-24). */
  titleLevel?: 2 | 3;
  state: TxState;
  retracted: boolean;
  supportCode: string;
  txHash: string | null;
  /** The number of the block that holds the transaction, when known. */
  blockNumber?: number | undefined;
  vars: Record<string, string>;
  /** Overrides for the lifecycle's own copy keys (a pool change is not "this swap"). */
  keyOverrides?: Readonly<Record<string, CopyKey>>;
  result: ReactNode;
  /** The account that made it, short, when another one (or none) is in use now (#547). */
  otherAccount?: string | null;
  againLabel: string;
  onAgain: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null), statusId = useId();
  const line = txLine(p.state, p.retracted);
  const succeeded = txSucceeded(p.state);
  const terminalOrDone = line.terminal || succeeded;
  // Results announce through the live region without taking focus from a
  // control the user is operating while the transaction settles.
  useEffect(() => { if (terminalOrDone && document.activeElement === document.body) heading.current?.focus(); }, [terminalOrDone]);
  const key = (k: string): string => p.keyOverrides?.[k] ?? k;
  // Only a final block is named: one that is not final can still be replaced.
  const explorer = polkadexTxUrl(p.net, p.txHash, isFinal(p.state.name) ? p.blockNumber : undefined);
  const steps = trackerSteps(p.state, p.txHash !== null);
  const vars = { ...limitVars(p.net), ...p.vars };
  const secondKey = line.secondKey === 'err.overflow.second' && (!p.vars.limit?.trim() || p.vars.limit === t('value.unknown'))
    ? 'err.arith.second' : line.secondKey;
  return (
    <div className={`tracker tone-${line.tone}`}>
      {p.titleLevel === 3
        ? <h3 tabIndex={-1} ref={heading} className="tracker-title" aria-describedby={statusId}>{p.title}</h3>
        : <h2 tabIndex={-1} ref={heading} className="tracker-title" aria-describedby={statusId}>{p.title}</h2>}
      <ol className="steps" aria-label={t('tx.steps')}>
        {steps.map((st, i) => (
          <li key={STEP_KEYS[i]} className={`step step-${st}`} aria-current={st === 'active' ? 'step' : undefined}>
            <span className="step-dot" aria-hidden="true">
              {st === 'done' && <CheckIcon />}
              {st === 'error' && <CloseIcon />}
            </span>
            <span className="step-label">{t(STEP_KEYS[i] as CopyKey)}</span>
          </li>
        ))}
      </ol>
      {p.otherAccount && <p className="note">{t('tx.otherAccount', { address: p.otherAccount })}</p>}
      <div id={statusId} role="status" aria-live="polite" className="tracker-status">
        <p className="tracker-main">{wholeTokens(tKey(key(line.copyKey), vars))}</p>
        {p.state.name === 'signing' && !p.txHash && <p>{t('tx.cancelInWallet')}</p>}
        {secondKey && <p>{wholeTokens(tKey(key(secondKey), vars))}</p>}
        {p.result}
      </div>
      <p className="muted small">{t('activity.supportCode', { code: p.supportCode })}</p>
      {explorer && <p><a className="link" href={explorer} target="_blank" rel="noopener noreferrer">{t('swap.viewRecord')} <span className="sr-only">{t('shell.newTab')}</span></a></p>}
      {p.txHash && (
        <div className="record">
          <span className="record-label">{t('details.txHash')}</span>
          <ReferenceCopy identity={`${p.net.id}:${p.supportCode}`} value={p.txHash} label={t('details.txHash')} />
        </div>
      )}
      {(line.terminal || succeeded || (p.state.name === 'unconfirmed' && !HOLD_AGAIN.includes(p.state.note))) && (
        <button type="button" className="btn btn-cta" onClick={p.onAgain}>{p.againLabel}</button>
      )}
    </div>
  );
}
