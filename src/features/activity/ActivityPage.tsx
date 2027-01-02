import { memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { UNSAFE_DataRouterContext } from 'react-router-dom';
import { hasCopy, t, tKey, type CopyKey } from '../../copy/en.ts';
import { RetryLoadButton, ReloadPageButton } from '../../ui/reload.tsx';
import { downloadJson } from '../../ui/download.ts';
import { useAppServices, type AppServicesValue } from '../../ui/AppServices.tsx';
import { isFinal } from '../../core/lifecycle/txMachine.ts';
import { polkadexTxUrl } from '../../ui/explorerLinks.ts';
import { activityKey, ACTIVITY_CAP, detailLines, dismissible, forAccount, markStuck, stuckAfterMs, type ActivityRecord } from '../../core/activity/activity.ts';
import { sameAccount } from '../../core/encoding/ss58.ts';
import { txLine } from '../../core/swap/txView.ts';
import { amountText, limitVars, shortAddress, symbolOf } from '../swap/format.ts';
import { sharesOf } from '../pool/view.ts';
import { WalletConnectOptions, useWalletSnapshot } from '../../ui/WalletMenu.tsx';
import { EmptyIcon, TokenIcon } from '../../ui/icons.tsx';
import { MoveHistory } from '../bridge/MoveRecords.tsx';
import { SwapRecoverySaveStatus } from '../bridge/SwapRecoverySaveStatus.tsx';
import type { MoveRecord } from '../bridge/controller.ts';
import { legacyMovesKey, movesKey, readStoredMoves, unreadableJourney } from '../bridge/shared.ts';
import { MOVE_HISTORY_CAP, encodeMoves, movesForAccount, movesNewestFirst, parseMoves } from '../bridge/history.ts';
import { recheckActivity, recheckLoop } from './recheck.ts';
import { PAGE_SIZE, cutRows, moreCount, nearCap } from './paging.ts';
import { ActivitySaveStatus } from './ActivitySaveStatus.tsx';
import { CopyDetails } from './CopyDetails.tsx';
import { runRescue } from '../../ui/focusFallback.ts';
import { useRescueFocus } from '../../ui/focusHooks.ts';
import { filterLocalActivity, filterMoves, type ActivityFilter, type ActivityStatusFilter, type ActivityOrder } from './filter.ts';
import { noSub } from '../../ui/noSub.ts';
import { dateTimeText } from '../../ui/dateTime.ts';
import {
  keepImported, mergeUnreadable, partitionUnreadable, readUnreadable, rowsFromFile, UNREADABLE_FIELDS, type NewUnreadableRow, type UnreadableRow,
} from '../../core/storage/unreadable.ts';

/** Polkadex block time used to turn the mortality window into a duration. */
const BLOCK_MS = 12_000;

/** The most an import file may hold; the "too large" line names it from here. */
const IMPORT_MAX_BYTES = 2_000_000;

const empty: ActivityRecord[] = [];
const noMoves: MoveRecord[] = [];

/** An import's result (round 1): what was added, what was already here, and why each skipped record was skipped. */
function importLines(
  local: { added: number; held: number; rejected: number; otherNetwork: number; full: number },
  moves = { added: 0, held: 0, rejected: 0, otherNetwork: 0, full: 0, duplicates: 0 },
  recovery = { added: 0, held: 0, refused: 0 },
): string[] {
  const otherNetwork = local.otherNetwork + moves.otherNetwork;
  const unreadable = local.rejected + moves.rejected - otherNetwork;
  const skipped = unreadable + otherNetwork + local.full + moves.full + moves.duplicates + recovery.refused;
  const lines = [t('activity.imported', { added: String(local.added + moves.added + recovery.added), skipped: String(skipped) })];
  const detail = (count: number, key: CopyKey) => {
    if (count) lines.push(t(key, { n: String(count) }));
  };
  detail(local.held + moves.held, 'activity.importHeld');
  detail(unreadable, 'activity.importSkippedUnreadable');
  detail(otherNetwork, 'activity.importSkippedNetwork');
  detail(local.full, 'activity.importActivityFull');
  detail(moves.full, 'activity.importMovesFull');
  detail(moves.duplicates, 'activity.importDuplicateMoves');
  detail(recovery.added, 'activity.importRecoveryAdded');
  detail(recovery.held, 'activity.importRecoveryHeld');
  return lines;
}

/**
 * Activity v1 (PRD FR-H1 to FR-H4, J6): swaps and pool deposits and
 * withdrawals started from this browser,
 * newest first, each with a status that survives a reload, a support code and
 * "Copy details". Status comes from the network by transaction hash, never
 * from a server of ours. Records still in progress are re-checked when the
 * page opens and then once a block until each is settled, and any record can
 * be checked again by hand.
 *
 * Swaps and pool changes are shown for the connected account only; with no
 * account connected the page asks for one instead of listing every account's
 * swaps. Moves across networks never need a connection (audit UI-4): with no
 * account every saved move is listed, and with one its moves are listed and
 * the moves of other Polkadex accounts (a pasted address has no wallet here)
 * are counted and shown on request; each move names its Polkadex account.
 */
export function ActivityPage() {
  const svc = useAppServices();
  const records = useSyncExternalStore(svc ? svc.activity.subscribe : noSub, svc ? svc.activity.getSnapshot : () => empty, svc ? svc.activity.getSnapshot : () => empty);
  const moves = useSyncExternalStore(svc?.move?.subscribe ?? noSub, () => svc?.move?.getSnapshot().history ?? noMoves, () => noMoves);
  const w = useWalletSnapshot(svc?.wallet ?? null);
  // This page lists and exports moves, so it needs the Move controller (loaded on demand, FR-W2).
  const loadMove = svc?.loadMove, hasBridge = !!svc?.net.bridge;
  useEffect(() => { if (hasBridge) loadMove?.(); }, [hasBridge, loadMove]);
  // Until the controller is here (its chunk loading or failed), the saved moves are read straight
  // from this browser, so the page never presents a partial history as complete (review H1).
  const movesPending = hasBridge && !svc?.move;
  const storage = svc?.factories.storage ?? null, net = svc?.net;
  const activity = svc?.activity;
  const [storageTick, setStorageTick] = useState(0);
  const move = svc?.move;
  useEffect(() => {
    if (!net) return;
    const sync = ({ key }: StorageEvent) => {
      if (key === null || key === activityKey(net.id)) activity?.refresh();
      if (key === null || key === movesKey(net.id) || key === legacyMovesKey(net.id)) {
        if (move) move.refreshHistory();
        else setStorageTick(n => n + 1);
      }
    };
    window.addEventListener('storage', sync);
    activity?.refresh();
    move?.refreshHistory();
    return () => window.removeEventListener('storage', sync);
  }, [net, activity, move]);
  // The saved moves as this browser holds them: listed (read-only, audit UI-10) and exported while
  // there is no controller (its chunk loading or failed, no connection yet, or no bridge in the config).
  // Null when the storage cannot be read (Export then stays enabled so a click says why it stops
  // instead of writing a file without them).
  const stored = useMemo((): MoveRecord[] | null => {
    if (!net) return noMoves;
    try { return readStoredMoves(storage, net).records; } catch { return null; }
  }, [storage, net, moves, storageTick]);
  const storedCount = svc?.move ? 0 : stored?.length ?? null;
  const listed = svc?.move ? moves : stored ?? noMoves;
  // Saved rows this build cannot read (review N1 fix check): the ones already set aside plus any still
  // only in their own store, never counted twice. Export carries them as they are; null when unreadable.
  const moveKept = useSyncExternalStore(svc?.move?.subscribe ?? noSub, () => svc?.move?.getSnapshot().unreadableKept ?? true, () => true);
  const [asideTick, setAsideTick] = useState(0);
  const aside = useMemo((): UnreadableRow[] | null => {
    if (!svc) return [];
    try { return collectUnreadable(svc); } catch { return null; }
  }, [svc, moves, moveKept, asideTick]);
  const asideCount = aside ? aside.length : null;
  const notKept = !moveKept || svc?.activity.unreadableKept === false;
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [importMessage, setImportMessage] = useState<string | null>(null), [importAttempt, setImportAttempt] = useState(0);
  const [importFailed, setImportFailed] = useState(false), [failedHere, setFailedHere] = useState(false);
  const [reading, setReading] = useState(false);
  const importVersion = useRef(0), importServices = useRef(svc);
  const importInput = useRef<HTMLInputElement>(null);
  const cancelImport = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { setExportMessage(null); }, [net, storage, activity, svc?.move]);
  // A completed read uses the latest committed controller, including one that loaded while
  // reading. Only a different history scope (or leaving this page) cancels the import;
  // wallet/account changes do not change this browser-wide backup's scope.
  useLayoutEffect(() => { importServices.current = svc; }, [svc]);
  useLayoutEffect(() => {
    setReading(false); setImportMessage(null); setImportFailed(false);
    return () => { importVersion.current++; };
  }, [net, storage, activity]);

  const endRead = useCallback((): void => {
    // Keep the keyboard position when the focused Cancel control disappears.
    if (document.activeElement === cancelImport.current) importInput.current!.focus();
    setReading(false);
  }, []);
  // The router commits the new location before React unmounts this page.
  // Invalidate even if Back brings Activity back within the same render.
  const router = useContext(UNSAFE_DataRouterContext)?.router;
  useLayoutEffect(() => router?.subscribe(({ matches }) => {
    if (!matches.some(({ route }) => route.path === 'activity')) {
      importVersion.current++;
      endRead();
    }
  }), [router, endRead]);

  const account = w?.selected?.address ?? null;
  // The message is about the file and stays. Only the empty state belongs to the account shown.
  useLayoutEffect(() => { setFailedHere(false); }, [account]);
  const hash = svc?.hash ?? null;
  // Memoised so the two effects below run when the history changes, not on every render (UI-18 4.3).
  const list = useMemo(() => (account && hash ? forAccount(records, account, (a, b) => sameAccount(a, b, hash)) : empty), [records, account, hash]);
  const moveList = useMemo(() => (account ? movesForAccount(listed, account, hash) : movesNewestFirst(listed)), [listed, account, hash]);
  const otherMoves = useMemo(() => (account ? movesNewestFirst(listed.filter((r) => !moveList.includes(r))) : noMoves), [listed, account, moveList]);

  // Records left in built or signing with no transaction hash past the
  // mortality window can never be found from here: "check your wallet".
  useEffect(() => {
    if (!svc) return;
    const after = stuckAfterMs(svc.net.limits.mortalityBlocks, BLOCK_MS);
    const now = svc.factories.now();
    for (const r of list) {
      const m = markStuck(r, now, after);
      if (m) svc.activity.upsert(m);
    }
  }, [svc, list]);

  // Records in progress are read when the page opens, then once a block until each is settled (LLD 3.9
  // reload rule, DECISIONS 276). Leaving the page stops the reads.
  const [rechecks] = useState(recheckLoop);
  useEffect(() => { rechecks.update(svc, list); }, [rechecks, svc, list]);
  useEffect(() => rechecks.pause, [rechecks]);

  if (!svc) {
    return <section className="card page-card"><h1 className="card-title">{t('nav.activity')}</h1><p className="muted">{t('activity.localOnly')}</p></section>;
  }

  // An empty local-operation list is not an empty account history. Wait for
  // moves and all storage reads before making that claim.
  const historyLoaded = svc.activity.readable && svc.move?.historyReadable !== false;
  const complete = !movesPending && historyLoaded && svc.activity.rejectedOnLoad === 0 && asideCount === 0 && !notKept;
  const exportEmpty = records.length === 0 && moves.length === 0 && storedCount === 0 && asideCount === 0;
  const showEmpty = !!account && !!hash && list.length === 0 && moveList.length === 0 && otherMoves.length === 0 && complete;

  const onExport = (): void => {
    let movesText = '[]', rows: UnreadableRow[];
    try {
      // Without a controller the saved moves are exported as stored, also on a config without a bridge (review S1 L1).
      movesText = svc.move ? svc.move.exportHistory() : encodeMoves(readStoredMoves(storage, svc.net).records);
      rows = collectUnreadable(svc);
    } catch { setExportMessage(t('activity.movesUnreadable')); return; }
    try {
      const text = JSON.stringify({ v: 2, network: svc.net.id, activity: JSON.parse(svc.activity.exportText()), moves: JSON.parse(movesText), ...partitionUnreadable(rows) });
      downloadJson(text, `polkapool-activity-${svc.net.id}.json`);
      setExportMessage([t('activity.exportRequested'), ...(!historyLoaded ? [t('activity.exportPartial')] : []),
        ...(rows.length > 0 ? [t('activity.exportUnreadable', { n: String(rows.length) })] : [])].join('\n'));
    } catch {
      setExportMessage(t('activity.exportFailed'));
    }
  };
  const onImport = async (file: File | undefined): Promise<void> => {
    if (!file || (router && !router.state.matches.some(({ route }) => route.path === 'activity'))) return;
    const version = ++importVersion.current;
    setReading(true); setImportMessage(null); setImportFailed(false); setImportAttempt(version);
    // Every check runs before anything is stored, so "Nothing was added" is true on each line.
    // No text from the file is ever shown.
    const fail = (key: 'tooLarge' | 'unreadable' | 'wrongNetwork' | 'wrongVersion', vars: Record<string, string> = {}): void => {
      setImportFailed(true); setFailedHere(true); setImportMessage(t(`activity.import.${key}`, vars));
    };
    let text: string;
    if (file.size > IMPORT_MAX_BYTES) {
      endRead(); fail('tooLarge', { size: `${IMPORT_MAX_BYTES / 1_000_000} MB` }); return;
    }
    try {
      text = await file.text();
    } catch {
      if (version !== importVersion.current) return;
      endRead(); fail('unreadable'); return;
    }
    if (version !== importVersion.current) return;
    endRead();
    // Losing services invalidates the version in the scope cleanup above.
    const current = importServices.current!;
    let bundle: unknown;
    try { bundle = JSON.parse(text); } catch { fail('unreadable'); return; }
    if (!Array.isArray(bundle)) {
      if (bundle === null || typeof bundle !== 'object') { fail('unreadable'); return; }
      const b = bundle as Record<string, unknown>;
      if (b.v !== 2) { fail('wrongVersion'); return; }
      if (b.network !== current.net.id) { fail('wrongNetwork', { network: current.net.label }); return; }
      if (!Array.isArray(b.activity) || !Array.isArray(b.moves)) { fail('unreadable'); return; }
      // The file's set-aside rows are kept here as they are, so a round trip loses none of them.
      const now = current.factories.now(), rows = UNREADABLE_FIELDS.flatMap((f) => rowsFromFile(b[f], f, now));
      const recovery = { added: 0, held: 0, refused: 0 };
      let keptLine: string | null = null;
      if (rows.length) {
        try {
          const { added, refused } = keepImported(current.factories.storage!, current.net.id, rows, now);
          recovery.added = added;
          recovery.held = rows.length - added - refused;
          recovery.refused = refused;
          if (refused > 0) keptLine = t('activity.importUnreadableCapped', { n: String(refused) });
        } catch {
          recovery.refused = rows.length;
          keptLine = t('activity.importUnreadableFailed');
        }
        setAsideTick((n) => n + 1);
      }
      const local = current.activity.importText(JSON.stringify(b.activity));
      // Moves need the controller. While it loads (or failed to), the readable ones wait instead of
      // counting as skipped, and the person is told to import the file again (review H1).
      const checked = current.net.bridge && !current.move ? parseMoves(JSON.stringify(b.moves), current.net) : null;
      const moved = current.move?.importHistory(JSON.stringify(b.moves)) ?? {
        added: 0, held: 0, full: 0, rejected: checked?.rejected ?? b.moves.length,
        duplicates: checked?.duplicates ?? 0, otherNetwork: checked?.otherNetwork ?? 0,
      };
      const lines = importLines(local, moved, recovery);
      if (checked?.records.length) lines.push(t('activity.importMovesWait'));
      if (keptLine) lines.push(keptLine);
      setImportMessage(lines.join('\n')); return;
    }
    setImportMessage(importLines(current.activity.importText(text)).join('\n'));
  };

  return (
    <section className="card page-card" aria-labelledby="activity-title">
      <div className="card-head">
        <h1 id="activity-title" className="card-title">{t('nav.activity')}</h1>
      </div>
      <p className="muted small">{t('activity.localOnly')}</p>
      {!account && (
        <div className="empty">
          <EmptyIcon kind="wallet" className="empty-icon" />
          <h2 className="empty-title">{t('activity.connectTitle')}</h2>
          <p className="muted">{t('activity.connectPrompt')}</p>
          <div className="empty-action activity-connect-action">
            <WalletConnectOptions wallet={svc.wallet} snapshot={w} primary />
          </div>
        </div>
      )}
      <div className="task-group backup">
        <div className="toolbar">
          <label className="btn btn-ghost btn-sm file">
            {t('activity.import')}
            <input ref={importInput} type="file" accept="application/json,.json" onChange={(e) => { void onImport(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          <button type="button" className="btn btn-ghost btn-sm" aria-describedby={exportEmpty ? undefined : "activity-export-scope activity-export-recovery"} onClick={onExport} disabled={exportEmpty}>{t('activity.export')}</button>
        </div>
        {!exportEmpty && <>
          <p id="activity-export-scope" className="muted small">{t('activity.exportScope')}</p>
          <p id="activity-export-recovery" className="muted small">{t('activity.exportRecovery')}</p>
        </>}
      </div>
      <div role="status" aria-live="polite" aria-label={t('activity.importStatus')}>
        {reading ? <p className="note">{t('activity.importReading')}</p>
          : importMessage?.split('\n').map((line) => <p key={`${importAttempt}:${line}`} className={importFailed ? 'note note-error' : 'note'}>{line}</p>)}
      </div>
      {reading && <button ref={cancelImport} type="button" className="btn btn-secondary btn-sm" onClick={() => {
        importVersion.current++; endRead(); setImportMessage(t('activity.importCancelled'));
      }}>{t('activity.cancelImport')}</button>}
      {account && <p className="muted small">{t('activity.forAccount', { address: shortAddress(account) })}</p>}
      {movesPending && (svc.moveLoadFailed
        ? <div className="note note-error"><p role="alert">{t('activity.movesLoadFailed')}</p><div className="row"><RetryLoadButton onRetry={svc.loadMove} className="btn btn-secondary btn-sm" /><ReloadPageButton className="btn btn-secondary btn-sm" /></div></div>
        : <p className="muted small" role="status">{t(!svc.session ? 'activity.movesConnecting' : 'activity.movesLoading')}</p>)}
      {asideCount !== null && asideCount > 0 && <p className="note note-warn" role="alert">{t('activity.unreadable', { n: String(asideCount) })}</p>}
      {asideCount === null && <p className="note note-warn" role="alert">{t('activity.historyIncomplete')}</p>}
      {notKept && <p className="note note-warn" role="alert">{t('activity.unreadableNotKept')}</p>}
      <ActivitySaveStatus key={svc.net.id} activity={svc.activity} move={svc.move} />
      {svc.move && <SwapRecoverySaveStatus key={`recovery:${svc.net.id}`} c={svc.move} />}
      {svc.activity.rejectedOnLoad > 0 && <p className="note note-warn">{t('activity.someUnreadable', { n: String(svc.activity.rejectedOnLoad) })}</p>}
      <div role="status" aria-live="polite" aria-label={t('activity.exportStatus')}>{exportMessage?.split('\n').map((l) => <p key={l} className="note">{l}</p>)}</div>
      {(nearCap(records.length, ACTIVITY_CAP) || nearCap(listed.length, MOVE_HISTORY_CAP)) && <p className="note">{t('activity.nearLimit', { max: String(ACTIVITY_CAP) })}</p>}
      <AccountHistory key={`${svc.net.id}:${account ?? ''}`} svc={svc} list={list} moves={moveList} others={otherMoves} complete={complete} showEmpty={showEmpty && !(importFailed && failedHere)} />
    </section>
  );
}

/** Filters are local to this account view; tracking and backups keep the full history. */
function AccountHistory({ svc, list, moves: own, others, complete, showEmpty }: {
  svc: AppServicesValue; list: readonly ActivityRecord[]; moves: readonly MoveRecord[]; others: readonly MoveRecord[]; complete: boolean; showEmpty: boolean;
}) {
  const [kind, setKind] = useState<ActivityFilter>('all'), [query, setQuery] = useState('');
  const [status, setStatus] = useState<ActivityStatusFilter>('all');
  const [order, setOrder] = useState<ActivityOrder>('newest');
  const [showOthers, setShowOthers] = useState(false);
  // Rows the person checked by hand stay in view, with their result, until any filter changes (UI-11 item 2).
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const keep = useCallback((id: string) => setKept((s) => (s.has(id) ? s : new Set(s).add(id))), []);
  // Each list shows fifty rows at a time; any filter change goes back to fifty (UI-18 4.1).
  const [localLimit, setLocalLimit] = useState(PAGE_SIZE), [moveLimit, setMoveLimit] = useState(PAGE_SIZE);
  const resetKept = (): void => { setKept((s) => (s.size === 0 ? s : new Set())); setLocalLimit(PAGE_SIZE); setMoveLimit(PAGE_SIZE); };
  // A deleted row or card that held focus hands it on once the list has re-rendered (UI-11 item 2b).
  useLayoutEffect(() => { runRescue(); });
  const moves = useMemo(() => (showOthers ? movesNewestFirst([...own, ...others]) : own), [showOthers, own, others]);
  const net = svc.net;
  const matchedLocal = useMemo(() => filterLocalActivity(list, net, kind, query, status, order), [list, net, kind, query, status, order]);
  const matchedMoves = useMemo(() => filterMoves(moves, net, kind, query, status, order), [moves, net, kind, query, status, order]);
  const fullLocal = useMemo(() => (kept.size === 0 ? matchedLocal : filterLocalActivity(list.filter((r) => matchedLocal.includes(r) || kept.has(r.id)), net, 'all', '', 'all', order)), [kept, list, matchedLocal, net, order]);
  const fullMoves = useMemo(() => (kept.size === 0 ? matchedMoves : filterMoves(moves.filter((r) => matchedMoves.includes(r) || kept.has(r.id)), net, 'all', '', 'all', order)), [kept, moves, matchedMoves, net, order]);
  const visibleLocal = useMemo(() => cutRows(fullLocal, localLimit, kept), [fullLocal, localLimit, kept]);
  const visibleMoves = useMemo(() => cutRows(fullMoves, moveLimit, kept), [fullMoves, moveLimit, kept]);
  const keptLocal = new Set(fullLocal.filter((r) => !matchedLocal.includes(r)).map((r) => r.id)), keptMoves = new Set(fullMoves.filter((r) => !matchedMoves.includes(r)).map((r) => r.id));
  const hasHistory = list.length + moves.length > 0, count = fullLocal.length + fullMoves.length;
  // The count is read aloud, so it follows typing 400 ms after the last key; a select or Clear is at once (UI-18 4.2).
  const [shownCount, setShownCount] = useState(count);
  const settledQuery = useRef(query), atOnce = useRef(false), [selects, setSelects] = useState(0);
  useEffect(() => {
    if (query === settledQuery.current || atOnce.current) { atOnce.current = false; settledQuery.current = query; setShownCount(count); return; }
    const timer = globalThis.setTimeout(() => { settledQuery.current = query; setShownCount(count); }, 400);
    return () => globalThis.clearTimeout(timer);
  }, [count, query, selects]);
  const localList = useRef<HTMLUListElement>(null), focusLocal = useRef(-1);
  useLayoutEffect(() => {
    if (focusLocal.current < 0) return;
    const row = localList.current?.children[focusLocal.current] as HTMLElement | undefined;
    focusLocal.current = -1; row?.focus();
  });
  const moreLocal = fullLocal.length - visibleLocal.length;
  const select = (apply: () => void) => (): void => { atOnce.current = true; setSelects((n) => n + 1); apply(); resetKept(); };
  return <>
    {others.length > 0 && <p className="muted small">{t('activity.otherMoves', { n: String(others.length) })}{' '}
      <button type="button" className="btn btn-ghost btn-sm" aria-expanded={showOthers} onClick={() => setShowOthers(!showOthers)}>{t(showOthers ? 'activity.hideOtherMoves' : 'activity.showOtherMoves')}</button></p>}
    {hasHistory && <>
      <div role="search" aria-label={t('activity.filterTitle')} className="activity-filters">
        <label><span className="small">{t('activity.search')}</span><input type="search" className="input" value={query} maxLength={200} autoComplete="off" placeholder={t('activity.searchHint')} onChange={(e) => { setQuery(e.currentTarget.value); resetKept(); }} /></label>
        <label><span className="small">{t('activity.type')}</span><select className="input" value={kind} onChange={(e) => { const v = e.currentTarget.value as ActivityFilter; select(() => setKind(v))(); }}>
          {(['all', 'swap', 'pool', 'poolAdd', 'poolRemove', 'move', 'moveIn', 'moveOut', 'approval'] as const).map((value) => <option key={value} value={value}>{t(`activity.type.${value}`)}</option>)}
        </select></label>
        <label><span className="small">{t('activity.status')}</span><select className="input" value={status} onChange={(e) => { const v = e.currentTarget.value as ActivityStatusFilter; select(() => setStatus(v))(); }}>
          {(['all', 'pending', 'completed', 'stopped'] as const).map((value) => <option key={value} value={value}>{t(`activity.status.${value}`)}</option>)}
        </select></label>
        <label><span className="small">{t('activity.order')}</span><select className="input" value={order} onChange={(e) => { const v = e.currentTarget.value as ActivityOrder; select(() => setOrder(v))(); }}>
          {(['newest', 'oldest'] as const).map((value) => <option key={value} value={value}>{t(`activity.order.${value}`)}</option>)}
        </select></label>
        <button type="button" className="btn btn-secondary btn-sm" onClick={select(() => { setKind('all'); setQuery(''); setStatus('all'); setOrder('newest'); })}>{t('activity.clearFilters')}</button>
      </div>
      <p className="small muted" role="status" aria-live="polite" aria-atomic="true" aria-label={t('activity.results')}>{t('activity.resultCount', { n: String(shownCount) })}</p>
    </>}
    {(svc.move || visibleMoves.length > 0) && <MoveHistory svc={svc} c={svc.move} records={visibleMoves} kept={keptMoves} onChecked={keep} more={{ hidden: fullMoves.length - visibleMoves.length, onMore: () => setMoveLimit((n) => n + PAGE_SIZE) }} />}
    {hasHistory && count === 0 && <div className="empty">
      <h2 className="empty-title">{t('activity.noMatches')}</h2>
      <p className="muted">{t(complete ? 'activity.noMatchesHint' : 'activity.noMatchesPartial')}</p>
    </div>}
    {showEmpty && (
      <div className="empty">
        <EmptyIcon kind="activity" className="empty-icon" />
        <h2 className="empty-title">{t('activity.emptyTitle')}</h2>
        <p className="muted">{t('activity.empty')}</p>
      </div>
    )}
    {visibleLocal.length > 0 && <section className="activity-section" aria-label={t('activity.localTitle')}>
      <h2 className="section-title" tabIndex={-1}>{t('activity.localTitle')}</h2>
      <ul ref={localList} className="activity">{visibleLocal.map((r) => <ActivityItem key={r.id} svc={svc} r={r} keptNote={keptLocal.has(r.id)} onChecked={keep} />)}</ul>
      {moreLocal !== 0 && <div className="row"><button type="button" className="btn btn-secondary btn-sm" onClick={() => { focusLocal.current = visibleLocal.length; setLocalLimit((n) => n + PAGE_SIZE); }}>{t('activity.showMore', { n: String(moreCount(fullLocal.length, visibleLocal.length)) })}</button></div>}
    </section>}
  </>;
}

/**
 * Every saved row this build cannot read, for the count and for Export: the
 * rows already set aside, then any still only in the moves, journey or
 * Activity store (before the Move controller has loaded, or when setting them
 * aside failed), each once. Throws when the storage cannot be read.
 */
function collectUnreadable(svc: AppServicesValue): UnreadableRow[] {
  const storage = svc.factories.storage, net = svc.net, now = svc.factories.now();
  if (!storage) return [];
  const journey = svc.hash ? unreadableJourney(storage, net, svc.hash) : null;
  const pending: NewUnreadableRow[] = [...readStoredMoves(storage, net).unreadable, ...(journey ? [journey] : []), ...svc.activity.unreadableOnLoad];
  return mergeUnreadable(readUnreadable(storage, net.id, now), pending, now).list;
}

const ActivityItem = memo(function ActivityItem({ svc, r, keptNote, onChecked }: { svc: AppServicesValue; r: ActivityRecord; keptNote: boolean; onChecked(id: string): void }) {
  const [note, setNote] = useState<string | null>(null);
  const row = useRef<HTMLLIElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  const [confirming, setConfirming] = useState(false), confirmId = useId();
  useRescueFocus(row);
  // Dismiss asks first; Keep record is the default and takes focus, and returns it to Dismiss.
  useEffect(() => {
    if (confirming) keep.current?.focus();
    else if (back.current) { back.current = false; dismiss.current?.focus(); }
  }, [confirming]);
  const keepRecord = (): void => { back.current = true; setConfirming(false); };
  const [checking, setChecking] = useState(false);
  const generation = useRef(0);
  const net = svc.net;
  const leg0 = r.legs[0];
  useEffect(() => {
    setNote(null); setChecking(false);
    return () => { generation.current++; };
  }, [svc.activity, svc.session, leg0.txHash, leg0.sentBlock]);
  const line = txLine({ name: r.state, ...(leg0.note ? { note: leg0.note } : {}), ...(leg0.error ? { failure: { code: leg0.error.code } } : {}) }, false);
  const amt = (k: string, asset: 'PDEX' | 'USDT', round: 'down' | 'up'): string | null => (r.amounts[k] ? amountText(net, BigInt(r.amounts[k] as string), asset, round) : null);
  const lineKey = r.unverified ? 'activity.unverified' : r.kind !== 'swap' && line.copyKey === 'tx.checkWallet' ? 'pool.tx.checkWallet' : line.copyKey;
  // The node can refuse the fee before any payment. Use the same quote and rounding as the tracker.
  const paid = amt('feePaid', 'PDEX', 'up');
  const refused = lineKey === 'err.needFee.main';
  const quote = refused && !paid ? amt('fee', 'PDEX', 'up') : null;
  const token = symbolOf(net, 'PDEX');
  const fee = paid ?? (refused ? token : t('value.unknown'));
  const { title, summary, from, to } = describeRecord(svc, r, amt);
  const details = detailLines(r).map(([k, v]) => `${hasCopy(k) ? tKey(k) : k}: ${v}`).join('\n');
  const explorer = r.unverified || !isFinal(r.state) ? null : polkadexTxUrl(net, leg0.txHash, leg0.blockNumber);
  const onCheck = async (): Promise<void> => {
    const request = ++generation.current;
    onChecked(r.id);
    setChecking(true); setNote(t('activity.checking'));
    const res = await recheckActivity(svc, r);
    if (request !== generation.current) return;
    setChecking(false);
    const keys = { found: 'activity.found', expired: 'activity.notFoundExpired', notFound: 'activity.notFound', error: 'activity.checkFailed', stale: 'activity.checkStale', unchanged: 'activity.checkUnchanged' } as const;
    setNote(t(keys[res]));
  };
  return (
    <li className="activity-item" ref={row} tabIndex={-1}>
      <div className="activity-head">
        <span className="pair-icons" aria-hidden="true">
          <TokenIcon asset={from} size={24} />
          <TokenIcon asset={to} size={24} className="pair-second" />
        </span>
        <span className="activity-title">{title}</span>
        <span className={`badge-tone tone-${r.unverified ? 'progress' : line.tone}`}>{quote ? t('activity.feeQuote', { token, fee: quote }) : tKey(lineKey, { ...limitVars(net), fee, amount: t('value.unknown'), asset: symbolOf(net, from), code: r.legs[0].error?.code ?? r.supportCode, max: t('value.unknown'), min: t('value.unknown'), limit: t('value.unknown') })}</span>
      </div>
      <p className="activity-amounts">{summary}</p>
      <p className="muted small">{t('activity.when', { time: dateTimeText(r.createdMs) })} {t('activity.supportCode', { code: r.supportCode })}</p>
      {confirming
        ? <div role="group" aria-labelledby={confirmId} className="row" onKeyDown={(e) => { if (!e.nativeEvent.isComposing && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); keepRecord(); } }}>
          <p id={confirmId} className="small">{t('activity.dismissConfirm')}</p>
          <button type="button" ref={keep} className="btn btn-ghost btn-sm" onClick={keepRecord}>{t('activity.dismissNo')}</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => { svc.activity.remove(r.id); }}>{t('activity.dismissYes')}</button>
        </div>
        : <div className="row">
          {r.legs[0].txHash && r.legs[0].sentBlock !== undefined && svc.session && (
            <button type="button" className="btn btn-ghost btn-sm" disabled={checking} onClick={() => { void onCheck(); }}>{t('activity.verify')}</button>
          )}
          {dismissible(r) && (
            <button type="button" ref={dismiss} className="btn btn-ghost btn-sm" onClick={() => setConfirming(true)}>{t('activity.dismiss')}</button>
          )}
          <CopyDetails value={details} />
          {explorer && <a className="btn btn-ghost btn-sm" href={explorer} target="_blank" rel="noopener noreferrer">{t('explorer.viewTx')} <span className="sr-only">{t('shell.newTab')}</span></a>}
        </div>}
      <div role="status" aria-label={t('activity.checkStatus')} aria-live="polite" className="small">{note && <p>{note}</p>}</div>
      {keptNote && <p className="muted small">{t('activity.keptByCheck')}</p>}
    </li>
  );
});

type Amt = (k: string, asset: 'PDEX' | 'USDT', round: 'down' | 'up') => string | null;

/** The title, the amounts line and the two token marks of one record. */
function describeRecord(svc: AppServicesValue, r: ActivityRecord, amt: Amt): { title: string; summary: string; from: 'PDEX' | 'USDT'; to: 'PDEX' | 'USDT' } {
  const net = svc.net;
  const unknown = t('value.unknown');
  if (r.kind === 'swap' && r.pair) {
    const p = r.pair;
    const paid = amt('inActual', p.from, 'up');
    const received = amt('outActual', p.to, 'down');
    const planned = p.kind === 'exactIn'
      ? t('activity.plannedIn', { pay: amt('in', p.from, 'up') ?? unknown, min: amt('outMin', p.to, 'down') ?? unknown })
      : t('activity.plannedOut', { receive: amt('out', p.to, 'down') ?? unknown, max: amt('inMax', p.from, 'up') ?? unknown });
    return {
      title: t('activity.swapLine', { from: symbolOf(net, p.from), to: symbolOf(net, p.to) }),
      summary: paid && received ? t('activity.actual', { paid, received }) : planned,
      from: p.from, to: p.to,
    };
  }
  const shares = (k: string): string | null => (r.amounts[k] ? sharesOf(BigInt(r.amounts[k] as string)) : null);
  const add = r.kind === 'poolAdd';
  const pdexA = amt('pdexActual', 'PDEX', add ? 'up' : 'down');
  const usdtA = amt('usdtActual', 'USDT', add ? 'up' : 'down');
  const sharesA = shares('sharesActual');
  const actual = pdexA && usdtA && sharesA;
  let summary: string;
  if (add) {
    summary = actual
      ? t('activity.poolAddActual', { pdex: pdexA, usdt: usdtA, shares: sharesA })
      : t('activity.poolAddPlanned', { pdex: amt('pdex', 'PDEX', 'up') ?? unknown, usdt: amt('usdt', 'USDT', 'up') ?? unknown });
  } else {
    summary = actual
      ? t('activity.poolRemoveActual', { pdex: pdexA, usdt: usdtA, shares: sharesA })
      : t('activity.poolRemovePlanned', { shares: shares('shares') ?? unknown, pdex: amt('pdexMin', 'PDEX', 'down') ?? unknown, usdt: amt('usdtMin', 'USDT', 'down') ?? unknown });
  }
  return { title: t(add ? 'activity.poolAddLine' : 'activity.poolRemoveLine'), summary, from: 'PDEX', to: 'USDT' };
}
