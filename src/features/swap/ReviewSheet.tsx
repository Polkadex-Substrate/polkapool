import { useEffect, useRef } from 'react';
import { t } from '../../copy/en.ts';
import type { AppServicesValue } from '../../ui/AppServices.tsx';
import type { PolkadexAccount } from '../../wallets/injected.ts';
import type { SwapController, SwapSnapshot } from './controller.ts';
import { amountText, issueText, percentText, shortAddress, symbolOf } from './format.ts';
import { ArrowDownIcon, ChevronIcon, CloseIcon, InfoIcon, TokenIcon } from '../../ui/icons.tsx';

/**
 * The review sheet (PRD J3 step 3, Appendix B; LLD 6.3, T9): what you pay,
 * what you receive at least (or pay at most), the price change from your
 * trade, the pool fee, the network fee, what is left after, the receiving
 * wallet named against the connected one (UX rule 7.6), and under Details the
 * decoded call and its exact call data. A modal dialog: focus moves into it,
 * Escape closes it.
 */
const TABBABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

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
      // Tab stops only: [tabindex="-1"] (the heading that takes initial focus) is not one.
      const items = Array.from(box.current.querySelectorAll<HTMLElement>(TABBABLE));
      if (items.length === 0) return;
      const firstItem = items[0] as HTMLElement;
      const lastItem = items[items.length - 1] as HTMLElement;
      const active = document.activeElement;
      const onStop = active instanceof HTMLElement && items.includes(active);
      if (e.shiftKey && (active === firstItem || !onStop)) { e.preventDefault(); lastItem.focus(); }
      else if (!e.shiftKey && (active === lastItem || !onStop)) { e.preventDefault(); firstItem.focus(); }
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
        <div className="sheet-head">
          <h2 id="review-title" tabIndex={-1} ref={first}>{t('swap.reviewTitle')}</h2>
          <button type="button" className="icon-button" aria-label={t('wallet.close')} onClick={() => c.cancelReview()}>
            <CloseIcon />
          </button>
        </div>

        {r.notice === 'priceChanged' && <p className="note note-warn" role="alert">{t('swap.priceChanged')}</p>}
        {r.deviationBps !== null && (
          <p className="note note-warn" role="alert">
            {t('quote.deviationReview.main', { x: percentText(r.deviationBps) })} {t('quote.deviationReview.second')}
          </p>
        )}

        <div className="review-hero">
          <div className="hero-row">
            <TokenIcon asset={m.pay.asset} size={36} />
            <div className="hero-text">
              <p className="hero-label">{t(exactIn ? 'swap.youPay' : 'swap.youPayAbout')}</p>
              <p className="hero-amount">{fmt(m.pay)}</p>
            </div>
          </div>
          <div className="hero-arrow" aria-hidden="true"><ArrowDownIcon /></div>
          <div className="hero-row">
            <TokenIcon asset={m.receive.asset} size={36} />
            <div className="hero-text">
              <p className="hero-label">{t(exactIn ? 'swap.youReceiveAbout' : 'swap.youReceive')}</p>
              <p className="hero-amount">{fmt(m.receive)}</p>
            </div>
          </div>
        </div>

        <dl className="kv summary">
          {m.minReceive && (<div><dt>{t('swap.minimumReceived')}</dt><dd>{fmt(m.minReceive)}</dd></div>)}
          {m.maxPay && (<div><dt>{t('swap.maximumSold')}</dt><dd>{fmt(m.maxPay)}</dd></div>)}
          <div><dt>{t('swap.protection')}</dt><dd>{t('swap.percent', { x: percentText(m.protectionBps) })}</dd></div>
          <div><dt>{t('swap.priceChange')}</dt><dd className={`sev sev-${m.impactLevel}`}>{t('swap.percent', { x })}</dd></div>
          <div>
            <dt>{t('swap.poolFeeLabel')}</dt>
            <dd>{t('swap.poolFee', { amount: fmt(m.poolFee) })} <span className="dd-note">{t('swap.poolFeeNote')}</span></dd>
          </div>
          <div>
            <dt>{t('swap.networkFeeLabel')}</dt>
            <dd>{m.networkFee ? t('swap.networkFee', { fee: fmt(m.networkFee) }) : t('value.unknown')} <span className="dd-note">{t('swap.networkFeeNote')}</span></dd>
          </div>
          {m.leftAfter.map((l) => (
            <div key={l.asset}>
              <dt>{t('swap.leftAfterOf', { asset: symbolOf(net, l.asset) })}</dt>
              <dd>{l.amount === null ? t('value.unknown') : amountText(net, l.amount, l.asset, 'down')}</dd>
            </div>
          ))}
          <div>
            <dt>{t('swap.recipient')}</dt>
            <dd>{t('swap.recipientSelf', { name: account?.name ?? t('wallet.unnamed'), address: shortAddress(r.plan.sendTo) })}</dd>
          </div>
        </dl>

        {!m.keepAlive && <p className="note note-warn">{t('swap.keepMinToggleNote')}</p>}
        {r.singleSource && <p className="info-chip"><InfoIcon /><span>{t('quote.singleSource.main')}</span></p>}

        {m.impactLevel !== 'none' && (
          <div className={m.impactLevel === 'confirm' ? 'impact impact-danger' : 'impact'} role="group" aria-labelledby="impact-warn">
            <p id="impact-warn" className="warn">{t('swap.impactWarn', { x })}</p>
            <label className="check">
              <input type="checkbox" checked={r.acknowledged} onChange={(e) => c.setAcknowledged(e.target.checked)} />
              <span>{t('swap.impactAck', { x })}</span>
            </label>
            {m.impactLevel === 'confirm' && (
              <label className="field">
                <span>{t('swap.impactRetype', { amount: r.typedText })}</span>
                <input className="input" inputMode="decimal" autoComplete="off" value={r.retyped} onChange={(e) => c.setRetyped(e.target.value)} />
              </label>
            )}
          </div>
        )}

        <details className="details tech">
          <summary>{t('swap.details')}<ChevronIcon className="chev" /></summary>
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
          <button type="button" className="btn btn-ghost" onClick={() => c.cancelReview()}>{t('swap.cancel')}</button>
          <button
            type="button" className={m.impactLevel === 'confirm' ? 'btn btn-cta btn-danger' : 'btn btn-cta'}
            disabled={!s.confirmEnabled} onClick={() => { void c.confirm(); }}
          >
            {t(m.impactLevel === 'confirm' ? 'swap.impactConfirm' : 'swap.confirm')}
          </button>
        </div>
      </div>
    </div>
  );
}
