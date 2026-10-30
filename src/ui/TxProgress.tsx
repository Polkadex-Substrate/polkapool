import { useEffect, useRef, useState, type ReactNode } from 'react';
import { t, tKey, type CopyKey } from '../copy/en.ts';
import type { PolkadexNetworkConfig } from '../config/networks.ts';
import type { TxState } from '../core/lifecycle/txMachine.ts';
import { txLine, txSucceeded } from '../core/swap/txView.ts';
import { trackerSteps } from '../features/swap/view.ts';
import { CheckIcon, CloseIcon } from './icons.tsx';

const STEP_KEYS: readonly CopyKey[] = ['tx.step.wallet', 'tx.step.sent', 'tx.step.included', 'tx.step.final'];

/**
 * The tracker that replaces a form once the wallet opens, shared by Swap and
 * Pool (PRD J3 step 4, J4, J5): Waiting for your wallet, Sent, Confirmed,
 * Done, or what went wrong and what was spent, with the four steps drawn
 * beside it. Status changes are announced through one polite live region
 * (NFR-17); the step list is not announced (the main line already says it).
 * `result` is the event's exact amounts, rendered by the caller. The network
 * record links to the explorer where the network config names one;
 * otherwise its id is shown with a copy button.
 */
export function TxProgress(p: {
  net: Readonly<PolkadexNetworkConfig>;
  title: string;
  state: TxState;
  retracted: boolean;
  supportCode: string;
  txHash: string | null;
  vars: Record<string, string>;
  /** Overrides for the lifecycle's own copy keys (a pool change is not "this swap"). */
  keyOverrides?: Readonly<Record<string, CopyKey>>;
  result: ReactNode;
  againLabel: string;
  onAgain: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
  const line = txLine(p.state, p.retracted);
  const succeeded = txSucceeded(p.state);
  const terminalOrDone = line.terminal || succeeded;
  useEffect(() => { if (terminalOrDone) heading.current?.focus(); }, [terminalOrDone]);
  const key = (k: string): string => p.keyOverrides?.[k] ?? k;
  const explorer = p.net.explorer.extrinsicUrl && p.txHash ? p.net.explorer.extrinsicUrl.replace('{hash}', p.txHash) : null;
  const steps = trackerSteps(p.state);
  const onCopy = async (): Promise<void> => {
    if (!p.txHash) return;
    try { await navigator.clipboard.writeText(p.txHash); setCopied('ok'); } catch { setCopied('failed'); }
  };
  return (
    <div className={`tracker tone-${line.tone}`}>
      <h2 tabIndex={-1} ref={heading} className="tracker-title">{p.title}</h2>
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
      <div role="status" aria-live="polite" className="tracker-status">
        <p className="tracker-main">{tKey(key(line.copyKey), p.vars)}</p>
        {line.secondKey && <p>{tKey(key(line.secondKey), p.vars)}</p>}
        {p.result}
      </div>
      <p className="muted small">{t('activity.supportCode', { code: p.supportCode })}</p>
      {explorer && <p><a className="link" href={explorer} target="_blank" rel="noopener noreferrer">{t('swap.viewRecord')}</a></p>}
      {!explorer && p.txHash && (
        <div className="record">
          <span className="record-label">{t('details.txHash')}</span>
          <code className="mono record-hash">{p.txHash}</code>
          <button type="button" className="pill-button" onClick={() => { void onCopy(); }}>{t('tx.copyRecord')}</button>
          <span role="status" aria-live="polite" className="small">{copied === 'ok' ? t('activity.copied') : ''}</span>
        </div>
      )}
      {(line.terminal || succeeded || p.state.name === 'unconfirmed') && (
        <button type="button" className="btn btn-cta" onClick={p.onAgain}>{p.againLabel}</button>
      )}
    </div>
  );
}
