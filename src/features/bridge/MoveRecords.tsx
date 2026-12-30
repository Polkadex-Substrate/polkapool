// The saved moves and the progress of one move. Shown on the Activity page
// and in the Move screen. No Ethereum code here (FR-W2): this file is part of
// the first load, so it only reads the controller it is handed.
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { ChangeReference, RecoveryReferenceForm } from './RecoveryReferenceForm.tsx';
import { Link } from 'react-router-dom';
import { NowInWallet } from '../../ui/WalletBalances.tsx';
import { t, tKey } from '../../copy/en.ts';
import { moreCount } from '../activity/paging.ts';
import type { AppServicesValue } from '../../ui/AppServices.tsx';
import { toDecimalString } from '../../core/amounts/format.ts';
import { symbolOf } from '../swap/format.ts';
import type { MoveCheckResult, MoveController, MoveRecord } from './controller.ts';
import { deliveryWindowElapsed } from './shared.ts';
import { windowText } from './windowText.ts';
import { finalMove, finalMoveBlock, pinMismatch, validMoveWindow } from './history.ts';
import { noDeliveryDeadline } from '../../config/networks.ts';
import { walletToken } from '../../config/bridge.ts';
import { AddressLine } from './AddressLine.tsx';
import { explorerTxUrl } from './explorer.ts';
import { polkadexTxUrl } from '../../ui/explorerLinks.ts';
import { ReferenceCopy } from '../../ui/ReferenceCopy.tsx';
import { supportCodeOf } from '../../core/activity/activity.ts';
import { focusFirst } from '../../ui/focusFallback.ts';
import { useRescueFocus } from '../../ui/focusHooks.ts';
import { noSub } from '../../ui/noSub.ts';
import { isTxReference } from '../../core/tx/reference.ts';

const noSnapshot = (): null => null;

/**
 * The page passes the history to list, including while controller notifications catch up.
 * Without a controller (the Move chunk or the connection is not there, audit UI-10)
 * the rows are the saved ones, shown as last saved, with their actions disabled.
 */
export function MoveHistory({ svc, c, records, kept, onChecked, more }: {
  svc: AppServicesValue; c: MoveController | null; records: readonly MoveRecord[];
  /** Rows listed only because the person checked them by hand (UI-11 item 2). */
  kept?: ReadonlySet<string>; onChecked?: (id: string) => void;
  /** Rows still hidden below the fifty shown, and how to show the next page (UI-18). */
  more?: { hidden: number; onMore(): void };
}) {
  // Queue only visible rows. The first microtask lets the parent start services
  // before a cold Activity load. Keep one read in flight across list updates.
  const attempts = useRef(new WeakMap<MoveController, Set<string>>());
  const tail = useRef(Promise.resolve());
  useEffect(() => {
    if (!c || !svc.net.explorer.extrinsicUrl?.includes('{block}')) return;
    const seen = attempts.current.get(c) ?? new Set<string>();
    attempts.current.set(c, seen);
    let active = true;
    tail.current = tail.current.then(async () => {
      for (const r of records) {
        if (!active) return;
        const key = r.id + ':' + r.hash;
        if (seen.has(key) || r.form.direction !== 'out' || !finalMove(r) || r.state === 'unreadable'
          || !r.hash || r.finalSource || r.ended || pinMismatch(r, svc.net)) continue;
        seen.add(key);
        await c.repairFinished(r.id);
      }
    });
    return () => { active = false; };
  }, [c, records, svc.net]);
  // Read once here, not by every row: a controller notification that changes no row re-renders none.
  const readUnchecked = c ? () => c.getSnapshot().unchecked : noSnapshot;
  const unread = useSyncExternalStore(c ? c.subscribe : noSub, readUnchecked, readUnchecked);
  const list = useRef<HTMLUListElement>(null), focusRow = useRef(-1);
  // "Show more" puts focus on the first newly shown row (never on the button, which may be gone).
  useLayoutEffect(() => {
    if (focusRow.current < 0) return;
    const row = list.current?.children[focusRow.current] as HTMLElement | undefined;
    focusRow.current = -1; row?.focus();
  });
  if (records.length === 0) return null;
  return <section className="activity-section" aria-label={t('move.historyTitle')}>
    <h2 className="section-title" tabIndex={-1}>{t('move.historyTitle')}</h2>
    <ul ref={list} className="activity move-history" role="list" aria-label={t('move.historyTitle')}>
      {records.map((r) => <HistoryRow key={r.id}><MoveRow svc={svc} c={c} record={r} inHistory keptNote={kept?.has(r.id) ?? false} unchecked={unread ? unread.includes(r.id) : !!r.hash && !finalMove(r)} {...(onChecked ? { onChecked } : {})} /></HistoryRow>)}
    </ul>
    {more && more.hidden > 0 && <div className="row"><button type="button" className="btn btn-secondary btn-sm" onClick={() => { focusRow.current = records.length; more.onMore(); }}>{t('activity.showMore', { n: String(moreCount(records.length + more.hidden, records.length)) })}</button></div>}
  </section>;
}

/** A list row that hands focus on if it is removed while focus is inside it (UI-11 item 2b). */
function HistoryRow({ children }: { children: React.ReactNode }) {
  const row = useRef<HTMLLIElement>(null);
  useRescueFocus(row);
  return <li ref={row} className="activity-item" tabIndex={-1}>{children}</li>;
}

function historyTitle(svc: AppServicesValue, r: MoveRecord): string {
  const asset = symbolOf(svc.net, r.form.asset), other = svc.net.bridge?.chainName ?? t('move.otherNetwork');
  if (r.approval) return t('move.historyApproval', { asset, network: other });
  if (r.sell) return t('move.historySell', { asset, network: other });
  return t('move.historyTransfer', { asset, from: r.form.direction === 'in' ? other : svc.net.label, to: r.form.direction === 'in' ? svc.net.label : other });
}

/** Keyed to one transfer/reference: late replies cannot label a different row or a remounted page. */
function MoveCheck({ c, id, hasReference, buttonRef, onChecked, onLost }: { c: MoveController; id: string; hasReference: boolean; buttonRef: RefObject<HTMLButtonElement>; onChecked: (() => void) | undefined; onLost(): void }) {
  const [result, setResult] = useState<MoveCheckResult | 'checking' | null>(null);
  const generation = useRef(0);
  // A finished move has no Check again: if the button goes away holding focus, the card heading takes it (below).
  useLayoutEffect(() => () => { if (document.activeElement === buttonRef.current) onLost(); }, [buttonRef, onLost]);
  useEffect(() => { setResult(null); return () => { generation.current++; }; }, [c]);
  async function check() {
    const request = ++generation.current;
    onChecked?.();
    setResult('checking');
    let next: MoveCheckResult;
    try { next = await c.poll(id); } catch { next = 'error'; }
    if (request === generation.current) setResult(next);
  }
  return <>
    <button ref={buttonRef} type="button" className="btn btn-secondary" disabled={!hasReference || result === 'checking'} onClick={() => void check()}>{t(result === 'checking' ? 'move.check.action' : 'move.recheck')}</button>
    <p className="muted small" role="status" aria-label={t('move.checkStatus')} aria-live="polite">{!hasReference ? t('move.check.missing') : result ? tKey(`move.check.${result}`, {}, 'move.check.unavailable') : ''}</p>
  </>;
}

function WalletImport({ c, asset, chain }: { c: MoveController | null; asset: MoveRecord['form']['asset']; chain: string }) {
  const [pending, setPending] = useState(false);
  const ready = () => {
    const state = c?.getSnapshot();
    return !!state?.evmAccount && !state.evmWrongChain && !state.busy;
  };
  const connected = useSyncExternalStore(c ? c.subscribe : noSub, ready, ready);
  return <div>
    <button type="button" className="pill-button" disabled={!connected || pending} onClick={async () => {
      setPending(true);
      try { await c!.watchToken(asset); } finally { setPending(false); }
    }}>{t('move.addToWallet')}</button>
    {!connected && <p className="muted small">{t('move.importManually', { chain, mode: t('move.across') })}</p>}
  </div>;
}

/**
 * One move. On the Move screen (no `record`) it follows the controller. A history row is given its
 * record and whether it is "not checked yet" and never subscribes, so it re-renders only when its own
 * inputs change (memoised, UI-18 4.3).
 */
export function MoveProgress({ svc, c, record, inHistory = false, keptNote = false, unchecked: uncheckedRow, onChecked }: { svc: AppServicesValue; c: MoveController | null; record?: MoveRecord; inHistory?: boolean; keptNote?: boolean; unchecked?: boolean; onChecked?: (id: string) => void }) {
  const live = !record;
  const s = useSyncExternalStore(c && live ? c.subscribe : noSub, c && live ? c.getSnapshot : noSnapshot, c && live ? c.getSnapshot : noSnapshot), r = record ?? s?.record;
  const heading = useRef<HTMLHeadingElement>(null);
  const again = useRef<HTMLButtonElement>(null);
  const saving = useRef<{ hash: string | null } | null>(null);
  const lostCheck = useRef(false);
  const checkLost = useCallback(() => { lostCheck.current = true; }, []);
  // A reference the person just saved: the next thing to do is Check again, else the card heading (UI-11 item 4a).
  useLayoutEffect(() => {
    if (saving.current && r && r.hash !== saving.current.hash) { saving.current = null; focusFirst([again.current, heading.current]); }
    if (lostCheck.current) { lostCheck.current = false; focusFirst([heading.current]); }
  });
  if (!r) return null;
  const { bridge } = svc.net, held = walletToken(bridge, r.form.asset);
  // A row naming a token contract other than the pinned one is shown as saved and never tracked (review S1 L2).
  const foreign = pinMismatch(r, svc.net);
  // Read in this visit only through the controller; a saved row shown without one is not checked yet.
  const unchecked = !foreign && (uncheckedRow ?? (s ? s.unchecked.includes(r.id) : !!r.hash && !finalMove(r)));
  const sourceUrl = r.hash && isTxReference(r.hash)
    ? r.form.direction === 'in'
      ? svc.net.bridge ? explorerTxUrl(svc.net.bridge, r.hash) : null
      : foreign || r.network !== svc.net.genesisHash ? null : polkadexTxUrl(svc.net, r.hash, finalMoveBlock(r))
    : null;
  const windowSeconds = validMoveWindow(r.timeoutSeconds) ? r.timeoutSeconds : null;
  // A saved window of 0 is no timeout (runtime 394 testnet): no expiry and no refund path; say what to do instead.
  const noDeadline = r.timeoutSeconds === 0;
  // The text names the Ethereum daily limit only for a transfer to Ethereum where the Ethereum contracts have the daily payout cap (issue 159).
  const noDeadlineText = foreign ? 'move.untrackedNoDeadline'
    : r.form.direction === 'out' && svc.net.bridge?.hasDailyPayoutCap ? 'move.noDeadline' : 'move.noDeadlineNoDailyLimit';
  const now = svc.factories.now();
  const elapsed = deliveryWindowElapsed(r, now);
  const Heading = inHistory ? 'h3' : 'h2';
  const identity = `${r.network}:${r.id}`;
  const recover = async (hash: string): Promise<string | null> => {
    saving.current = { hash: r.hash };
    const answer = await c!.recoverHash(hash, r.id);
    if (answer) saving.current = null;
    return answer;
  };
  // A restored cancellation keeps the original hash until rechecked. Its
  // replacement names the other transaction, not the one this row follows.
  const followsReplacement = r.replacement?.by && r.hash === r.replacement.by
    && r.hash.toLowerCase() !== r.replacement.original.toLowerCase();
  const replacedUnknown = r.replacement?.by === null && r.state === 'source';
  const showRecovery = !foreign && !!c && ((r.state === 'unknown' && !r.hash) || replacedUnknown);
  const state = unchecked ? 'unchecked' : r.state === 'failed' && r.ended ? r.ended : r.state;
  return <div className="move-progress">
    <Heading ref={heading} tabIndex={-1}>{inHistory ? historyTitle(svc, r) : t('move.progressTitle')}</Heading>
    {inHistory && <>
      <p className="muted small">{t('activity.when', { time: new Date(r.created).toLocaleString() })}</p>
      {!r.approval && <p className="activity-amounts">{t('move.reviewedAmount', { amount: `${toDecimalString(BigInt(r.amount), r.form.direction === 'in' ? r.route.evmDecimals : r.route.localDecimals)} ${symbolOf(svc.net, r.form.asset)}` })}</p>}
    </>}
    <p className="move-state" data-state={state} role="status" aria-live="polite" aria-atomic="true">{inHistory && <span className="sr-only">{t('move.stateFor', { title: historyTitle(svc, r), time: new Date(r.created).toLocaleString() })}</span>}{inHistory && ' '}{foreign && state === 'delivery'
      ? t('move.untrackedDelivery')
      : tKey(`move.state.${state}`, {}, 'move.state.noMessage')}</p>
    {live && !unchecked && r.state === 'unknown' && !r.hash && <p>{t('tx.cancelInWallet')}</p>}
    {s && c && svc.session && !foreign && !unchecked && !r.approval && r.state === 'delivered' && r.network === svc.net.genesisHash &&
      (r.form.direction === 'in' ? s.account === r.recipient : !s.evmWrongChain && s.evmAccount?.toLowerCase() === r.recipient.toLowerCase()) &&
      <div aria-live="polite"><NowInWallet key={identity} svc={svc} address={r.recipient} move={r.form.direction === 'out' ? c : null} /></div>}
    {r.sell && ['delivery', 'delivered'].includes(r.state) && <p>{r.sell.leftover === null ? t('move.sell.leftoverUnknown', { token: symbolOf(svc.net, 'USDT') })
      : t('move.sell.leftover', { amount: `${toDecimalString(BigInt(r.sell.leftover), r.route.localDecimals)} ${symbolOf(svc.net, 'USDT')}` })}</p>}
    {r.state === 'delivery' && (windowSeconds === null
      ? <p className="muted">{t(foreign ? 'move.untrackedWindow' : 'move.windowUnknownNote')}</p>
      : elapsed
      // Older records keep their reviewed window. Link to the Help topic available on this network.
      ? <><p className="issue issue-block">{t('move.expired', { window: windowText(windowSeconds) })}</p><Link to="/help">{t(noDeliveryDeadline(svc.net) ? 'help.q.noDeadline' : 'help.q.expired')}</Link></>
      : now - r.created > 3600_000
      // With no deadline, the paragraph below already covers a delay.
      ? (foreign || !noDeadline) && <p className="muted">{t(foreign ? 'move.untrackedDelay' : 'move.delayed')}</p>
      : !foreign && <p className="muted">{t(r.form.direction === 'out' ? 'move.waitOut' : 'move.waitIn')}{!noDeadline && ` ${t('move.trackingResumes')}`}</p>)}
    {r.state === 'delivery' && noDeadline && <>
      <p className="muted">{t(noDeadlineText, { code: supportCodeOf(r.hash ?? undefined, r.id) })}</p><Link to="/help">{t('help.q.noDeadline')}</Link>
    </>}
    {replacedUnknown && <p className="issue issue-block">
      {t(r.evmNonce ? 'move.replacedUnknown' : 'move.referenceUnseen')}
      {showRecovery && <span> {t(r.evmNonce ? 'move.enterIfSpedUp' : 'move.enterIfShown')}</span>}
    </p>}
    {followsReplacement && <p className="muted">{t('move.replacedFollowing')}</p>}
    <dl className="kv">
      {/* A move in names its Polkadex account as the receiving wallet below (audit UI-4). */}
      {r.form.direction === 'out' && <div><dt>{t('move.polkadexAccount')}</dt><dd><AddressLine key={identity} address={r.sender} explorer={null} /></dd></div>}
      {!r.approval && !noDeadline && <div className="move-window"><dt>{t('move.reviewedWindow')}</dt><dd>{windowSeconds === null ? t('move.windowUnknown') : windowText(windowSeconds)}</dd></div>}
      <div><dt>{t(r.approval ? 'move.plannedWallet' : 'move.receivingWallet')}</dt><dd><AddressLine key={identity} address={r.recipient} explorer={svc.net.bridge ? { url: svc.net.bridge.explorerUrl, name: svc.net.bridge.explorerName } : null} /></dd></div>
      {r.state === 'delivered' && r.form.direction === 'out' && !r.approval && !foreign && !unchecked
        && r.network === svc.net.genesisHash && bridge && held && <div>
        <dt>{t('move.walletToken', { chain: bridge.chainName, symbol: symbolOf(svc.net, r.form.asset) })}</dt>
        <dd>
          <AddressLine address={held.address} explorer={{ url: bridge.explorerUrl, name: bridge.explorerName }} />
          <WalletImport key={identity} c={c} asset={r.form.asset} chain={bridge.chainName} />
        </dd>
      </div>}
      <div><dt>{t('move.reference')}</dt><dd>{r.hash ? <ReferenceCopy identity={identity} value={r.hash} label={t('move.reference')} /> : t('value.unknown')}</dd></div>
      {r.state === 'unreadable' && r.sourceBlock !== undefined && <div className="move-position"><dt>{t('move.sourcePosition')}</dt><dd>{t('move.sourcePositionValue', { number: String(r.sourceBlock) })}</dd></div>}
      {r.commitment && <div><dt>{t('move.deliveryReference')}</dt><dd><ReferenceCopy identity={identity} value={r.commitment} label={t('move.deliveryReference')} /></dd></div>}
    </dl>
    {sourceUrl && <a href={sourceUrl} target="_blank" rel="noopener noreferrer">{r.form.direction === 'in' ? t('move.viewSource', { explorer: svc.net.bridge!.explorerName }) : t('move.viewWalletReference')}</a>}
    {foreign && <p className="issue issue-block">{t('move.pinMismatch')}</p>}
    {showRecovery && <RecoveryReferenceForm key={identity} onRecover={recover} />}
    {/* A typed-in reference can be changed until the sending network confirms the move (audit UI-2). */}
    {!foreign && c && r.entered && !replacedUnknown && r.state === 'source' && !r.commitment && <ChangeReference key={`change:${identity}:${r.hash}`} onRecover={recover} />}
    {/* A finished move is not checked again (audit UI-13); an unreadable one can be (review S2 M3). */}
    {!foreign && (!finalMove(r) || r.state === 'unreadable') && (c ? <MoveCheck key={`${identity}:${r.hash ?? ''}`} c={c} id={r.id} hasReference={!!r.hash} buttonRef={again} onChecked={onChecked ? () => onChecked(r.id) : undefined} onLost={checkLost} />
      : <><button type="button" className="btn btn-secondary" disabled>{t('move.recheck')}</button><p className="muted small">{t('move.check.offline')}</p></>)}
    {keptNote && <p className="muted small">{t('activity.keptByCheck')}</p>}
  </div>;
}

/** The history row: memoised, so it re-renders only when its own record, flags or services change. */
const MoveRow = memo(MoveProgress);
