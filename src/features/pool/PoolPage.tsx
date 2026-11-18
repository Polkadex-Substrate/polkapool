import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type ChangeEvent, type RefObject } from 'react';
import { useFocusTrackerAfterReview } from '../../ui/focusFallback.ts';
import { SessionLoadFailed, AppPartLoadFailed } from '../../ui/reload.tsx';
import { t, tKey } from '../../copy/en.ts';
import type { PolkadexNetworkConfig } from '../../config/networks.ts';
import { useAppServices, type AppServicesValue } from '../../ui/AppServices.tsx';
import { poolPrices } from '../../core/pool/position.ts';
import { depthView } from '../../core/pool/depth.ts';
import { shareAfterBps, type PoolSide } from '../../core/pool/plan.ts';
import { amountText, issueText, limitVars, percentText, symbolOf } from '../swap/format.ts';
import { useWalletMenu, useWalletSnapshot, walletPhase } from '../../ui/WalletMenu.tsx';
import { ChevronIcon, CloseIcon, GearIcon, InfoIcon, TokenIcon } from '../../ui/icons.tsx';
import { TradeSupport } from '../../ui/TradeSupport.tsx';
import type { WalletSnapshot } from '../../wallets/walletController.ts';
import type { PoolController, PoolSnapshot } from './controller.ts';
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
      <TradeSupport kind="pool" />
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
            <p className="card-subtitle">{t('pool.intro')}</p>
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
  useFocusTrackerAfterReview(!!s.review, !!s.tx);
  return (
    <section className="card swap-card pool-card" aria-labelledby="pool-title">
      <div className="card-head">
        <div>
          <h1 id="pool-title" className="card-title">{t('nav.pool')}</h1>
          <p className="card-subtitle">{t('pool.intro')}</p>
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
            {settingsOpen && <ProtectionPopover id={settingsId} svc={svc} s={s} c={controller} trigger={gear} onClose={closeSettings} />}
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
            <Position svc={svc} s={s} />
            <PoolForms svc={svc} s={s} c={controller} w={w} />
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
    <dl className="kv pool-stats">
      <div>
        <dt>{t('pool.reserves')}</dt>
        <dd>{st ? t('pool.both', { pdex: amountText(net, st.reservePdex, 'PDEX', 'down'), usdt: amountText(net, st.reserveUsdt, 'USDT', 'down') }) : unknown}</dd>
      </div>
      <div>
        <dt>{t('pool.price')}</dt>
        <dd>
          {prices ? t('swap.rate', { from: symbolOf(net, 'PDEX'), rate: amountText(net, prices.usdtPerPdex, 'USDT', 'down') }) : unknown}
          {prices && <span className="dd-note">{t('swap.rate', { from: symbolOf(net, 'USDT'), rate: amountText(net, prices.pdexPerUsdt, 'PDEX', 'down') })}</span>}
        </dd>
      </div>
      <div>
        <dt>{t('pool.totalShares')}</dt>
        <dd>{st ? sharesOf(st.lpSupply) : unknown}</dd>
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
  );
}

function DepthLines({ net, s }: { net: Readonly<PolkadexNetworkConfig>; s: PoolSnapshot }) {
  const v = depthView({ pool: s.pool, state: s.state, headKnown: s.head !== null });
  if (v.kind === 'loading') return <>{t('pool.depth.loading')}</>;
  if (v.kind === 'unknown') return <>{t('value.unknown')}</>;
  if (v.kind === 'none') return <>{t('value.none')}</>;
  return (
    <ul className="plain-list">
      {v.rows.map((r) => (
        <li key={r.bps}>{t('pool.depth.line', { amount: amountText(net, r.amountPdex, 'PDEX', 'down'), x: t('swap.percent', { x: percentText(r.bps) }) })}</li>
      ))}
    </ul>
  );
}

function Position({ svc, s }: { svc: AppServicesValue; s: PoolSnapshot }) {
  const net = svc.net;
  const p = s.position;
  let body;
  if (!s.account) body = <p className="muted small">{t('pool.position.connect')}</p>;
  else if (!p) body = <p className="muted small">{s.pool === 'ok' || s.pool === 'unknown' ? t('value.unknown') : t('pool.none.main')}</p>;
  else if (p.shares === 0n) body = <p className="muted small">{t('pool.position.none')}</p>;
  else {
    body = (
      <dl className="kv">
        <div><dt>{t('pool.yourShares')}</dt><dd>{sharesOf(p.shares)}</dd></div>
        <div><dt>{t('pool.yourShare')}</dt><dd>{p.tiny ? t('pool.shareTiny') : t('swap.percent', { x: percentText(p.shareBps) })}</dd></div>
        <div>
          <dt>{t('pool.yourValue')}</dt>
          <dd>
            {t('pool.both', { pdex: amountText(net, p.pdex, 'PDEX', 'down'), usdt: amountText(net, p.usdt, 'USDT', 'down') })}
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

function PoolForms({ svc, s, c, w }: { svc: AppServicesValue; s: PoolSnapshot; c: PoolController; w: WalletSnapshot | null }) {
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
      {tab === 'add' ? <AddForm svc={svc} s={s} c={c} w={w} /> : <RemoveForm svc={svc} s={s} c={c} w={w} />}
    </div>
  );
}

function useCta(s: PoolSnapshot, w: WalletSnapshot | null, hasAmount: boolean) {
  const phase = walletPhase(w);
  const issues = s.form.tab === 'add' ? s.add.issues : s.remove.issues;
  return { phase, cta: poolCta({ tab: s.form.tab, wallet: phase, hasAccount: !!w?.selected, hasAmount, issues }), issues };
}

function IssueAndCta({ svc, s, c, w, hasAmount, focus }: {
  svc: AppServicesValue; s: PoolSnapshot; c: PoolController; w: WalletSnapshot | null; hasAmount: boolean; focus: () => void;
}) {
  const net = svc.net;
  const menu = useWalletMenu();
  const { phase, cta, issues } = useCta(s, w, hasAmount);
  const issue = issues[0] ?? null;
  // The primary button already says "Connect wallet", "Enter an amount" and "Choose an amount".
  const text = issue && issue.code !== 'empty' && issue.code !== 'connect' ? issueText(net, issue) : null;
  const onCta = (): void => {
    if (cta.action === 'connect' || cta.action === 'getWallet') menu.setOpen(true);
    else if (cta.action === 'focusAmount') focus();
    else c.openReview(); // The only other enabled action.
  };
  return (
    <>
      {s.crossCheck?.result === 'unavailable' && (
        <p className="info-chip"><InfoIcon /><span>{t('quote.singleSource.main')}</span></p>
      )}
      <div id="pool-issue" role="status" aria-live="polite" className={issue?.severity === 'block' && text ? 'issue issue-block' : 'issue'}>
        {text && <p>{text.main}</p>}
        {text?.second && <p>{text.second}</p>}
        {s.notice && <p>{tKey(s.notice)}</p>}
        {issue?.code === 'feeFailed' && (
          <p><button type="button" className="link-button" onClick={() => c.retryFee()}>{t('swap.feeRetry')}</button></p>
        )}
      </div>
      <div className="cta-bar">
        <button type="button" className="btn btn-cta" disabled={cta.disabled} onClick={onCta}>
          {t(cta.key, { asset: cta.asset ? symbolOf(net, cta.asset) : '' })}
        </button>
        {phase === 'none' && cta.action === 'getWallet' && (
          <div className="muted small center">
            <p>{t('wallet.none')}</p>
            <p>{t('wallet.get')}</p>
          </div>
        )}
      </div>
    </>
  );
}

function AddForm({ svc, s, c, w }: { svc: AppServicesValue; s: PoolSnapshot; c: PoolController; w: WalletSnapshot | null }) {
  const net = svc.net;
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
    <form className="swap-form" onSubmit={(e) => e.preventDefault()} noValidate>
      <div className="panels">
        {(['PDEX', 'USDT'] as const).map((a) => (
          <PoolTokenPanel
            key={a} id={`pool-add-${a}`} asset={a} svc={svc} inputRef={a === 'PDEX' ? pdexRef : usdtRef}
            value={fields[a]} computed={fields.computed === a} tag={tag(a)} updating={fields.computed === a && !s.fresh}
            balance={t('swap.balance', { amount: balanceOf(a) })} onChange={onInput(a)}
            max={{ disabled: s.add.max[a] === null, onClick: () => c.useMax(a) }}
          />
        ))}
      </div>
      {plan && shareAfter !== null && (
        <p className="muted small pool-line">{t('pool.add.sharesAbout', { shares: sharesOf(plan.expectedShares), x: percentText(shareAfter) })}</p>
      )}
      <div className="pool-notes">
        <p className="info-chip"><InfoIcon /><span><strong>{t('pool.risk.title')}</strong> {t('pool.risk.body')}</span></p>
        <p className="muted small">{t('pool.fees.body', limitVars(net))}</p>
      </div>
      <IssueAndCta svc={svc} s={s} c={c} w={w} hasAmount={s.form.text.trim() !== ''} focus={() => (s.form.side === 'PDEX' ? pdexRef : usdtRef).current?.focus()} />
    </form>
  );
}

function RemoveForm({ svc, s, c, w }: { svc: AppServicesValue; s: PoolSnapshot; c: PoolController; w: WalletSnapshot | null }) {
  const net = svc.net;
  const groupLabel = useId();
  const exactRef = useRef<HTMLInputElement>(null);
  const firstChip = useRef<HTMLInputElement>(null);
  const plan = s.remove.plan;
  const hasAmount = s.form.percent !== null || s.form.sharesText.trim() !== '';
  return (
    <form className="swap-form" onSubmit={(e) => e.preventDefault()} noValidate>
      <p id={groupLabel} className="panel-label">{t('pool.remove.percentLabel')}</p>
      <div className="segmented pool-percents" role="radiogroup" aria-labelledby={groupLabel}>
        {REMOVE_PERCENTS.map((pc, i) => (
          <label key={pc} className="seg">
            <input
              type="radio" name="pool-percent" ref={i === 0 ? firstChip : undefined} checked={s.form.percent === pc}
              onChange={() => c.setPercent(pc)} aria-label={t('pool.remove.percentOf', { x: String(pc) })}
            />
            <span aria-hidden="true">{t('swap.percent', { x: String(pc) })}</span>
          </label>
        ))}
      </div>
      <label className="field">
        <span>{t('pool.remove.exactLabel')}</span>
        <input
          ref={exactRef} className="input" inputMode="numeric" autoComplete="off" spellCheck={false} placeholder="0"
          value={s.form.sharesText} onChange={(e) => c.setSharesText(e.target.value)} aria-describedby="pool-issue"
        />
      </label>
      {s.remove.maxShares !== null && s.remove.maxShares > 0n && (
        <p className="muted small pool-line">{t('pool.remove.max', { max: sharesOf(s.remove.maxShares) })}</p>
      )}
      {plan && (
        <dl className="kv pool-out">
          <div><dt>{t('pool.remove.sharesOut')}</dt><dd>{sharesOf(plan.shares)}</dd></div>
          <div>
            <dt>{t('pool.remove.receiveAbout')}</dt>
            <dd className={s.fresh ? undefined : 'updating'}>{t('pool.both', { pdex: amountText(net, plan.expectedPdex, 'PDEX', 'down'), usdt: amountText(net, plan.expectedUsdt, 'USDT', 'down') })}</dd>
          </div>
          <div>
            <dt>{t('pool.remove.atLeast')}</dt>
            <dd>{t('pool.both', { pdex: amountText(net, plan.pdexMin, 'PDEX', 'down'), usdt: amountText(net, plan.usdtMin, 'USDT', 'down') })}</dd>
          </div>
        </dl>
      )}
      <IssueAndCta svc={svc} s={s} c={c} w={w} hasAmount={hasAmount} focus={() => firstChip.current?.focus()} />
    </form>
  );
}

function PoolTokenPanel(p: {
  id: string; asset: PoolSide; svc: AppServicesValue; inputRef: RefObject<HTMLInputElement>;
  value: string; computed: boolean; tag: string | null; updating: boolean; balance: string;
  onChange: (e: InputChange) => void;
  max: { disabled: boolean; onClick: () => void };
}) {
  const symbol = symbolOf(p.svc.net, p.asset);
  const tagId = `${p.id}-tag`;
  const balanceId = `${p.id}-balance`;
  return (
    <div className={p.computed ? 'token-panel is-computed' : 'token-panel'}>
      <div className="panel-top">
        <label htmlFor={p.id} className="panel-label">
          {t('pool.add.label')}
          <span className="sr-only">{` ${symbol}`}</span>
        </label>
        {p.tag && <span id={tagId} className="panel-tag">{p.tag}</span>}
      </div>
      <div className="panel-main">
        <input
          id={p.id} ref={p.inputRef} className={p.updating ? 'amount-input updating' : 'amount-input'}
          inputMode="decimal" autoComplete="off" spellCheck={false} placeholder="0.00"
          value={p.value} onChange={p.onChange}
          aria-describedby={p.tag ? `${tagId} ${balanceId} pool-issue` : `${balanceId} pool-issue`}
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
        <button type="button" className="pill-button" onClick={p.max.onClick} disabled={p.max.disabled}>{t('swap.max')}</button>
      </div>
    </div>
  );
}

function ProtectionPopover({ id, svc, s, c, trigger, onClose }: {
  id: string; svc: AppServicesValue; s: PoolSnapshot; c: PoolController; trigger: RefObject<HTMLButtonElement>; onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const presets = svc.net.limits.protectionPresetsBps;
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
    // Preserve the destination when focus leaves these non-modal settings.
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
      <p className="muted small">{t('pool.settingsHelp', limitVars(svc.net))}</p>
      <div className="segmented" role="radiogroup" aria-labelledby={titleId}>
        {presets.map((p) => (
          <label key={p} className="seg">
            <input type="radio" name="pool-protection" checked={s.form.preset === p} onChange={() => c.setPreset(p)} />
            <span>{t('swap.percent', { x: percentText(p) })}</span>
          </label>
        ))}
        <label className="seg">
          <input type="radio" name="pool-protection" checked={s.form.preset === null} onChange={() => c.setCustom(s.form.custom)} />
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
        {s.protectionError && <p className={s.protectionError === 'empty' ? 'muted' : 'text-danger'}>{t('protection.invalid', limitVars(svc.net))}</p>}
      </div>
    </div>
  );
}
