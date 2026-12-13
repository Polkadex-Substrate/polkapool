import { useCallback, useLayoutEffect, useRef } from 'react';
import { t } from '../../copy/en.ts';
import type { AppServicesValue } from '../../ui/AppServices.tsx';
import type { PolkadexAccount } from '../../wallets/injected.ts';
import { amountText, issueText, percentText, shortAddress } from '../swap/format.ts';
import { ChevronIcon, CloseIcon, InfoIcon, TokenIcon } from '../../ui/icons.tsx';
import { useModalDialog } from '../../ui/useModalDialog.ts';
import { reviewFigures } from '../../ui/wholeTokens.tsx';
import type { PoolController, PoolSnapshot } from './controller.ts';
import { depositShareText } from './format.ts';
import { sharesOf } from './view.ts';
import { isConfirmFailure } from '../../core/swap/confirmNotice.ts';

/**
 * The pool review (PRD J4 step 3, J5 step 2): the same modal sheet as the
 * swap's. Deposit: what is added on each side, the pool shares received and
 * the share of the pool after, the least and most each side can take under
 * price protection, the network fee, where the shares go, and pool risk in
 * one plain sentence. Withdrawal: the pool shares given back, what comes back
 * and at least, that a pool always keeps a minimum of each token, the network
 * fee and the receiving wallet. Under Details: the decoded call and its exact
 * call data (T9).
 */
export function PoolReviewSheet({ svc, s, c, account }: { svc: AppServicesValue; s: PoolSnapshot; c: PoolController; account: PolkadexAccount | null }) {
  const r = s.review;
  const first = useRef<HTMLHeadingElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const close = useCallback(() => c.cancelReview(), [c]);
  useModalDialog(box, first, close);
  // A new plan can have the same warning. Start the review again at the
  // heading, without moving focus on ordinary updates to the same plan.
  useLayoutEffect(() => {
    if (r?.notice === 'changed' || r?.notice === 'wouldFail') first.current?.focus();
  }, [r?.id, r?.notice]);
  if (!r) return null;
  const net = svc.net;
  const p = r.plan;
  const pdex = (v: bigint, round: 'down' | 'up'): string => amountText(net, v, 'PDEX', round);
  const usdt = (v: bigint, round: 'down' | 'up'): string => amountText(net, v, 'USDT', round);
  const issues = p.kind === 'add' ? s.add.issues : s.remove.issues;
  const issue = issues.find((i) => i.severity === 'block');
  const who = t('swap.recipientSelf', { name: account?.name ?? t('wallet.unnamed'), address: shortAddress(p.kind === 'add' ? p.mintTo : p.withdrawTo) });
  const fee = r.fee === null ? t('value.unknown') : t('swap.networkFee', { fee: pdex(r.fee, 'up') });
  const add = p.kind === 'add';

  return (
    <div className="sheet-backdrop">
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="pool-review-title" ref={box}>
        <div className="sheet-head">
          <h2 id="pool-review-title" tabIndex={-1} ref={first}>{t(add ? 'pool.review.addTitle' : 'pool.review.removeTitle')}</h2>
          <button type="button" className="icon-button" aria-label={t('wallet.close')} onClick={close}>
            <CloseIcon />
          </button>
        </div>

        {r.notice === 'changed' && <p className="note note-warn" role="alert">{t('pool.review.changed')}</p>}
        {r.notice === 'wouldFail' && <p className="note note-warn" role="alert">{t('pool.review.wouldFail')}</p>}
        {isConfirmFailure(r.notice) && <p className="note note-warn" role="alert">{t(`review.${r.notice}`)}</p>}
        {r.deviationBps !== null && (
          <p className="note note-warn" role="alert">
            {t('quote.deviationReview.main', { x: percentText(r.deviationBps) })} {t('quote.deviationReview.second')}
          </p>
        )}

        {p.kind === 'add' ? (
          <>
            <div className="review-hero">
              <p className="hero-label">{t('pool.review.youAdd')}</p>
              <div className="hero-row"><TokenIcon asset="PDEX" size={28} /><p className="hero-amount">{reviewFigures(pdex(p.expectedPdex, 'up'))}</p></div>
              <div className="hero-row"><TokenIcon asset="USDT" size={28} /><p className="hero-amount">{reviewFigures(usdt(p.expectedUsdt, 'up'))}</p></div>
              <p className="hero-label">{t('pool.review.youGet')}</p>
              <p className="hero-amount">{reviewFigures(t('pool.shares', { shares: sharesOf(p.expectedShares) }))}</p>
            </div>
            <dl className="kv summary">
              {r.shareAfterBps !== null && (
                <div><dt>{t('pool.review.shareAfter')}</dt><dd>{depositShareText(r.shareAfterBps)}</dd></div>
              )}
              <div><dt>{t('swap.protection')}</dt><dd>{t('swap.percent', { x: percentText(r.protectionBps) })}</dd></div>
              <div>
                <dt>{t('pool.review.minAdded')}</dt>
                <dd>{reviewFigures(t('pool.both', { pdex: pdex(p.pdexMin, 'down'), usdt: usdt(p.usdtMin, 'down') }))} <span className="dd-note">{t('pool.review.minAddedNote')}</span></dd>
              </div>
              <div><dt>{t('pool.review.maxAdded')}</dt><dd>{reviewFigures(t('pool.both', { pdex: pdex(p.pdexDesired, 'up'), usdt: usdt(p.usdtDesired, 'up') }))}</dd></div>
              <div>
                <dt>{t('swap.networkFeeLabel')}</dt>
                <dd>{reviewFigures(fee)} <span className="dd-note">{t('pool.networkFeeNote')}</span></dd>
              </div>
              <div><dt>{t('pool.review.sharesTo')}</dt><dd>{who}</dd></div>
            </dl>
            <p className="info-chip"><InfoIcon /><span>{t('pool.review.risk')}</span></p>
          </>
        ) : (
          <>
            <div className="review-hero">
              <p className="hero-label">{t('pool.review.youGiveBack')}</p>
              <p className="hero-amount">{reviewFigures(t('pool.shares', { shares: sharesOf(p.shares) }))}</p>
              <p className="hero-label">{t('pool.review.youReceive')}</p>
              <div className="hero-row"><TokenIcon asset="PDEX" size={28} /><p className="hero-amount">{reviewFigures(pdex(p.expectedPdex, 'down'))}</p></div>
              <div className="hero-row"><TokenIcon asset="USDT" size={28} /><p className="hero-amount">{reviewFigures(usdt(p.expectedUsdt, 'down'))}</p></div>
            </div>
            <dl className="kv summary">
              <div>
                <dt>{t('swap.minimumReceived')}</dt>
                <dd>{reviewFigures(t('pool.both', { pdex: pdex(p.pdexMin, 'down'), usdt: usdt(p.usdtMin, 'down') }))} <span className="dd-note">{t('pool.review.minReceivedNote')}</span></dd>
              </div>
              <div><dt>{t('swap.protection')}</dt><dd>{t('swap.percent', { x: percentText(r.protectionBps) })}</dd></div>
              <div><dt>{t('pool.review.sharesLeft')}</dt><dd>{reviewFigures(sharesOf(r.held >= p.shares ? r.held - p.shares : 0n))}</dd></div>
              <div>
                <dt>{t('swap.networkFeeLabel')}</dt>
                <dd>{reviewFigures(fee)} <span className="dd-note">{t('pool.networkFeeNote')}</span></dd>
              </div>
              <div><dt>{t('swap.recipient')}</dt><dd>{who}</dd></div>
            </dl>
            <p className="muted small">{t('pool.review.keepsMinimum')}</p>
          </>
        )}
        {r.singleSource && <p className="info-chip"><InfoIcon /><span>{t('quote.singleSource.main')}</span></p>}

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
          <button type="button" className="btn btn-ghost" onClick={close}>{t('swap.cancel')}</button>
          <button type="button" className="btn btn-cta" disabled={!s.confirmEnabled} onClick={() => { void c.confirm(); }}>
            {t(add ? 'pool.confirmAdd' : 'pool.confirmRemove')}
          </button>
        </div>
      </div>
    </div>
  );
}
