import { useEffect, useRef } from 'react';
import { t, tKey } from '../../copy/en.ts';
import type { AppServicesValue } from '../../ui/AppServices.tsx';
import { txLine, txSucceeded } from '../../core/swap/txView.ts';
import type { SwapSnapshot } from './controller.ts';
import { amountText, symbolOf } from './format.ts';

/**
 * The tracker that replaces the form once the wallet opens (PRD J3 step 4):
 * Waiting for your wallet, Sent, Confirmed, Done, or what went wrong and what
 * was spent. Status changes are announced through one polite live region
 * (NFR-17). The result shows the event's exact amounts (FR-S6).
 */
export function TxTracker({ svc, snap, onAgain }: { svc: AppServicesValue; snap: SwapSnapshot; onAgain: () => void }) {
  const tx = snap.tx;
  const heading = useRef<HTMLHeadingElement>(null);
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
  const explorer = net.explorer.extrinsicUrl && tx.record.legs[0].txHash ? net.explorer.extrinsicUrl.replace('{hash}', tx.record.legs[0].txHash) : null;

  return (
    <div className={`tracker tone-${line.tone}`}>
      <h2 tabIndex={-1} ref={heading}>{t('tx.title')}</h2>
      <div role="status" aria-live="polite">
        <p className="tracker-main">{tKey(line.copyKey, vars)}</p>
        {line.secondKey && <p>{tKey(line.secondKey, vars)}</p>}
        {succeeded && r?.kind === 'amounts' && (
          <>
            <p>{t('swap.result.received', { amount: amountText(net, r.received, tx.to, 'down') })}</p>
            <p>{t('swap.result.paid', { amount: amountText(net, r.paid, tx.from, 'up') })}</p>
          </>
        )}
        {succeeded && r?.kind === 'unreadable' && <p>{t('swap.result.unreadable')}</p>}
      </div>
      <p className="hint">{t('activity.supportCode', { code: tx.record.supportCode })}</p>
      {explorer && <p><a href={explorer} target="_blank" rel="noopener noreferrer">{t('swap.viewRecord')}</a></p>}
      {(line.terminal || succeeded || tx.state.name === 'unconfirmed') && (
        <button type="button" className="primary" onClick={onAgain}>{t('swap.again')}</button>
      )}
    </div>
  );
}
