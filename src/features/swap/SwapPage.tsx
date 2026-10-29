import { useSyncExternalStore } from 'react';
import { t, tKey } from '../../copy/en.ts';
import { useAppServices, type AppServicesValue } from '../../ui/AppServices.tsx';
import { decimalsOf, type SwapController, type SwapSnapshot } from './controller.ts';
import { amountText, issueText, percentText, symbolOf } from './format.ts';
import { ReviewSheet } from './ReviewSheet.tsx';
import { TxTracker } from './TxTracker.tsx';
import { WalletBar, useWalletSnapshot } from './WalletBar.tsx';

export function SwapPage() {
  const svc = useAppServices();
  if (!svc || !svc.swap) {
    const conn = svc?.conn ?? 'connecting';
    const key = conn === 'offline' || conn === 'reconnecting' ? 'conn.offline' : conn === 'wrong-network' ? 'conn.wrongNetwork' : 'conn.connecting';
    return (
      <section className="card" aria-labelledby="swap-title">
        <h1 id="swap-title">{t('nav.swap')}</h1>
        <p role="status" aria-live="polite">{tKey(key)}</p>
      </section>
    );
  }
  return <SwapScreen svc={svc} controller={svc.swap} />;
}

function SwapScreen({ svc, controller }: { svc: AppServicesValue; controller: SwapController }) {
  const s = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const w = useWalletSnapshot(svc.wallet);
  const selected = w?.selected ?? null;
  return (
    <section className="card swap" aria-labelledby="swap-title">
      <h1 id="swap-title">{t('nav.swap')}</h1>
      <WalletBar wallet={svc.wallet} snapshot={w} />
      {s.tx ? <TxTracker svc={svc} snap={s} onAgain={() => controller.resetTx()} /> : <SwapForm svc={svc} s={s} c={controller} />}
      {s.review && !s.tx && <ReviewSheet svc={svc} s={s} c={controller} account={selected} />}
    </section>
  );
}

function SwapForm({ svc, s, c }: { svc: AppServicesValue; s: SwapSnapshot; c: SwapController }) {
  const net = svc.net;
  const from = s.form.from;
  const to = from === 'PDEX' ? 'USDT' : 'PDEX';
  const exactIn = s.form.kind === 'exactIn';
  const typedAsset = exactIn ? from : to;
  const otherAsset = exactIn ? to : from;
  const issue = s.preflight.issues[0] ?? null;
  const text = issue ? issueText(net, issue) : null;
  const balanceOf = (a: 'PDEX' | 'USDT'): string => {
    if (!s.balances) return t('value.unknown');
    const v = a === 'PDEX' ? s.balances.native.free : s.balances.usdt.balance;
    return amountText(net, v, a, 'down');
  };
  let estimate: string;
  if (!s.quote) estimate = s.quoteFailed ? t('value.none') : t('value.unknown');
  else if (s.quoteView === 'updating') estimate = t('value.updating');
  else estimate = exactIn ? amountText(net, s.quote.amountOut, to, 'down') : amountText(net, s.quote.amountIn, from, 'up');
  const singleSource = s.crossCheck?.result === 'unavailable';
  const presets = net.limits.protectionPresetsBps;
  const reviewDisabled = s.preflight.issues.length > 0;

  return (
    <form className="swap-form" onSubmit={(e) => { e.preventDefault(); c.openReview(); }} noValidate>
      <fieldset className="mode">
        <legend>{t('swap.mode.label')}</legend>
        <label className="choice">
          <input type="radio" name="mode" checked={exactIn} onChange={() => c.setKind('exactIn')} />
          {t('swap.mode.exactIn')}
        </label>
        <label className="choice">
          <input type="radio" name="mode" checked={!exactIn} onChange={() => c.setKind('exactOut')} />
          {t('swap.mode.exactOut')}
        </label>
      </fieldset>

      <div className="field">
        <label htmlFor="swap-amount">{t(exactIn ? 'swap.pay' : 'swap.receive')} {symbolOf(net, typedAsset)}</label>
        <div className="amount-row">
          <input
            id="swap-amount" name="amount" inputMode="decimal" autoComplete="off" spellCheck={false}
            value={s.form.text} onChange={(e) => c.setText(e.target.value)}
            aria-describedby="swap-issue swap-balance" placeholder="0.0"
          />
          {exactIn && (
            <button type="button" className="secondary" onClick={() => c.useMax()} disabled={s.preflight.max === null}>
              {t('swap.max')}
            </button>
          )}
        </div>
        <p id="swap-balance" className="hint">{t('swap.balance', { amount: balanceOf(from) })}</p>
      </div>

      <div className="flip-row">
        <button type="button" className="secondary" onClick={() => c.flip()} aria-label={t('swap.flip')}>
          {t('swap.flipShort', { from: symbolOf(net, from), to: symbolOf(net, to) })}
        </button>
      </div>

      <div className="field">
        <span className="label">{t(exactIn ? 'swap.receiveAbout' : 'swap.payAbout')} {symbolOf(net, otherAsset)}</span>
        <p className={s.quoteView === 'updating' ? 'estimate updating' : 'estimate'} aria-live="off">{estimate}</p>
      </div>

      <fieldset className="protection">
        <legend>{t('swap.protection')}</legend>
        <p className="hint">{t('swap.protection.help')}</p>
        <div className="presets">
          {presets.map((p) => (
            <label key={p} className="choice">
              <input type="radio" name="protection" checked={s.form.preset === p} onChange={() => c.setPreset(p)} />
              {t('swap.percent', { x: percentText(p) })}
            </label>
          ))}
          <label className="choice">
            <input type="radio" name="protection" checked={s.form.preset === null} onChange={() => c.setCustom(s.form.custom)} />
            {t('swap.protection.custom')}
          </label>
          {s.form.preset === null && (
            <input
              className="custom" inputMode="decimal" aria-label={t('swap.protection.customLabel')}
              value={s.form.custom} onChange={(e) => c.setCustom(e.target.value)}
            />
          )}
        </div>
      </fieldset>

      {from === 'PDEX' && exactIn && (
        <details className="advanced">
          <summary>{t('swap.advanced')}</summary>
          <label className="choice">
            <input type="checkbox" checked={!s.form.keepAlive} onChange={(e) => c.setKeepAlive(!e.target.checked)} />
            {t('swap.keepMinToggle')}
          </label>
          <p className="hint">{t('swap.keepMinToggleNote')}</p>
        </details>
      )}

      {singleSource && <p className="note">{t('quote.singleSource.main')}</p>}

      <div id="swap-issue" role="status" aria-live="polite" className={issue?.severity === 'block' ? 'issue issue-block' : 'issue'}>
        {text && <p>{text.main}</p>}
        {text?.second && <p>{text.second}</p>}
        {s.notice && <p>{tKey(s.notice)}</p>}
      </div>

      <button type="submit" className="primary" disabled={reviewDisabled}>{t('swap.review')}</button>
      <p className="hint">{t('swap.decimalsHint', { asset: symbolOf(net, typedAsset), n: String(decimalsOf(net, typedAsset)) })}</p>
    </form>
  );
}
