import { useEffect, useRef, useState } from 'react';
import { t, tKey, type CopyKey } from '../../copy/en.ts';
import type { AppServicesValue } from '../../ui/AppServices.tsx';
import { txLine, txSucceeded } from '../../core/swap/txView.ts';
import type { SwapSnapshot } from './controller.ts';
import { amountText, symbolOf } from './format.ts';
import { trackerSteps } from './view.ts';
import { CheckIcon, CloseIcon } from '../../ui/icons.tsx';

const STEP_KEYS: readonly CopyKey[] = ['tx.step.wallet', 'tx.step.sent', 'tx.step.included', 'tx.step.final'];

/**
 * The tracker that replaces the form once the wallet opens (PRD J3 step 4):
 * Waiting for your wallet, Sent, Confirmed, Done, or what went wrong and what
 * was spent, with the four steps drawn beside it. Status changes are
 * announced through one polite live region (NFR-17); the step list is not
 * announced (the main line already says it). The result shows the event's
 * exact amounts (FR-S6). The network record links to the explorer where the
 * network config names one; otherwise its id is shown with a copy button.
 */
export function TxTracker({ svc, snap, onAgain }: { svc: AppServicesValue; snap: SwapSnapshot; onAgain: () => void }) {
  const tx = snap.tx;
  const heading = useRef<HTMLHeadingElement>(null);
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
  const terminalOrDone = !!tx && (txLine(tx.state, tx.retracted).terminal || txSucceeded(tx.state));
  useEffect(() => { if (terminalOrDone) heading.current?.focus(); }, [terminalOrDone]);
  if (!tx) return null;
  const net = svc.net;
  const line = txLine(tx.state, tx.retracted);
  const fee = tx.feePaid ?? (tx.record.amounts.fee ? BigInt(tx.record.amounts.fee) : null);
  const vars: Record<string, string> = {
    fee: fee === null ? t('value.unknown') : amountText(net, fee, 'PDEX', 'up'),
    amount: snap.quote ? amountText(net, snap.quote.amountOut, tx.to, 'down') : t('value.unknown'),
    asset: symbolOf(net, tx.from),
    code: tx.state.failure?.code ?? tx.record.supportCode,
    max: snap.preflight.max === null ? t('value.unknown') : amountText(net, snap.preflight.max, tx.from, 'down'),
    min: amountText(net, net.assets.PDEX.minBalance, 'PDEX', 'up'),
    limit: t('value.unknown'),
  };
  const succeeded = txSucceeded(tx.state);
  const r = tx.result;
  const txHash = tx.record.legs[0].txHash ?? null;
  const explorer = net.explorer.extrinsicUrl && txHash ? net.explorer.extrinsicUrl.replace('{hash}', txHash) : null;
  const steps = trackerSteps(tx.state);
  const onCopy = async (): Promise<void> => {
    if (!txHash) return;
    try { await navigator.clipboard.writeText(txHash); setCopied('ok'); } catch { setCopied('failed'); }
  };

  return (
    <div className={`tracker tone-${line.tone}`}>
      <h2 tabIndex={-1} ref={heading} className="tracker-title">{t('tx.title')}</h2>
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
        <p className="tracker-main">{tKey(line.copyKey, vars)}</p>
        {line.secondKey && <p>{tKey(line.secondKey, vars)}</p>}
        {succeeded && r?.kind === 'amounts' && (
          <div className="result">
            <p>{t('swap.result.received', { amount: amountText(net, r.received, tx.to, 'down') })}</p>
            <p>{t('swap.result.paid', { amount: amountText(net, r.paid, tx.from, 'up') })}</p>
          </div>
        )}
        {succeeded && r?.kind === 'unreadable' && <p>{t('swap.result.unreadable')}</p>}
      </div>
      <p className="muted small">{t('activity.supportCode', { code: tx.record.supportCode })}</p>
      {explorer && <p><a className="link" href={explorer} target="_blank" rel="noopener noreferrer">{t('swap.viewRecord')}</a></p>}
      {!explorer && txHash && (
        <div className="record">
          <span className="record-label">{t('details.txHash')}</span>
          <code className="mono record-hash">{txHash}</code>
          <button type="button" className="pill-button" onClick={() => { void onCopy(); }}>{t('tx.copyRecord')}</button>
          <span role="status" aria-live="polite" className="small">{copied === 'ok' ? t('activity.copied') : ''}</span>
        </div>
      )}
      {(line.terminal || succeeded || tx.state.name === 'unconfirmed') && (
        <button type="button" className="btn btn-cta" onClick={onAgain}>{t('swap.again')}</button>
      )}
    </div>
  );
}
