import { Component, lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ChangeEvent, type ReactNode, type RefObject } from 'react';
import { t, tKey } from '../../copy/en.ts';
import { RetryLoadButton, ReloadPageButton, SessionLoadFailed, AppPartLoadFailed } from '../../ui/reload.tsx';
import { useAppServices, type AppServicesValue } from '../../ui/AppServices.tsx';
import { leastOutOf, spendOf, type SwapAsset } from '../../core/swap/preflight.ts';
import { impactLevelOf } from '../../core/swap/review.ts';
import { decimalsOf, type SwapController, type SwapSnapshot } from './controller.ts';
import { amountText, issueText, limitVars, percentText, symbolOf } from './format.ts';
import { fieldTexts, rateBase, swapCta, switchForInput, type Field } from './view.ts';
import { ReviewSheet } from './ReviewSheet.tsx';
import { TxTracker } from './TxTracker.tsx';
import { useWalletMenu, useWalletSnapshot, walletPhase } from '../../ui/WalletMenu.tsx';
import { ChevronIcon, CloseIcon, FlipIcon, GearIcon, InfoIcon, TokenIcon } from '../../ui/icons.tsx';
import type { WalletSnapshot } from '../../wallets/walletController.ts';
import { TradeSupport } from '../../ui/TradeSupport.tsx';
import { loaders } from '../bridge/loaders.ts';
import type { RouteKind } from '../bridge/route.ts';
import type { MoveController } from '../bridge/controller.ts';
import { Link } from 'react-router-dom';
import { useFocusTrackerAfterReview } from '../../ui/focusFallback.ts';
import { connectionCopy } from '../../ui/connectionCopy.ts';

type InputChange = ChangeEvent<HTMLInputElement>;

type SwapMode = 'local' | 'across' | RouteKind;

export function SwapPage() {
  const svc = useAppServices();
  const [chosen, setMode] = useState<SwapMode>('local');
  const noteId = useId();
  // Moves need the live runtime's fee settings, not just a configured bridge:
  // without them every review would fail late, so the tab and the routes stay closed.
  const capable = !!svc?.session?.bridge?.ready();
  const upgrade = !!svc?.session && !capable;
  const mode: SwapMode = capable ? chosen : 'local';
  const describedBy = upgrade ? noteId : undefined;
  // A route switched off by its own flag or the status file is closed here too, not only at its later leg.
  const signingReady = svc?.capabilities?.signing.ok === true;
  const buyOpen = !!svc?.moveGate.allowsRoute('in'), sellOpen = !!svc?.moveGate.allowsRoute('out');
  // FR-W2: the Move screen, its controller and the Ethereum code load only when this screen is opened.
  const loadMove = svc?.loadMove;
  useEffect(() => { if (mode !== 'local') loadMove?.(); }, [mode, loadMove]);
  const routePaused = capable && ((!!svc?.net.features.routeBuy && !buyOpen) || (!!svc?.net.features.routeSell && !sellOpen));
  return (
    <div className="trade-workspace swap-workspace">
      {svc?.net.bridge && <div className="move-tabs" role="group" aria-label={t('move.mode')}>
        <button className="btn btn-secondary" aria-pressed={mode === 'local'} onClick={() => setMode('local')}>{t('move.local')}</button>
        <button className="btn btn-secondary" aria-pressed={mode === 'across'} disabled={!capable} aria-describedby={describedBy} onClick={() => setMode('across')}>{t('move.across')}</button>
        {upgrade && <p id={noteId} className="muted small">{t('move.upgradeNote')}</p>}
      </div>}
      {/* FR-R1: the PRD's named routes run the staged journey with one tracker. */}
      {svc?.net.bridge && <div className="move-tabs route-entries" role="group" aria-label={t('route.group')}>
        {svc.net.features.routeBuy && <button className="btn btn-secondary" aria-pressed={mode === 'buy'} disabled={!capable || !buyOpen || !signingReady} aria-describedby={describedBy} onClick={() => setMode('buy')}>{t('route.buy')}</button>}
        {svc.net.features.routeSell && <button className="btn btn-secondary" aria-pressed={mode === 'sell'} disabled={!capable || !sellOpen || !signingReady} aria-describedby={describedBy} onClick={() => setMode('sell')}>{t('route.sell')}</button>}
        {routePaused && <p className="muted small"><Link to="/status">{t('move.statusLink')}</Link></p>}
      </div>}
      {mode !== 'local' ? <MoveScreen svc={svc} route={mode === 'across' ? null : mode} localSwap={<SwapContent svc={svc} />} onLocal={() => setMode('local')} /> : <SwapContent svc={svc} />}
      {mode !== 'local' && svc?.move && <MoveStatusLink move={svc.move} route={mode !== 'across'} />}
      <TradeSupport kind="swap" />
    </div>
  );
}

/** Catches a failed chunk fetch for the Move screen and offers another try. */
class ChunkBoundary extends Component<{ children: ReactNode; onRetry?: () => void }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } { return { failed: true }; }
  retry = (): void => { this.setState({ failed: false }); this.props.onRetry?.(); };
  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return <section className="card"><h1>{t('move.title')}</h1><p className="issue issue-block" role="alert">{t('move.loadFailed')}</p><div className="row"><RetryLoadButton onRetry={this.retry} /><ReloadPageButton /></div></section>;
  }
}

/** The Move and route screen, fetched when first opened (FR-W2). */
function MoveScreen(props: { svc: AppServicesValue | null; route: RouteKind | null; localSwap: ReactNode; onLocal: () => void }) {
  const [attempt, setAttempt] = useState(0);
  const Screen = useMemo(() => lazy(async () => ({ default: (await loaders.screen()).BridgeSwap })), [attempt]);
  return <ChunkBoundary onRetry={() => setAttempt((n) => n + 1)}>
    <Suspense fallback={<section className="card"><h1>{t('move.title')}</h1><p role="status">{t('move.loading')}</p></section>}>
      <Screen {...props} />
    </Suspense>
  </ChunkBoundary>;
}

/**
 * FR-B9: when the chosen direction is closed (by the status file, a flag, or
 * the Ethereum contract's own pause) the message on the Move screen is paired
 * with a link to Status, which says which direction is closed and why.
 */
function MoveStatusLink({ move, route }: { move: MoveController; route: boolean }) {
  const s = useSyncExternalStore(move.subscribe, move.getSnapshot, move.getSnapshot);
  // The plain Move tab follows the move switch; a guided route needs its own switch as well.
  const open = move.allows(s.form.direction) && (!route || move.allowsRoute(s.form.direction));
  if (s.error !== 'move.paused' && open) return null;
  return <p className="small"><Link to="/status">{t('move.statusLink')}</Link></p>;
}

function SwapContent({ svc }: { svc: AppServicesValue | null }) {
  if (svc?.sessionLoadFailed && !svc.session) return <SessionLoadFailed title={t('nav.swap')} onRetry={svc.retryConnection} />;
  if (svc?.hashLoadFailed && !svc.hash) return <AppPartLoadFailed title={t('nav.swap')} onRetry={svc.retryHash} />;
  if (!svc || !svc.swap) {
    const key = connectionCopy(svc?.conn).card;
    return (
      <section className="card swap-card" aria-labelledby="swap-title">
        <div className="card-head">
          <div>
            <h1 id="swap-title" className="card-title">{t('nav.swap')}</h1>
            <p className="card-subtitle">{t('swap.subtitle')}</p>
          </div>
        </div>
        <div className="swap-loading-panels" aria-hidden="true">
          <div className="skeleton-panel" />
          <div className="skeleton-panel" />
        </div>
        <p className="conn-line" role="status" aria-live="polite">
          <span className="live-dot" aria-hidden="true" />
          {tKey(key)}
        </p>
      </section>
    );
  }
  return <SwapScreen svc={svc} controller={svc.swap} />;
}

function SwapScreen({ svc, controller }: { svc: AppServicesValue; controller: SwapController }) {
  const s = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const w = useWalletSnapshot(svc.wallet);
  const selected = w?.selected ?? null;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const gear = useRef<HTMLButtonElement>(null);
  const settingsId = useId();
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  useFocusTrackerAfterReview(!!s.review, !!s.tx);
  return (
    <section className="card swap-card" aria-labelledby="swap-title">
      <div className="card-head">
        <div>
          <h1 id="swap-title" className="card-title">{t('nav.swap')}</h1>
          <p className="card-subtitle">{t('swap.subtitle')}</p>
        </div>
        {!s.tx && (
          <div className="settings-anchor">
            <button
              type="button" ref={gear} className="btn btn-ghost btn-sm settings-button" aria-label={t('swap.settings')}
              aria-expanded={settingsOpen} aria-controls={settingsId} onClick={() => setSettingsOpen(!settingsOpen)}
            >
              <GearIcon />
              <span>{t('swap.settingsLabel')}</span>
            </button>
            {settingsOpen && (
              <SettingsPopover id={settingsId} svc={svc} s={s} c={controller} trigger={gear} onClose={closeSettings} />
            )}
          </div>
        )}
      </div>
      {s.tx
        ? <TxTracker svc={svc} snap={s} onAgain={() => controller.resetTx()} />
        : <SwapForm svc={svc} s={s} c={controller} w={w} onOpenSettings={() => setSettingsOpen(true)} />}
      {s.review && !s.tx && <ReviewSheet svc={svc} s={s} c={controller} account={selected} />}
    </section>
  );
}

function SettingsPopover({ id, svc, s, c, trigger, onClose }: {
  id: string; svc: AppServicesValue; s: SwapSnapshot; c: SwapController; trigger: RefObject<HTMLButtonElement>; onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const net = svc.net;
  const presets = net.limits.protectionPresetsBps;
  // Initial focus goes to the checked option once, when the popover opens. It
  // must not depend on anything that changes while open: every keystroke in the
  // custom field and every quote refresh re-renders this component.
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('input[type="radio"]:checked')?.focus();
  }, []);
  useEffect(() => {
    const close = (): void => { onClose(); trigger.current?.focus(); };
    const onKey = (e: KeyboardEvent): void => { if (!e.isComposing && e.key === 'Escape') close(); };
    const onOutside = (e: Event): void => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (box.current?.contains(target) || trigger.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener('keydown', onKey);
    // Settings are non-modal. Leaving by keyboard should dismiss just like an
    // outside click, without returning focus or discarding the current value.
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('focusin', onOutside);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('focusin', onOutside);
    };
  }, [onClose, trigger]);
  return (
    <div className="popover settings-panel" id={id} ref={box} role="group" aria-labelledby={titleId}>
      <div className="popover-head">
        <h2 id={titleId} className="popover-title">{t('swap.settingsTitle')}</h2>
        <button type="button" className="icon-button" aria-label={t('wallet.close')} onClick={() => { onClose(); trigger.current?.focus(); }}>
          <CloseIcon />
        </button>
      </div>
      <p className="muted small">{t('swap.protection.help', { max: t('swap.percent', { x: percentText(svc.net.limits.protectionMaxBps) }) })}</p>
      <div className="segmented" role="radiogroup" aria-labelledby={titleId}>
        {presets.map((p) => (
          <label key={p} className="seg">
            <input type="radio" name="protection" checked={s.form.preset === p} onChange={() => c.setPreset(p)} />
            <span>{t('swap.percent', { x: percentText(p) })}</span>
          </label>
        ))}
        <label className="seg">
          <input type="radio" name="protection" checked={s.form.preset === null} onChange={() => c.setCustom(s.form.custom)} />
          <span>{t('swap.protection.custom')}</span>
        </label>
      </div>
      {s.form.preset === null && (
        <div className="custom-row">
          <input
            className="input" inputMode="decimal" autoComplete="off" aria-label={t('swap.protection.customLabel')}
            value={s.form.custom} onChange={(e) => c.setCustom(e.target.value)} placeholder="0.5"
          />
          <span className="custom-suffix" aria-hidden="true">%</span>
        </div>
      )}
      <div role="status" aria-live="polite" className="small">
        {s.protectionError && <p className={s.protectionError === 'empty' ? 'muted' : 'text-danger'}>{t('protection.invalid', limitVars(net))}</p>}
      </div>
      {s.form.from === 'PDEX' && s.form.kind === 'exactIn' && (
        <div className="advanced">
          <p className="advanced-title">{t('swap.advanced')}</p>
          <label className="check">
            <input type="checkbox" checked={!s.form.keepAlive} onChange={(e) => c.setKeepAlive(!e.target.checked)} />
            <span>{t('swap.keepMinToggle', limitVars(net))}</span>
          </label>
          {s.form.keepAlive
            ? <p className="muted small">{t('swap.keepMinOff', limitVars(net))}</p>
            : <p className="note note-warn" role="alert">{t('swap.keepMinWarn', limitVars(net))}</p>}
        </div>
      )}
    </div>
  );
}

function SwapForm({ svc, s, c, w, onOpenSettings }: {
  svc: AppServicesValue; s: SwapSnapshot; c: SwapController; w: WalletSnapshot | null; onOpenSettings: () => void;
}) {
  const net = svc.net;
  const from = s.form.from;
  const to: SwapAsset = from === 'PDEX' ? 'USDT' : 'PDEX';
  const exactIn = s.form.kind === 'exactIn';
  const payRef = useRef<HTMLInputElement>(null);
  const receiveRef = useRef<HTMLInputElement>(null);
  const menu = useWalletMenu();
  const phase = walletPhase(w);
  const q = s.quote;
  const impactLevel = q ? impactLevelOf(q.impactBps, net.limits) : null;
  const cta = swapCta({ wallet: phase, hasAccount: !!w?.selected, text: s.form.text, issues: s.preflight.issues, impactLevel });
  const fields = fieldTexts({ kind: s.form.kind, text: s.form.text, quote: q, decimalsIn: decimalsOf(net, from), decimalsOut: decimalsOf(net, to) });

  const issue = s.preflight.issues[0] ?? null;
  // The primary button already says "Connect wallet" and "Enter an amount".
  const text = issue && issue.code !== 'empty' && issue.code !== 'connect' ? issueText(net, issue) : null;
  const balanceOf = (a: SwapAsset): string => {
    if (!s.balances) return t('value.unknown');
    const v = a === 'PDEX' ? s.balances.native.free : s.balances.usdt.balance;
    return amountText(net, v, a, 'down');
  };
  // What the computed field's tag says: an estimate, updating, or honestly unknown.
  let estimateTag: string | null = null;
  if (s.amount.ok) {
    if (!q) estimateTag = s.quoteFailed ? t('value.none') : t('value.unknown');
    else if (s.quoteView === 'updating') estimateTag = t('value.updating');
    else estimateTag = t('swap.estimate');
  }
  const onInput = (field: Field) => (e: InputChange): void => {
    const next = switchForInput(field, s.form.kind);
    if (next) c.setKind(next);
    c.setText(e.target.value);
  };
  const onCta = (): void => {
    if (cta.action === 'connect' || cta.action === 'getWallet') menu.setOpen(true);
    else (exactIn ? payRef : receiveRef).current?.focus(); // The only other enabled, non-submit action.
  };
  const singleSource = s.crossCheck?.result === 'unavailable';

  return (
    <form className="swap-form" onSubmit={(e) => { e.preventDefault(); if (cta.action === 'review') c.openReview(); }} noValidate>
      <p id="swap-amount-hint" className="amount-hint small muted">{t('swap.amountHint')}</p>
      <div className="panels">
        <TokenPanel
          id="swap-pay" field="pay" label={t('swap.pay')} asset={from} svc={svc} inputRef={payRef}
          value={fields.pay} computed={fields.computed === 'pay'} tag={fields.computed === 'pay' ? estimateTag : null}
          updating={fields.computed === 'pay' && s.quoteView === 'updating'}
          balance={t('swap.balance', { amount: balanceOf(from) })} onChange={onInput('pay')}
          max={exactIn ? { disabled: s.preflight.max === null, onClick: () => c.useMax() } : null}
        />
        <div className="flip-wrap">
          <button type="button" className="flip" onClick={() => c.flip()} aria-label={t('swap.flip')}>
            <FlipIcon />
          </button>
        </div>
        <TokenPanel
          id="swap-receive" field="receive" label={t('swap.receive')} asset={to} svc={svc} inputRef={receiveRef}
          value={fields.receive} computed={fields.computed === 'receive'} tag={fields.computed === 'receive' ? estimateTag : null}
          updating={fields.computed === 'receive' && s.quoteView === 'updating'}
          balance={t('swap.balance', { amount: balanceOf(to) })} onChange={onInput('receive')} max={null}
        />
      </div>

      {q && <SwapDetails svc={svc} s={s} onOpenSettings={onOpenSettings} />}

      {singleSource && (
        <p className="info-chip">
          <InfoIcon />
          <span>{t('quote.singleSource.main')}</span>
        </p>
      )}

      {exactIn && s.account && s.balances && (
        <div id="swap-fee-note" className="muted small" role="status" aria-live="polite">
          {s.fee === 'failed' && (
            <p>
              {!(issue?.code === 'feeFailed' && text) && <>{t('preflight.feeFailed')}{' '}</>}
              <button type="button" className="link-button" onClick={() => c.retryFee()}>{t('swap.feeRetry')}</button>
            </p>
          )}
          {s.fee === null && s.pool === 'ok' && <p>{t('swap.feeWorking')}</p>}
        </div>
      )}

      <div id="swap-issue" role="status" aria-live="polite" className={issue?.severity === 'block' && text ? 'issue issue-block' : 'issue'}>
        {text && <p>{text.main}</p>}
        {text?.second && <p>{text.second}</p>}
        {s.notice && <p>{tKey(s.notice)}</p>}
      </div>

      <div className="cta-bar">
        <button
          type={cta.action === 'review' ? 'submit' : 'button'}
          className={cta.tone === 'danger' ? 'btn btn-cta btn-danger' : 'btn btn-cta'}
          disabled={cta.disabled}
          onClick={cta.action === 'review' ? undefined : onCta}
        >
          {t(cta.key, { asset: cta.asset ? symbolOf(net, cta.asset) : '' })}
        </button>
        {cta.key === 'swap.cta.impactHigh' && <p className="muted small center">{t('swap.cta.impactHighHint')}</p>}
        {phase === 'none' && cta.action === 'getWallet' && (
          <div className="muted small center">
            <p>{t('wallet.none')}</p>
            <p>{t('wallet.get')}</p>
          </div>
        )}
      </div>
    </form>
  );
}

function TokenPanel(p: {
  id: string; field: Field; label: string; asset: SwapAsset; svc: AppServicesValue; inputRef: RefObject<HTMLInputElement>;
  value: string; computed: boolean; tag: string | null; updating: boolean; balance: string;
  onChange: (e: InputChange) => void;
  max: { disabled: boolean; onClick: () => void } | null;
}) {
  const symbol = symbolOf(p.svc.net, p.asset);
  const tagId = `${p.id}-tag`;
  const balanceId = `${p.id}-balance`;
  return (
    <div className={p.computed ? 'token-panel is-computed' : 'token-panel'}>
      <div className="panel-top">
        <label htmlFor={p.id} className="panel-label">
          {p.label}
          <span className="sr-only">{` ${symbol}`}</span>
        </label>
        {p.tag && <span id={tagId} className="panel-tag">{p.tag}</span>}
      </div>
      <div className="panel-main">
        <input
          id={p.id} ref={p.inputRef} name={p.field} className={p.updating ? 'amount-input updating' : 'amount-input'}
          inputMode="decimal" autoComplete="off" spellCheck={false} placeholder="0.00"
          value={p.value} onChange={p.onChange}
          aria-describedby={p.tag ? `swap-amount-hint ${tagId} ${balanceId} swap-issue` : `swap-amount-hint ${balanceId} swap-issue`}
        />
        <span className="token-chip" aria-hidden="true">
          <TokenIcon asset={p.asset} size={32} />
          <span className="token-identity">
            <span>{symbol}</span>
            <span className="token-name">{t(p.asset === 'PDEX' ? 'swap.token.pdex' : p.svc.net.isTestnet ? 'swap.token.testUsdt' : 'swap.token.usdt')}</span>
          </span>
        </span>
      </div>
      <div className="panel-bottom">
        <span id={balanceId} className="panel-balance">{p.balance}</span>
        {p.max && (
          <button type="button" className="pill-button" onClick={p.max.onClick} disabled={p.max.disabled}>{t('swap.max')}</button>
        )}
      </div>
    </div>
  );
}

function SwapDetails({ svc, s, onOpenSettings }: { svc: AppServicesValue; s: SwapSnapshot; onOpenSettings: () => void }) {
  const net = svc.net;
  const q = s.quote!; // SwapForm renders details only while a quote exists.
  const from = s.form.from;
  const to: SwapAsset = from === 'PDEX' ? 'USDT' : 'PDEX';
  const rate = rateBase(q, decimalsOf(net, from));
  const updating = s.quoteView === 'updating';
  const rateText = rate === null ? t('value.unknown') : amountText(net, rate, to, 'down');
  const level = impactLevelOf(q.impactBps, net.limits);
  const x = percentText(q.impactBps);
  const impactText = level === 'confirm' ? t('swap.impactVeryHigh', { x }) : level === 'warn' ? t('swap.impactHigh', { x }) : t('swap.percent', { x });
  const fee = typeof s.fee === 'bigint' ? t('swap.networkFee', { fee: amountText(net, s.fee, 'PDEX', 'up') }) : t('value.unknown');
  const exactIn = s.form.kind === 'exactIn';
  return (
    <div className={s.quoteView === 'updating' ? 'quote-summary is-updating' : 'quote-summary'}>
      <dl className="kv quote-essentials" aria-busy={s.quoteView === 'updating'}>
        <div>
          <dt>{t(exactIn ? 'swap.minimumReceived' : 'swap.maximumSold')}</dt>
          <dd>{s.quoteView === 'updating' ? t('value.updating') : exactIn
            ? amountText(net, leastOutOf('exactIn', q, s.protectionBps), to, 'down')
            : amountText(net, spendOf('exactOut', q, s.protectionBps), from, 'up')}</dd>
        </div>
        <div><dt>{t('swap.networkFeeLabel')}</dt><dd>{updating ? t('value.updating') : fee}</dd></div>
      </dl>
      <details className="details-row">
        <summary>
          <span className="rate">{updating ? t('value.updating') : t('swap.rate', { from: symbolOf(net, from), rate: rateText })}</span>
          {!updating && level !== 'none' && <span className={`sev sev-${level}`}>{t('swap.priceChange')} {impactText}</span>}
          <ChevronIcon className="chev" />
        </summary>
        <dl className="kv">
          <div>
            <dt>{t('swap.priceChange')}</dt>
            <dd className={`sev sev-${level}`}>{updating ? t('value.updating') : impactText}</dd>
          </div>
          <div>
            <dt>{t('swap.protection')}</dt>
            <dd>
              <button type="button" className="link-button" onClick={onOpenSettings}>{t('swap.percent', { x: percentText(s.protectionBps) })}</button>
            </dd>
          </div>
          <div>
            <dt>{t('swap.poolFeeLabel')}</dt>
            <dd>{updating ? t('value.updating') : t('swap.poolFee', { ...limitVars(net), amount: amountText(net, q.lpFee, from, 'up') })}</dd>
          </div>
        </dl>
        <p className="muted small protection-explainer">{t('swap.protectionSummary')}</p>
      </details>
      <p className="muted small review-hint">{t('swap.reviewHint')}</p>
    </div>
  );
}
