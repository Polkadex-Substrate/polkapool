import { Component, lazy, Suspense, useReducer, useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type ChangeEvent, type ReactNode, type RefObject } from 'react';
import { t, tKey } from '../../copy/en.ts';
import { RetryLoadButton, ReloadPageButton, SessionLoadFailed, AppPartLoadFailed } from '../../ui/reload.tsx';
import { useAppServices, type AppServicesValue } from '../../ui/AppServices.tsx';
import { leastOutOf, spendOf, type SwapAsset } from '../../core/swap/preflight.ts';
import { impactLevelOf } from '../../core/swap/review.ts';
import { decimalsOf, pairBlocked, type RouteCheck, type SwapController, type SwapSnapshot } from './controller.ts';
import { amountText, issueText, limitVars, percentText, symbolOf } from './format.ts';
import { fieldTexts, rateBase, swapCta, switchForInput, type Field } from './view.ts';
import { ReviewSheet } from './ReviewSheet.tsx';
import { TxTracker } from './TxTracker.tsx';
import { useWalletMenu, useWalletSnapshot, walletPhase } from '../../ui/WalletMenu.tsx';
import { ChevronIcon, FlipIcon, GearIcon, InfoIcon } from '../../ui/icons.tsx';
import { ProtectionSettings } from '../../ui/ProtectionSettings.tsx';
import { TokenPanel } from '../../ui/TokenPanel.tsx';
import { wholeTokens } from '../../ui/wholeTokens.tsx';
import type { WalletSnapshot } from '../../wallets/walletController.ts';
import { TradeSupport } from '../../ui/TradeSupport.tsx';
import { loaders } from '../bridge/loaders.ts';
import { pairReasons, planPair } from '../bridge/tokenPair.ts';
import type { RouteKind } from '../bridge/route.ts';
import type { BridgeProps } from '../bridge/BridgeSwap.tsx';
import type { MoveController } from '../bridge/controller.ts';
import { Link } from 'react-router-dom';
import { useFocusTrackerAfterReview } from '../../ui/focusHooks.ts';
import { noSub } from '../../ui/noSub.ts';
import { connectionCopy } from '../../ui/connectionCopy.ts';

type InputChange = ChangeEvent<HTMLInputElement>;

type SwapMode = 'local' | 'across' | RouteKind;
// A disconnected session cannot tell us whether the runtime has the fee settings.
const moveUnavailable = {
  connecting: 'move.connecting',
  reconnecting: 'move.offline',
  offline: 'move.offline',
  'wrong-network': 'move.wrongChain',
  connected: 'move.upgradeNote',
} as const;
const noMove = () => null;
const localPdex = { network: 'local', asset: 'PDEX' } as const;
const remoteUsdt = { network: 'remote', asset: 'USDT' } as const;

// The two guided journeys are reversals. The pairs checked at activation
// are the ones each choice names in its line (#520).
const guidedPairs = [
  { route: 'buy', from: remoteUsdt, to: localPdex },
  { route: 'sell', from: localPdex, to: remoteUsdt },
] as const;

const guidedCopy = {
  buy: { name: 'route.buyName', line: 'route.buyLine' },
  sell: { name: 'route.sellName', line: 'route.sellLine' },
} as const;

function guidedChoice(svc: AppServicesValue, pair: typeof guidedPairs[number]) {
  const gates = { ...svc.moveGate, swap: svc.net.features.swap && svc.capabilities?.swap.ok === true && svc.statusAllows() };
  return planPair(pair.from, pair.to, gates);
}

export function SwapPage() {
  const svc = useAppServices();
  const [chosen, setMode] = useState<SwapMode>('local');
  const noteId = useId();
  // Moves need the live runtime's fee settings, not just a configured bridge:
  // without them every review would fail late, so the tab and the routes stay closed.
  const capable = !!svc?.session?.bridge?.ready();
  const showMoveReason = !!svc?.session && !capable;
  const move = svc?.move;
  const state = useSyncExternalStore(move?.subscribe ?? noSub, move?.getSnapshot ?? noMove, noMove);
  const requested = chosen === 'across' || chosen === 'local' ? null : chosen;
  const retained = state?.workspace.route ?? 'across';
  // Recovery can arrive with the lazy controller after a preset was clicked.
  // Keep the actual journey selected even after the pending request settles.
  const mode: SwapMode = !capable || chosen === 'local' ? 'local'
    : move && !move.canChooseRoute(requested) ? retained : chosen;
  useEffect(() => { if (mode !== 'local' && mode !== chosen) setMode(mode); }, [mode, chosen]);
  const heldId = useId();
  const describedBy = showMoveReason ? noteId : undefined;
  const [, refreshChoices] = useReducer((revision: number) => revision + 1, 0);
  const bridge = svc?.net.bridge;
  const choices = svc && bridge ? guidedPairs.map(pair => {
    const { route } = pair;
    const [local, remote] = pair.from.network === 'local' ? [pair.from, pair.to] : [pair.to, pair.from];
    const names = { local: symbolOf(svc.net, local.asset), remote: symbolOf(svc.net, remote.asset), network: svc.net.label, chain: bridge.chainName };
    const plan = guidedChoice(svc, pair);
    const held = !!move && !move.canChooseRoute(route);
    const reason = 'blocked' in plan ? plan.blocked : null;
    const choose = () => {
      // A signed switch can close between rendering and keyboard activation.
      const current = guidedChoice(svc, pair);
      if ('blocked' in current || (move && !move.canChooseRoute(route))) refreshChoices();
      else setMode(route);
    };
    // Without approvals every route is closed, whatever the pair itself says.
    const closed = svc.capabilities?.signing.ok !== true ? 'move.noSigning' as const : reason && pairReasons[reason];
    return { route, name: t(guidedCopy[route].name, names), line: t(guidedCopy[route].line, names), held, reason, closed, choose };
  }) : [];
  // FR-W2: the Move screen, its controller and the Ethereum code load only when this screen is opened.
  const loadMove = svc?.loadMove;
  useEffect(() => { if (mode !== 'local') loadMove?.(); }, [mode, loadMove]);
  const routeHeld = capable && choices.some(choice => choice.held);
  // A choice can detect expiry before the next status notification.
  const checkPause = () => !!svc?.swap && !svc.statusAllows();
  const swapPaused = useSyncExternalStore(svc?.swap?.subscribe ?? noSub, checkPause, checkPause);
  const routePaused = capable && choices.some(choice => choice.reason);
  return (
    <div className="trade-workspace swap-workspace">
      {svc?.net.bridge && <div className="move-tabs" role="group" aria-label={t('move.mode')}>
        <button type="button" className="btn btn-secondary" aria-pressed={mode === 'local'} onClick={() => setMode('local')}>{t('move.local')}</button>
        <button type="button" className="btn btn-secondary" aria-pressed={mode === 'across'} disabled={!capable} aria-describedby={describedBy} onClick={() => setMode('across')}>{t('move.across')}</button>
        {showMoveReason && <p id={noteId} className="muted small">
          {t(moveUnavailable[svc.conn], { network: svc.net.label })}
        </p>}
      </div>}
      {/* FR-R1: the PRD's named routes run the staged journey with one tracker. */}
      {choices.length > 0 && <details className="guided-routes">
        <summary>{t('route.group')}<ChevronIcon className="chev" /></summary>
        <fieldset aria-describedby={routeHeld ? undefined : `${noteId}-hint`}>
          <legend>{t('route.choose')}</legend>
          <p className="muted small" id={routeHeld ? heldId : `${noteId}-hint`}>{t(routeHeld ? 'route.current' : 'route.linked')}</p>
          <div className="route-entries">
            {choices.map(({ route, name, line, held, closed, choose }) => {
              const id = `${noteId}-${route}`;
              const why = !capable ? describedBy : held ? heldId : closed ? `${id}-closed` : undefined;
              return <label key={route}>
                <input type="radio" name={`${noteId}-route`} value={route} checked={mode === route} disabled={!capable || held || !!closed}
                  aria-labelledby={`${id}-name`} aria-describedby={why ? `${id}-line ${why}` : `${id}-line`} onChange={choose} />
                <span>
                  <strong id={`${id}-name`}>{name}</strong>
                  <span className="muted small" id={`${id}-line`}>{line}</span>
                  {/* In the choice itself: a control that is off cannot take focus to read it out. */}
                  {capable && !held && closed && <span className="muted small" id={`${id}-closed`}>{t('route.closed')} {t(closed)}</span>}
                </span>
              </label>;
            })}
          </div>
        </fieldset>
      </details>}
      {(routePaused || (mode === 'local' && swapPaused)) && <p className="muted small"><Link to="/status">{t('move.statusLink')}</Link></p>}
      {mode !== 'local' ? <MoveScreen svc={svc} route={mode === 'across' ? null : mode} localSwap={routeAllows => <SwapContent svc={svc} headingLevel={2} routeAllows={routeAllows} />} onLocal={() => setMode('local')} /> : <SwapContent svc={svc} />}
      {!routePaused && mode !== 'local' && svc?.move && <MoveStatusLink move={svc.move} route={mode !== 'across'} />}
      {(mode === 'buy' || mode === 'sell') && <TradeSupport />}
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
    return <section className="card"><h1 className="card-title">{t('move.title')}</h1><p className="issue issue-block" role="alert">{t('move.loadFailed')}</p><div className="row"><RetryLoadButton onRetry={this.retry} /><ReloadPageButton /></div></section>;
  }
}

/** The Move and route screen, fetched when first opened (FR-W2). */
/**
 * The Move screen is created once per page load, so switching between the two modes shows it at once with no
 * loading card (UI-24). It is replaced only when Try again is pressed after a failed fetch.
 */
const makeMoveScreen = () => lazy(async () => ({ default: (await loaders.screen()).BridgeSwap }));
let MoveScreenView = makeMoveScreen();
/** Starts a fresh fetch of the Move screen: Try again uses it; a test uses it to start from a page that never loaded it. */
export function replaceMoveScreen(): void { MoveScreenView = makeMoveScreen(); }

/** The Move and route screen, fetched when first opened (FR-W2). */
function MoveScreen(props: BridgeProps) {
  const [, setAttempt] = useState(0);
  const Screen = MoveScreenView;
  return <ChunkBoundary onRetry={() => { replaceMoveScreen(); setAttempt((n) => n + 1); }}>
    <Suspense fallback={<section className="card"><h1 className="card-title">{t('move.title')}</h1><p role="status">{t('move.loading')}</p></section>}>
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

/** `headingLevel` is 2 when the card sits under the Move card of a staged route, so a page has one h1 (UI-24). */
function SwapContent({ svc, headingLevel = 1, routeAllows = null }: { svc: AppServicesValue | null; headingLevel?: 1 | 2; routeAllows?: RouteCheck }) {
  if (svc?.sessionLoadFailed && !svc.session) return <SessionLoadFailed title={t('nav.swap')} onRetry={svc.retryConnection} />;
  if (svc?.hashLoadFailed && !svc.hash) return <AppPartLoadFailed title={t('nav.swap')} onRetry={svc.retryHash} />;
  if (!svc || !svc.swap) {
    const key = connectionCopy(svc?.conn).card;
    return (
      <section className="card swap-card" aria-labelledby="swap-title">
        <div className="card-head">
          <div>
            <CardTitle id="swap-title" level={headingLevel}>{t('nav.swap')}</CardTitle>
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
  return <SwapScreen svc={svc} routeAllows={routeAllows} controller={svc.swap} headingLevel={headingLevel} />;
}

function SwapScreen({ svc, controller, headingLevel, routeAllows }: { routeAllows: RouteCheck; svc: AppServicesValue; controller: SwapController; headingLevel: 1 | 2 }) {
  const s = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const w = useWalletSnapshot(svc.wallet);
  const selected = w?.selected ?? null;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const gear = useRef<HTMLButtonElement>(null);
  const settingsId = useId();
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  // Settings never come back by themselves: a review or a tracker closes them (without moving focus) and only
  // the Settings button or the price protection link opens them (UI-25).
  useEffect(() => { if (s.review || s.tx) setSettingsOpen(false); }, [s.review, s.tx]);
  useEffect(() => () => controller.cancelQueuedReview(), [controller]);
  useFocusTrackerAfterReview(!!s.review, !!s.tx);
  return (
    <section className="card swap-card" aria-labelledby="swap-title">
      <div className="card-head">
        <div>
          <CardTitle id="swap-title" level={headingLevel}>{t('nav.swap')}</CardTitle>
        </div>
        {!s.tx && (
          <div className="settings-anchor">
            <button
              type="button" ref={gear} className="btn btn-ghost btn-sm settings-button" aria-label={t('swap.settings')}
              aria-expanded={settingsOpen} aria-controls={settingsOpen ? settingsId : undefined} onClick={() => setSettingsOpen(!settingsOpen)}
            >
              <GearIcon />
              <span>{t('swap.settingsLabel')}</span>
            </button>
            {settingsOpen && (
              <SwapSettings id={settingsId} svc={svc} s={s} c={controller} trigger={gear} onClose={closeSettings} />
            )}
          </div>
        )}
      </div>
      {s.tx
        ? <TxTracker svc={svc} snap={s} onAgain={() => controller.resetTx()} {...(headingLevel === 2 ? { titleLevel: 3 as const } : {})} />
        : <SwapForm svc={svc} routeAllows={routeAllows} s={s} c={controller} w={w} settingsOpen={settingsOpen} onOpenSettings={() => setSettingsOpen(true)} />}
      {s.review && !s.tx && <ReviewSheet svc={svc} s={s} c={controller} account={selected} />}
    </section>
  );
}

function SwapSettings({ id, svc, s, c, trigger, onClose }: {
  id: string; svc: AppServicesValue; s: SwapSnapshot; c: SwapController; trigger: RefObject<HTMLButtonElement>; onClose: () => void;
}) {
  const net = svc.net;
  return (
    <ProtectionSettings
      id={id} net={net} help={t('swap.protection.help', { max: t('swap.percent', { x: percentText(net.limits.protectionMaxBps) }) })} groupName="protection"
      preset={s.form.preset} custom={s.form.custom} error={s.protectionError} onPreset={(p) => c.setPreset(p)} onCustom={(x) => c.setCustom(x)}
      trigger={trigger} onClose={onClose}
    >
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
    </ProtectionSettings>
  );
}

/** The card title: h1 on a page, h2 when the card sits under another card (UI-24). */
function CardTitle({ id, level, children }: { id: string; level: 1 | 2; children: ReactNode }) {
  return level === 1 ? <h1 id={id} className="card-title">{children}</h1> : <h2 id={id} className="card-title" tabIndex={-1}>{children}</h2>;
}

function SwapForm({ svc, s, c, w, settingsOpen, onOpenSettings, routeAllows }: {
  routeAllows: RouteCheck;
  svc: AppServicesValue; s: SwapSnapshot; c: SwapController; w: WalletSnapshot | null; settingsOpen: boolean; onOpenSettings: () => void;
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
  // It stays while the price of the same trade is read again: the button stays too, so nothing jumps.
  const warned = impactLevel !== null && impactLevel !== 'none';
  const cta = swapCta({ wallet: phase, hasAccount: !!w?.selected, text: s.form.text, amountValid: s.amount.ok, issues: s.reviewWait ? [] : s.preflight.issues, impactLevel });
  const fields = fieldTexts({ kind: s.form.kind, text: s.form.text, quote: q, decimalsIn: decimalsOf(net, from), decimalsOut: decimalsOf(net, to) });

  const issue = s.preflight.issues[0] ?? null;
  // A missing amount gets a visible instruction associated with the disabled action.
  // While the settings panel is open its own line carries the protection error: the card does not repeat it (O3).
  const text = issue && issue.code !== 'empty' && issue.code !== 'connect' && !(settingsOpen && issue.code === 'protection') ? issueText(net, issue) : null;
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
  // A staged swap belongs to its journey. Only the standalone form offers local selectors.
  const localPicker = !routeAllows && !!net.assets.USDT;
  const blocked = !routeAllows && pairBlocked(s.preflight);
  const pair = {
    disabled: blocked || !!s.review,
    describedBy: blocked ? 'swap-issue' : 'swap-linked',
    choose: (asset: SwapAsset) => c.selectLocal(asset),
  };
  const empty = cta.key === 'nav.swap' && !s.form.text.trim();
  const instructions = <>
    <p id="swap-amount-hint" className="amount-hint small muted">{t('swap.amountHint')}</p>
    {s.crossCheck?.result === 'unavailable' && <p className="info-chip">
      <InfoIcon /><span>{t('quote.singleSource.main')}</span>
    </p>}
  </>;

  return (
    <form className="swap-form" onSubmit={(e) => { e.preventDefault(); if (cta.action === 'review') c.openReview(routeAllows); }} noValidate>
      {localPicker && <span className="sr-only" id="swap-linked">{t('move.linked')}</span>}
      <div className="panels">
        <TokenPanel
          picker={localPicker ? { ...pair, side: 'from' } : null}
          id="swap-pay" name="pay" label={t('swap.pay')} asset={from} net={net} inputRef={payRef} issueId="swap-issue" hintId="swap-amount-hint"
          value={fields.pay} computed={fields.computed === 'pay'} tag={fields.computed === 'pay' ? estimateTag : null}
          updating={fields.computed === 'pay' && s.quoteView === 'updating'}
          balance={s.account ? t('swap.balance', { amount: balanceOf(from) }) : null} onChange={onInput('pay')}
          max={exactIn ? { disabled: s.preflight.max === null, onClick: () => c.useMax() } : null}
        />
        <div className="flip-wrap">
          <button type="button" className="flip" aria-disabled={pair.disabled || undefined} aria-describedby={blocked ? 'swap-issue' : undefined}
            onClick={() => {
              if (pair.disabled) return;
              if (routeAllows) c.flip();
              else c.selectLocal(to);
            }} aria-label={t('swap.flip')}>
            <FlipIcon />
          </button>
        </div>
        <TokenPanel
          picker={localPicker ? { ...pair, side: 'to' } : null}
          id="swap-receive" name="receive" label={t('swap.receive')} asset={to} net={net} inputRef={receiveRef} issueId="swap-issue" hintId="swap-amount-hint"
          value={fields.receive} computed={fields.computed === 'receive'} tag={fields.computed === 'receive' ? estimateTag : null}
          updating={fields.computed === 'receive' && s.quoteView === 'updating'}
          balance={s.account ? t('swap.balance', { amount: balanceOf(to) }) : null} onChange={onInput('receive')} max={null}
        />
      </div>

      {q ? <SwapDetails svc={svc} s={s} onOpenSettings={onOpenSettings} instructions={instructions} /> :
        <details className="details-row">
          <summary>{t('swap.details')}<ChevronIcon className="chev" /></summary>
          {instructions}
        </details>}

      {exactIn && s.account && s.balances && <>
        <div id="swap-fee-note" className="muted small" role="status" aria-live="polite">
          {s.fee === 'failed' && <p className="text-danger">{!(issue?.code === 'feeFailed' && text) && t('preflight.feeFailed')}</p>}
          {s.fee === null && s.pool === 'ok' && issue?.code !== 'feeEstimating' && <p className="text-warning">{t('swap.feeWorking')}</p>}
        </div>
        {s.fee === 'failed' && <p className="muted small"><button type="button" className="link-button" onClick={() => c.retryFee()}>{t('swap.feeRetry')}</button></p>}
      </>}

      <div id="swap-issue" role="status" aria-live="polite" className={issue?.severity === 'block' && text ? 'issue issue-block' : 'issue'}>
        {text && <p className={issue?.code === 'feeEstimating' ? 'text-warning' : undefined}>{text.main}</p>}
        {s.reviewWait === 'checking' && <p>{t('review.checkingPrice')}</p>}
        {text?.second && <p>{text.second}</p>}
        {net.id === 'polkadex-testnet' && w?.env.nova && (w.selected?.source === 'polkadot-js' || w.selected?.source === 'nova') &&
          <p className="text-warning">{t('swap.novaTestnet')}</p>}
        {s.notice && <p>{tKey(s.notice)}</p>}
      </div>

      {/* Said before the button and before a wallet is connected, never only inside the details row. */}
      {warned && <div id="swap-impact" aria-busy={s.quoteView === 'updating'} className="impact">
        <p className="warn">{t('swap.impactWarn', { x: percentText(q!.impactBps) })}</p>
      </div>}

      <div className="cta-bar">
        <button
          type={cta.action === 'review' ? 'submit' : 'button'}
          className={cta.tone === 'danger' ? 'btn btn-cta btn-danger' : 'btn btn-cta'}
          disabled={cta.disabled} aria-disabled={s.reviewWait === 'checking' || undefined}
          aria-describedby={empty ? 'swap-next-step' : [text && 'swap-issue', warned && 'swap-impact'].filter(Boolean).join(' ') || undefined}
          onClick={cta.action === 'connect' ? e => menu.setOpen(true, e.currentTarget, () => c.routeReady(routeAllows)) : undefined}
        >
          {s.reviewWait === 'checking' ? t('review.checkingPrice') : t(cta.key, { asset: cta.asset ? symbolOf(net, cta.asset) : '' })}
        </button>
        {cta.key === 'swap.cta.impactHigh' && <p className="muted small center">{t('swap.cta.impactHighHint')}</p>}
        {empty && <p className="muted small center" id="swap-next-step">{t('swap.cta.enterAmount')}</p>}
      </div>
    </form>
  );
}

function SwapDetails({ svc, s, onOpenSettings, instructions }: { svc: AppServicesValue; s: SwapSnapshot; onOpenSettings: () => void; instructions: ReactNode }) {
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
          <dd>{s.quoteView === 'updating' ? t('value.updating') : wholeTokens(exactIn
            ? amountText(net, leastOutOf('exactIn', q, s.protectionBps), to, 'down')
            : amountText(net, spendOf('exactOut', q, s.protectionBps), from, 'up'))}</dd>
        </div>
        <div><dt>{t('swap.networkFeeLabel')}</dt><dd>{updating ? t('value.updating') : wholeTokens(fee)}</dd></div>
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
            <dd>{updating ? t('value.updating') : wholeTokens(t('swap.poolFee', { ...limitVars(net), amount: amountText(net, q.lpFee, from, 'up') }))}</dd>
          </div>
        </dl>
        {instructions}
        <p className="muted small protection-explainer">{t('swap.protectionSummary')}</p>
      </details>
      <p className="muted small review-hint">{t('swap.reviewHint')}</p>
    </div>
  );
}
