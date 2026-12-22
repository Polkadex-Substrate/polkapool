import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type ChangeEvent, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { useFocusTrackerAfterReview } from '../../ui/focusHooks.ts';
import { SessionLoadFailed, AppPartLoadFailed } from '../../ui/reload.tsx';
import { t, tKey } from '../../copy/en.ts';
import type { PolkadexNetworkConfig } from '../../config/networks.ts';
import { useAppServices, type AppServicesValue } from '../../ui/AppServices.tsx';
import { poolPrices } from '../../core/pool/position.ts';
import { depthView } from '../../core/pool/depth.ts';
import { shareAfterBps, type PoolSide } from '../../core/pool/plan.ts';
import { amountText, issueText, limitVars, percentText, symbolOf } from '../swap/format.ts';
import { useWalletMenu, useWalletSnapshot, walletPhase } from '../../ui/WalletMenu.tsx';
import { ChevronIcon, GearIcon, InfoIcon, TokenIcon } from '../../ui/icons.tsx';
import { ProtectionSettings } from '../../ui/ProtectionSettings.tsx';
import { TokenPanel } from '../../ui/TokenPanel.tsx';
import { reviewFigures } from '../../ui/wholeTokens.tsx';
import type { WalletSnapshot } from '../../wallets/walletController.ts';
import type { PoolController, PoolSnapshot } from './controller.ts';
import { depositShareText } from './format.ts';
import { addFieldTexts, poolCta, REMOVE_PERCENTS, sharesOf, type PoolTab } from './view.ts';
import { PoolReviewSheet } from './PoolReviewSheet.tsx';
import { PoolTxTracker } from './PoolTxTracker.tsx';
import { connectionCopy } from '../../ui/connectionCopy.ts';

type InputChange = ChangeEvent<HTMLInputElement>;

/**
 * The Pool screen (PRD J4, J5, FR-P1, FR-P2; LLD 3.7, M3): the PDEX/USDT
 * pool card (reserves, price both ways, total pool shares, the pool fee), the
 * connected wallet's position, and Add / Withdraw with the same review sheet,
 * tracker and Activity as the swap. Every figure comes from one read of the
 * chain at the current head; nothing shows as zero while it is unknown.
 */
export function PoolPage() {
  const svc = useAppServices();
  return (
    <div className="trade-workspace pool-workspace">
      <PoolContent svc={svc} />
    </div>
  );
}

function PoolContent({ svc }: { svc: AppServicesValue | null }) {
  if (svc?.sessionLoadFailed && !svc.session) return <SessionLoadFailed title={t('nav.pool')} onRetry={svc.retryConnection} />;
  if (svc?.hashLoadFailed && !svc.hash) return <AppPartLoadFailed title={t('nav.pool')} onRetry={svc.retryHash} />;
  if (!svc || !svc.pool) {
    const key = connectionCopy(svc?.conn).card;
    return (
      <section className="card swap-card pool-card" aria-labelledby="pool-title">
        <div className="card-head">
          <div>
            <h1 id="pool-title" className="card-title">{t('nav.pool')}</h1>
          </div>
        </div>
        <p className="muted small">{t('pool.subtitle')}</p>
        <div className="skeleton-panel" aria-hidden="true" />
        <p className="conn-line" role="status" aria-live="polite">
          <span className="live-dot" aria-hidden="true" />
          {tKey(key)}
        </p>
      </section>
    );
  }
  return <PoolScreen svc={svc} controller={svc.pool} />;
}

function PoolScreen({ svc, controller }: { svc: AppServicesValue; controller: PoolController }) {
  const s = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  // Reads on every head only while this page is on screen.
  useEffect(() => {
    controller.setActive(true);
    return () => controller.setActive(false);
  }, [controller]);
  const w = useWalletSnapshot(svc.wallet);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const gear = useRef<HTMLButtonElement>(null);
  const settingsId = useId();
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  // Settings never come back by themselves: a review or a tracker closes them (UI-25).
  useEffect(() => { if (s.review || s.tx) setSettingsOpen(false); }, [s.review, s.tx]);
  useFocusTrackerAfterReview(!!s.review, !!s.tx);
  return (
    <section className="card swap-card pool-card" aria-labelledby="pool-title">
      <div className="card-head">
        <div>
          <h1 id="pool-title" className="card-title">{t('nav.pool')}</h1>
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
            {settingsOpen && <PoolSettings id={settingsId} svc={svc} s={s} c={controller} trigger={gear} onClose={closeSettings} />}
          </div>
        )}
      </div>
      <div className="pool-pair">
        <span className="pair-icons" aria-hidden="true"><TokenIcon asset="PDEX" size={32} /><TokenIcon asset="USDT" size={32} className="pair-second" /></span>
        <p>{t('pool.subtitle')}</p>
      </div>
      {s.tx
        ? <>
            <PoolTxTracker svc={svc} snap={s} onAgain={() => controller.resetTx()} />
            <Position svc={svc} s={s} />
          </>
        : <>
            {s.account && <Position svc={svc} s={s} />}
            <PoolForms svc={svc} s={s} c={controller} w={w} settingsOpen={settingsOpen} />
          </>}
      <details className="details-row pool-overview">
        <summary><span>{t('pool.overview')}</span><ChevronIcon className="chev" /></summary>
        <PoolStats svc={svc} s={s} />
      </details>
      {s.review && !s.tx && <PoolReviewSheet svc={svc} s={s} c={controller} account={w?.selected ?? null} />}
    </section>
  );
}

function PoolStats({ svc, s }: { svc: AppServicesValue; s: PoolSnapshot }) {
  const net = svc.net;
  const st = s.state;
  const unknown = t('value.unknown');
  const prices = st ? poolPrices(st, { PDEX: net.assets.PDEX.decimals, USDT: net.assets.USDT?.decimals ?? 0 }) : null;
  return (
    <>
      <dl className="kv pool-stats">
        <div>
          <dt>{t('pool.reserves')}</dt>
          <dd>{st ? reviewFigures(t('pool.both', { pdex: amountText(net, st.reservePdex, 'PDEX', 'down'), usdt: amountText(net, st.reserveUsdt, 'USDT', 'down') })) : unknown}</dd>
        </div>
        <div>
          <dt>{t('pool.price')}</dt>
          <dd>
            {prices ? reviewFigures(t('swap.rate', { from: symbolOf(net, 'PDEX'), rate: amountText(net, prices.usdtPerPdex, 'USDT', 'down') })) : unknown}
            {prices && <span className="dd-note">{reviewFigures(t('swap.rate', { from: symbolOf(net, 'USDT'), rate: amountText(net, prices.pdexPerUsdt, 'PDEX', 'down') }))}</span>}
          </dd>
        </div>
      </dl>
      {!s.account && !s.tx && <Position svc={svc} s={s} />}
      {!s.account && s.crossCheck?.result === 'unavailable' && <SourceNote />}
      <details className="details-row pool-extra">
        <summary>{t('pool.more')}<ChevronIcon className="chev" /></summary>
        <p><strong>{t('pool.risk.title')}</strong> {t('pool.risk.body')}</p>
        <dl className="kv pool-stats">
          <div>
            <dt>{t('pool.totalShares')}</dt>
            <dd>{st ? reviewFigures(sharesOf(st.lpSupply)) : unknown}</dd>
          </div>
          <div className="pool-depth">
            <dt>{t('pool.depth.label')}</dt>
            <dd><DepthLines net={net} s={s} /></dd>
          </div>
          <div>
            <dt>{t('pool.feeLabel')}</dt>
            <dd>{t('pool.feeValue', limitVars(net))}</dd>
          </div>
        </dl>
      </details>
    </>
  );
}

function DepthLines({ net, s }: { net: Readonly<PolkadexNetworkConfig>; s: PoolSnapshot }) {
  const v = depthView({ pool: s.pool, state: s.state, headKnown: s.head !== null });
  if (v.kind === 'loading') return <>{t('pool.depth.loading')}</>;
  if (v.kind === 'unknown') return <>{t('value.unknown')}</>;
  if (v.kind === 'none') return <>{t('value.none')}</>;
  return (
    <>
      <p>{t('pool.depth.note')}</p>
      <ul className="plain-list">
        {v.rows.map((r) => (
          <li key={r.bps}>
            <span>{reviewFigures(amountText(net, r.amountPdex, 'PDEX', 'down'))}</span>{' '}
            <span>{t('pool.depth.line', { x: t('swap.percent', { x: percentText(r.bps) }) })}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function Position({ svc, s }: { svc: AppServicesValue; s: PoolSnapshot }) {
  const net = svc.net;
  const p = s.position;
  let body;
  if (!s.account) body = <p className="muted small">{t('pool.position.connect')}</p>;
  else if (!p) {
    const key = s.pool === 'empty' ? 'pool.empty.main' : s.pool === 'none' ? 'pool.none.main' : 'value.unknown';
    body = <p className="muted small">{t(key)}</p>;
  } else if (p.shares === 0n) body = <p className="muted small">{t('pool.position.none')}</p>;
  else {
    body = (
      <dl className="kv">
        <div><dt>{t('pool.yourShares')}</dt><dd>{reviewFigures(sharesOf(p.shares))}</dd></div>
        <div><dt>{t('pool.yourShare')}</dt><dd>{p.tiny ? t('pool.shareTiny') : t('swap.percent', { x: percentText(p.shareBps) })}</dd></div>
        <div>
          <dt>{t('pool.yourValue')}</dt>
          <dd>
            {reviewFigures(t('pool.both', { pdex: amountText(net, p.pdex, 'PDEX', 'down'), usdt: amountText(net, p.usdt, 'USDT', 'down') }))}
            <span className="dd-note">{t('pool.yourValueNote')}</span>
          </dd>
        </div>
      </dl>
    );
  }
  return (
    <section className="pool-position" aria-labelledby="pool-position-title">
      <h2 id="pool-position-title" className="section-title">{t('pool.position.title')}</h2>
      {body}
    </section>
  );
}

function PoolForms({ svc, s, c, w, settingsOpen }: { svc: AppServicesValue; s: PoolSnapshot; c: PoolController; w: WalletSnapshot | null; settingsOpen: boolean }) {
  const tab = s.form.tab;
  const groupId = useId();
  return (
    <div className="pool-forms">
      <div className="segmented pool-tabs" role="radiogroup" aria-label={t('pool.tabs')} id={groupId}>
        {(['add', 'remove'] as const).map((k: PoolTab) => (
          <label key={k} className="seg">
            <input type="radio" name="pool-tab" checked={tab === k} onChange={() => c.setTab(k)} />
            <span>{t(k === 'add' ? 'pool.tab.add' : 'pool.tab.remove')}</span>
          </label>
        ))}
      </div>
      {tab === 'add' && <Link className="link pool-shares-link" to="/help?topic=pool-shares">{t('pool.sharesLink')}</Link>}
      {tab === 'add' ? <AddForm svc={svc} s={s} c={c} w={w} settingsOpen={settingsOpen} /> : <RemoveForm svc={svc} s={s} c={c} w={w} settingsOpen={settingsOpen} />}
    </div>
  );
}

function SourceNote() {
  return <p className="info-chip"><InfoIcon /><span>{t('quote.singleSource.main')}</span></p>;
}

function hasEntry(form: PoolSnapshot['form']) {
  return form.tab === 'add' ? !!form.text.trim() : form.percent !== null || !!form.sharesText.trim();
}

function cardView(s: PoolSnapshot, w: WalletSnapshot | null) {
  const form = s.form;
  const issues = form.tab === 'add' ? s.add.issues : s.remove.issues;
  const hasAmount = hasEntry(form);
  const cta = poolCta({ tab: form.tab, wallet: walletPhase(w), hasAccount: !!w?.selected, hasAmount, issues: s.reviewWait ? [] : issues });
  return { cta, issues };
}

function IssueAndCta({ svc, s, c, view, settingsOpen }: {
  svc: AppServicesValue; s: PoolSnapshot; c: PoolController; view: CtaView; settingsOpen: boolean;
}) {
  const net = svc.net;
  const menu = useWalletMenu();
  const { cta, issues } = view;
  const issue = issues[0] ?? null;
  const text = issue && issue.code !== 'empty' && issue.code !== 'connect' && !(settingsOpen && issue.code === 'protection') ? issueText(net, issue) : null;
  const amountLimit = issue && ['tooSmall', 'notEnough', 'moreThanHeld', 'removeTooSmall', 'reserveLeft'].includes(issue.code);
  const empty = cta.key === 'pool.cta.add' || cta.key === 'pool.tab.remove';
  return (
    <>
      {s.account && s.crossCheck?.result === 'unavailable' && <SourceNote />}
      <div id="pool-issue" role="status" aria-live="polite" className={issue?.severity === 'block' && text ? 'issue issue-block' : 'issue'}>
        {text && <p>{amountLimit ? reviewFigures(text.main) : text.main}</p>}
        {empty && issue?.code === 'empty' &&
          <p>{t(s.form.tab === 'add' ? 'pool.enterAmount' : 'pool.cta.chooseAmount')}</p>}
        {s.reviewWait === 'checking' && <p>{t('review.checkingPrice')}</p>}
        {text?.second && <p>{amountLimit ? reviewFigures(text.second) : text.second}</p>}
        {s.notice && <p>{tKey(s.notice)}</p>}
      </div>
      {issue?.code === 'feeFailed' && <p className="muted small"><button type="button" className="link-button" onClick={() => c.retryFee()}>{t('swap.feeRetry')}</button></p>}
      <div className="cta-bar">
        <button type={cta.action === 'review' ? 'submit' : 'button'} className="btn btn-cta" disabled={cta.disabled} aria-disabled={s.reviewWait === 'checking' || undefined} aria-describedby="pool-issue"
          onClick={cta.action === 'connect' ? e => menu.setOpen(true, e.currentTarget, () => c.walletStepReady(s.form.tab)) : undefined}>
          {s.reviewWait === 'checking' ? t('review.checkingPrice') : t(cta.key, { asset: cta.asset ? symbolOf(net, cta.asset) : '' })}
        </button>
      </div>
    </>
  );
}

type CtaView = ReturnType<typeof cardView>;

/** Enter in a field does what the primary does, only when it opens an enabled review (UI-22 5.2). */
const submitReview = (c: PoolController, view: CtaView) => (e: { preventDefault(): void }): void => {
  e.preventDefault();
  if (view.cta.action === 'review' && !view.cta.disabled) c.openReview();
};

function AddForm({ svc, s, c, w, settingsOpen }: { svc: AppServicesValue; s: PoolSnapshot; c: PoolController; w: WalletSnapshot | null; settingsOpen: boolean }) {
  const net = svc.net;
  const view = cardView(s, w);
  const pdexRef = useRef<HTMLInputElement>(null);
  const usdtRef = useRef<HTMLInputElement>(null);
  const decimals = { PDEX: net.assets.PDEX.decimals, USDT: net.assets.USDT?.decimals ?? 0 };
  const fields = addFieldTexts({ side: s.form.side, text: s.form.text, plan: s.add.plan, decimals });
  const plan = s.add.plan;
  const balanceOf = (a: PoolSide): string => {
    if (!s.balances) return t('value.unknown');
    return amountText(net, a === 'PDEX' ? s.balances.native.free : s.balances.usdt.balance, a, 'down');
  };
  const tag = (a: PoolSide): string | null => {
    if (fields.computed !== a || s.form.text.trim() === '') return null;
    if (!plan) return t('value.unknown');
    return s.fresh ? t('pool.add.linked') : t('value.updating');
  };
  const onInput = (a: PoolSide) => (e: InputChange): void => c.setAddText(a, e.target.value);
  const shareAfter = plan && s.state ? shareAfterBps(s.held ?? 0n, plan.expectedShares, s.state.lpSupply) : null;
  return (
    <form className="swap-form" onSubmit={submitReview(c, view)} noValidate>
      <div className="panels">
        {(['PDEX', 'USDT'] as const).map((a) => (
          <TokenPanel
            key={a} id={`pool-add-${a}`} name={a === 'PDEX' ? 'pdex' : 'usdt'} label={t('pool.add.label')} issueId="pool-issue" asset={a} net={net} inputRef={a === 'PDEX' ? pdexRef : usdtRef}
            value={fields[a]} computed={fields.computed === a} tag={tag(a)} updating={fields.computed === a && !s.fresh}
            balance={s.account ? t('swap.balance', { amount: balanceOf(a) }) : null} onChange={onInput(a)}
            max={s.account ? { disabled: s.add.max[a] === null, onClick: () => c.useMax(a) } : null}
          />
        ))}
      </div>
      {plan && shareAfter !== null && (
        <p className="muted small pool-line">
          {reviewFigures(t('pool.add.sharesAbout', { shares: sharesOf(plan.expectedShares) }))}{' '}
          {t(s.held === null ? 'pool.add.newOnly' : 'pool.add.total', { share: depositShareText(shareAfter) })}
        </p>
      )}
      <div className="pool-notes">
        <p className="info-chip"><InfoIcon /><span>{t('pool.shortRisk')} <Link className="link" to="/help?topic=pool-shares">{t('pool.learn')}</Link></span></p>
        <p className="muted small">{t('pool.fees.body', limitVars(net))}</p>
      </div>
      <IssueAndCta svc={svc} s={s} c={c} view={view} settingsOpen={settingsOpen} />
    </form>
  );
}

function RemoveForm({ svc, s, c, w, settingsOpen }: { svc: AppServicesValue; s: PoolSnapshot; c: PoolController; w: WalletSnapshot | null; settingsOpen: boolean }) {
  const net = svc.net;
  const groupLabel = useId();
  const exactRef = useRef<HTMLInputElement>(null);
  const plan = s.remove.plan;
  const view = cardView(s, w);
  return (
    <form className="swap-form" onSubmit={submitReview(c, view)} noValidate>
      <p id={groupLabel} className="panel-label">{t('pool.remove.percentLabel')}</p>
      <div className="segmented pool-percents" role="radiogroup" aria-labelledby={groupLabel}>
        {REMOVE_PERCENTS.map(pc => (
          <label key={pc} className="seg">
            <input
              type="radio" name="pool-percent" aria-describedby="pool-issue" checked={s.form.percent === pc}
              onChange={() => c.setPercent(pc)} aria-label={t('pool.remove.percentOf', { x: String(pc) })}
            />
            <span aria-hidden="true">{t('swap.percent', { x: String(pc) })}</span>
          </label>
        ))}
      </div>
      <label className="field">
        <span>{t('pool.remove.exactLabel')}</span>
        <input
          ref={exactRef} name="shares" className="input" inputMode="numeric" autoComplete="off" spellCheck={false} placeholder="0"
          value={s.form.sharesText} onChange={(e) => c.setSharesText(e.target.value)} aria-describedby="pool-issue"
        />
      </label>
      {s.remove.maxShares !== null && s.remove.maxShares > 0n && (
        <p className="muted small pool-line">{reviewFigures(t('pool.remove.max', { max: sharesOf(s.remove.maxShares) }))}</p>
      )}
      {plan && (
        <dl className="kv pool-out">
          <div><dt>{t('pool.remove.sharesOut')}</dt><dd>{reviewFigures(sharesOf(plan.shares))}</dd></div>
          <div>
            <dt>{t('pool.remove.receiveAbout')}</dt>
            <dd className={s.fresh ? undefined : 'updating'}>{reviewFigures(t('pool.both', { pdex: amountText(net, plan.expectedPdex, 'PDEX', 'down'), usdt: amountText(net, plan.expectedUsdt, 'USDT', 'down') }))}</dd>
          </div>
          <div>
            <dt>{t('pool.remove.atLeast')}</dt>
            <dd>{reviewFigures(t('pool.both', { pdex: amountText(net, plan.pdexMin, 'PDEX', 'down'), usdt: amountText(net, plan.usdtMin, 'USDT', 'down') }))}</dd>
          </div>
        </dl>
      )}
      <IssueAndCta svc={svc} s={s} c={c} view={view} settingsOpen={settingsOpen} />
    </form>
  );
}

function PoolSettings({ id, svc, s, c, trigger, onClose }: {
  id: string; svc: AppServicesValue; s: PoolSnapshot; c: PoolController; trigger: RefObject<HTMLButtonElement>; onClose: () => void;
}) {
  return (
    <ProtectionSettings
      id={id} net={svc.net} help={t('pool.settingsHelp', limitVars(svc.net))} groupName="pool-protection"
      preset={s.form.preset} custom={s.form.custom} error={s.protectionError} onPreset={(p) => c.setPreset(p)} onCustom={(x) => c.setCustom(x)}
      trigger={trigger} onClose={onClose}
    />
  );
}
