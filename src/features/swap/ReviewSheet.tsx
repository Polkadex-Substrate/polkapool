import { useEffect, useRef } from 'react';
import { t } from '../../copy/en.ts';
import type { AppServicesValue } from '../../ui/AppServices.tsx';
import type { PolkadexAccount } from '../../wallets/injected.ts';
import type { SwapController, SwapSnapshot } from './controller.ts';
import { amountText, issueText, percentText, shortAddress, symbolOf } from './format.ts';

/**
 * The review sheet (PRD J3 step 3, Appendix B; LLD 6.3, T9): what you pay,
 * what you receive at least (or pay at most), the price change from your
 * trade, the pool fee, the network fee, what is left after, the receiving
 * wallet named against the connected one (UX rule 7.6), and under Details the
 * decoded call and its exact call data. A modal dialog: focus moves into it,
 * Escape closes it.
 */
export function ReviewSheet({ svc, s, c, account }: { svc: AppServicesValue; s: SwapSnapshot; c: SwapController; account: PolkadexAccount | null }) {
  const r = s.review;
  const first = useRef<HTMLHeadingElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  useEffect(() => {
    // Escape closes; Tab stays inside the dialog (it is modal).
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { c.cancelReview(); return; }
      if (e.key !== 'Tab' || !box.current) return;
      const items = Array.from(box.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), summary, [tabindex="-1"]'));
      if (items.length === 0) return;
      const firstItem = items[0] as HTMLElement;
      const lastItem = items[items.length - 1] as HTMLElement;
      if (e.shiftKey && document.activeElement === firstItem) { e.preventDefault(); lastItem.focus(); }
      else if (!e.shiftKey && document.activeElement === lastItem) { e.preventDefault(); firstItem.focus(); }
      else if (!box.current.contains(document.activeElement)) { e.preventDefault(); firstItem.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [c]);
  if (!r) return null;
  const net = svc.net;
  const m = r.model;
  const exactIn = m.kind === 'exactIn';
  const fmt = (a: { amount: bigint; asset: 'PDEX' | 'USDT'; round: 'down' | 'up' }): string => amountText(net, a.amount, a.asset, a.round);
  const x = percentText(m.impactBps);
  const issue = s.preflight.issues.find((i) => i.severity === 'block');

  return (
    <div className="sheet-backdrop">
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="review-title" ref={box}>
        <h2 id="review-title" tabIndex={-1} ref={first}>{t('swap.reviewTitle')}</h2>

        {r.notice === 'priceChanged' && <p className="note" role="alert">{t('swap.priceChanged')}</p>}
        {r.deviationBps !== null && (
          <p className="note" role="alert">
            {t('quote.deviationReview.main', { x: percentText(r.deviationBps) })} {t('quote.deviationReview.second')}
          </p>
        )}

        <dl className="summary">
          <dt>{t(exactIn ? 'swap.youPay' : 'swap.youPayAbout')}</dt>
          <dd>{fmt(m.pay)}</dd>
          <dt>{t(exactIn ? 'swap.youReceiveAbout' : 'swap.youReceive')}</dt>
          <dd>{fmt(m.receive)}</dd>
          {m.minReceive && (<><dt>{t('swap.minimumReceived')}</dt><dd>{fmt(m.minReceive)}</dd></>)}
          {m.maxPay && (<><dt>{t('swap.maximumSold')}</dt><dd>{fmt(m.maxPay)}</dd></>)}
          <dt>{t('swap.protection')}</dt>
          <dd>{t('swap.percent', { x: percentText(m.protectionBps) })}</dd>
          <dt>{t('swap.priceChange')}</dt>
          <dd>{t('swap.percent', { x })}</dd>
          <dt>{t('swap.poolFeeLabel')}</dt>
          <dd>{t('swap.poolFee', { amount: fmt(m.poolFee) })} {t('swap.poolFeeNote')}</dd>
          <dt>{t('swap.networkFeeLabel')}</dt>
          <dd>{m.networkFee ? t('swap.networkFee', { fee: fmt(m.networkFee) }) : t('value.unknown')} {t('swap.networkFeeNote')}</dd>
          {m.leftAfter.map((l) => (
            <div key={l.asset} className="pair">
              <dt>{t('swap.leftAfterOf', { asset: symbolOf(net, l.asset) })}</dt>
              <dd>{l.amount === null ? t('value.unknown') : amountText(net, l.amount, l.asset, 'down')}</dd>
            </div>
          ))}
          <dt>{t('swap.recipient')}</dt>
          <dd>{t('swap.recipientSelf', { name: account?.name ?? t('wallet.unnamed'), address: shortAddress(r.plan.sendTo) })}</dd>
        </dl>

        {!m.keepAlive && <p className="note">{t('swap.keepMinToggleNote')}</p>}
        {r.singleSource && <p className="note">{t('quote.singleSource.main')}</p>}

        {m.impactLevel !== 'none' && (
          <div className="impact" role="group" aria-labelledby="impact-warn">
            <p id="impact-warn" className="warn">{t('swap.impactWarn', { x })}</p>
            <label className="choice">
              <input type="checkbox" checked={r.acknowledged} onChange={(e) => c.setAcknowledged(e.target.checked)} />
              {t('swap.impactAck', { x })}
            </label>
            {m.impactLevel === 'confirm' && (
              <label className="field">
                {t('swap.impactRetype', { amount: r.typedText })}
                <input inputMode="decimal" autoComplete="off" value={r.retyped} onChange={(e) => c.setRetyped(e.target.value)} />
              </label>
            )}
          </div>
        )}

        <details className="details">
          <summary>{t('swap.details')}</summary>
          <p>{t('swap.details.call', { call: `${r.call.section}.${r.call.method}` })}</p>
          <pre className="call">{JSON.stringify(r.call.args, null, 2)}</pre>
          <p>{t('swap.details.callData')}</p>
          <pre className="call">{r.call.callHex}</pre>
        </details>

        <div role="status" aria-live="polite" className="issue">
          {r.checking && <p>{t('swap.checkingPrice')}</p>}
          {issue && <p>{issueText(net, issue).main}</p>}
        </div>

        <div className="sheet-actions">
          <button type="button" className="secondary" onClick={() => c.cancelReview()}>{t('swap.cancel')}</button>
          <button type="button" className="primary" disabled={!s.confirmEnabled} onClick={() => { void c.confirm(); }}>
            {t(m.impactLevel === 'confirm' ? 'swap.impactConfirm' : 'swap.confirm')}
          </button>
        </div>
      </div>
    </div>
  );
}
