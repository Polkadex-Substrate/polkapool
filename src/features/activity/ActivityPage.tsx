import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { hasCopy, t, tKey } from '../../copy/en.ts';
import { ReloadPageButton } from '../../ui/reload.tsx';
import { useAppServices, type AppServicesValue } from '../../ui/AppServices.tsx';
import { detailLines, dismissible, forAccount, markStuck, needsRecheck, stuckAfterMs, type ActivityRecord } from '../../core/activity/activity.ts';
import { sameAccount } from '../../core/encoding/ss58.ts';
import { txStep } from '../../core/lifecycle/txMachine.ts';
import { mapFailureCode } from '../../core/errors/polkadexErrors.ts';
import { txLine } from '../../core/swap/txView.ts';
import { amountText, shortAddress, symbolOf } from '../swap/format.ts';
import { poolResult } from '../../core/pool/plan.ts';
import { sharesOf } from '../pool/view.ts';
import { WalletConnectOptions, useWalletSnapshot } from '../../ui/WalletMenu.tsx';
import { EmptyIcon, TokenIcon } from '../../ui/icons.tsx';
import { MoveHistory } from '../bridge/MoveRecords.tsx';
import type { MoveRecord } from '../bridge/controller.ts';
import { readStoredMoves, unreadableJourney } from '../bridge/shared.ts';
import { encodeMoves, movesForAccount, parseMoves } from '../bridge/history.ts';
import { filterLocalActivity, filterMoves, type ActivityFilter } from './filter.ts';
import {
  keepImported, mergeUnreadable, partitionUnreadable, readUnreadable, rowsFromFile, UNREADABLE_FIELDS, type NewUnreadableRow, type UnreadableRow,
} from '../../core/storage/unreadable.ts';

/** Polkadex block time used to turn the mortality window into a duration. */
const BLOCK_MS = 12_000;

const noSub = (): (() => void) => () => {};
const empty: ActivityRecord[] = [];
const noMoves: MoveRecord[] = [];

/**
 * Activity v1 (PRD FR-H1 to FR-H4, J6): swaps and pool deposits and
 * withdrawals started from this browser,
 * newest first, each with a status that survives a reload, a support code and
 * "Copy details". Status comes from the network by transaction hash, never
 * from a server of ours: records still in progress are re-checked once when
 * the page opens, and any record can be checked again by hand.
 *
 * Records are shown for the connected account only; with no account
 * connected the page asks for one instead of listing every account's swaps.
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
  // How many saved moves Export can carry without the controller; null when the storage cannot be read
  // (Export then stays enabled so a click says why it stops instead of writing a file without them).
  const stored = useMemo((): number | null => {
    if (!net) return 0;
    try { return readStoredMoves(storage, net).records.length; } catch { return null; }
  }, [storage, net, moves]);
  const storedCount = movesPending ? stored : 0;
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
  const [message, setMessage] = useState<string | null>(null);
  const checked = useRef(new Set<string>());

  const account = w?.selected?.address ?? null;
  const hash = svc?.hash ?? null;
  const list = account && hash ? forAccount(records, account, (a, b) => sameAccount(a, b, hash)) : empty;
  const moveList = movesForAccount(moves, account, hash);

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

  // Re-check in-progress records once per visit (LLD 3.9 reload rule).
  useEffect(() => {
    if (!svc?.session) return;
    for (const r of list) {
      if (needsRecheck(r) && !checked.current.has(r.id)) {
        checked.current.add(r.id);
        void recheck(svc, r);
      }
    }
  }, [svc, list]);

  if (!svc) {
    return <section className="card page-card"><h1 className="card-title">{t('nav.activity')}</h1><p className="muted">{t('activity.localOnly')}</p></section>;
  }

  // An empty local-operation list is not an empty account history. Wait for
  // moves and all storage reads before making that claim.
  const complete = !movesPending && svc.activity.readable && svc.activity.rejectedOnLoad === 0 && asideCount === 0 && !notKept;
  const showEmpty = !!account && !!hash && list.length === 0 && moveList.length === 0 && complete;

  const onExport = (): void => {
    let movesText = '[]', rows: UnreadableRow[];
    try {
      if (svc.move) movesText = svc.move.exportHistory();
      else if (movesPending) movesText = encodeMoves(readStoredMoves(storage, svc.net).records);
      rows = collectUnreadable(svc);
    } catch { setMessage(t('activity.movesUnreadable')); return; }
    try {
      const text = JSON.stringify({ v: 2, network: svc.net.id, activity: JSON.parse(svc.activity.exportText()), moves: JSON.parse(movesText), ...partitionUnreadable(rows) });
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `polkapool-activity-${svc.net.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
      if (rows.length > 0) setMessage(t('activity.exportUnreadable', { n: String(rows.length) }));
    } catch {
      setMessage(t('activity.exportFailed'));
    }
  };
  const onImport = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    let text: string;
    try {
      if (file.size > 2_000_000) throw new Error('size');
      text = await file.text();
    } catch {
      setMessage(t('activity.imported', { added: '0', skipped: '1' })); return;
    }
    let bundle: unknown;
    try { bundle = JSON.parse(text); } catch { /* legacy parser reports the rejected input */ }
    if (bundle && typeof bundle === 'object' && !Array.isArray(bundle)) {
      const b = bundle as Record<string, unknown>;
      if (b.v !== 2 || b.network !== svc.net.id || !Array.isArray(b.activity) || !Array.isArray(b.moves)) {
        setMessage(t('activity.imported', { added: '0', skipped: '1' })); return;
      }
      // The file's set-aside rows are kept here as they are, so a round trip loses none of them.
      const now = svc.factories.now(), rows = UNREADABLE_FIELDS.flatMap((f) => rowsFromFile(b[f], f, now));
      let keptLine: string | null = null;
      if (rows.length) {
        try {
          const { refused } = keepImported(storage!, svc.net.id, rows, now);
          if (refused > 0) keptLine = t('activity.importUnreadableCapped', { n: String(refused) });
        } catch { keptLine = t('activity.importUnreadableFailed'); } // no storage throws here too
        setAsideTick((n) => n + 1);
      }
      const local = svc.activity.importText(JSON.stringify(b.activity));
      // Moves need the controller. While it loads (or failed to), the readable ones wait instead of
      // counting as skipped, and the person is told to import the file again (review H1).
      const checked = movesPending ? parseMoves(JSON.stringify(b.moves), svc.net) : null;
      const moved = svc.move?.importHistory(JSON.stringify(b.moves)) ?? { added: 0, rejected: checked ? checked.rejected : b.moves.length };
      const line = t('activity.imported', { added: String(local.added + moved.added), skipped: String(local.rejected + moved.rejected) });
      setMessage([line, ...(checked?.records.length ? [t('activity.importMovesWait')] : []), ...(keptLine ? [keptLine] : [])].join('\n')); return;
    }
    const r = svc.activity.importText(text);
    setMessage(t('activity.imported', { added: String(r.added), skipped: String(r.rejected) }));
  };

  return (
    <section className="card page-card" aria-labelledby="activity-title">
      <div className="card-head">
        <h1 id="activity-title" className="card-title">{t('nav.activity')}</h1>
        <div className="toolbar">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onExport} disabled={records.length === 0 && moves.length === 0 && storedCount === 0 && asideCount === 0}>{t('activity.export')}</button>
          <label className="btn btn-ghost btn-sm file">
            {t('activity.import')}
            <input type="file" accept="application/json,.json" onChange={(e) => { void onImport(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
        </div>
      </div>
      <p className="muted small">{t('activity.localOnly')}</p>
      {account && <p className="muted small">{t('activity.forAccount', { address: shortAddress(account) })}</p>}
      {movesPending && (svc.moveLoadFailed
        ? <div className="note note-warn"><p role="alert">{t('activity.movesLoadFailed')}</p><div className="row"><button type="button" className="btn btn-secondary btn-sm" onClick={svc.loadMove}>{t('move.retryLoad')}</button><ReloadPageButton className="btn btn-secondary btn-sm" /></div></div>
        : <p className="muted small" role="status">{t(!svc.session ? 'activity.movesConnecting' : 'activity.movesLoading')}</p>)}
      {asideCount !== null && asideCount > 0 && <p className="note note-warn" role="alert">{t('activity.unreadable', { n: String(asideCount) })}</p>}
      {asideCount === null && <p className="note note-warn" role="alert">{t('activity.historyIncomplete')}</p>}
      {notKept && <p className="note note-warn" role="alert">{t('activity.unreadableNotKept')}</p>}
      {!svc.activity.readable && <p className="note note-warn">{t('activity.unsavable')}</p>}
      {svc.activity.rejectedOnLoad > 0 && <p className="note note-warn">{t('activity.someUnreadable', { n: String(svc.activity.rejectedOnLoad) })}</p>}
      <div role="status" aria-live="polite">{message?.split('\n').map((l) => <p key={l} className="note">{l}</p>)}</div>
      {!account && (
        <div className="empty">
          <EmptyIcon kind="wallet" className="empty-icon" />
          <h2 className="empty-title">{t('activity.connectTitle')}</h2>
          <p className="muted">{t('activity.connectPrompt')}</p>
          <div className="empty-action">
            <WalletConnectOptions wallet={svc.wallet} snapshot={w} />
          </div>
        </div>
      )}
      {account && <AccountHistory key={`${svc.net.id}:${account}`} svc={svc} list={list} moves={moveList} complete={complete} showEmpty={showEmpty} />}
    </section>
  );
}

/** Filters are local to this account view; tracking and backups keep the full history. */
function AccountHistory({ svc, list, moves, complete, showEmpty }: {
  svc: AppServicesValue; list: readonly ActivityRecord[]; moves: readonly MoveRecord[]; complete: boolean; showEmpty: boolean;
}) {
  const [kind, setKind] = useState<ActivityFilter>('all'), [query, setQuery] = useState('');
  const visibleLocal = filterLocalActivity(list, svc.net, kind, query), visibleMoves = filterMoves(moves, svc.net, kind, query);
  const hasHistory = list.length + moves.length > 0, count = visibleLocal.length + visibleMoves.length;
  return <>
    {hasHistory && <>
      <div role="search" aria-label={t('activity.filterTitle')} className="activity-filters">
        <label><span className="small">{t('activity.search')}</span><input type="search" className="input" value={query} maxLength={200} autoComplete="off" placeholder={t('activity.searchHint')} onChange={(e) => setQuery(e.currentTarget.value)} /></label>
        <label><span className="small">{t('activity.type')}</span><select className="input" value={kind} onChange={(e) => setKind(e.currentTarget.value as ActivityFilter)}>
          {(['all', 'swap', 'pool', 'move'] as const).map((value) => <option key={value} value={value}>{t(`activity.type.${value}`)}</option>)}
        </select></label>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setKind('all'); setQuery(''); }}>{t('activity.clearFilters')}</button>
      </div>
      <p className="small muted" role="status" aria-live="polite" aria-atomic="true" aria-label={t('activity.results')}>{t('activity.resultCount', { n: String(count) })}</p>
    </>}
    {svc.move && <MoveHistory svc={svc} c={svc.move} records={visibleMoves} />}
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
      <h2 className="section-title">{t('activity.localTitle')}</h2>
      <ul className="activity">{visibleLocal.map((r) => <ActivityItem key={r.id} svc={svc} r={r} />)}</ul>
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

async function recheck(svc: AppServicesValue, r: ActivityRecord): Promise<'found' | 'notFound' | 'expired' | 'error'> {
  const leg = r.legs[0];
  if (!svc.session || !leg.txHash || leg.sentBlock === undefined) return 'error';
  try {
    const v = await svc.session.verify(leg.txHash, leg.sentBlock);
    const state0 = { name: r.state, ...(leg.note ? { note: leg.note } : {}) };
    const ev = v.found
      ? { type: 'recheck' as const, result: { found: true as const, finalized: v.finalized, blockHash: v.blockHash, outcome: v.outcome } }
      : { type: 'recheck' as const, result: { found: false as const, eraExpired: v.eraExpired } };
    // A record left in 'signing' (the page closed while the wallet was open) is treated as sent.
    const base = state0.name === 'signing' ? { name: 'broadcast' as const } : state0;
    const next = txStep(base, ev);
    const amounts = { ...r.amounts };
    if (v.found && v.swap && r.kind === 'swap') { amounts.inActual = v.swap.amountIn.toString(); amounts.outActual = v.swap.amountOut.toString(); }
    if (v.found && v.liquidity && r.kind !== 'swap') {
      const res = poolResult({ kind: r.kind === 'poolAdd' ? 'add' : 'remove', pair: [svc.net.assets.PDEX.kind, svc.net.assets.USDT?.kind ?? 'Native'], lpTokenId: svc.net.pool.lpTokenId }, v.liquidity);
      if (res.kind === 'amounts') { amounts.pdexActual = res.pdex.toString(); amounts.usdtActual = res.usdt.toString(); amounts.sharesActual = res.shares.toString(); }
    }
    if (v.found && v.feePaid !== null) amounts.feePaid = v.feePaid.toString();
    const { note: _was, ...legRest } = leg;
    const legNext = { ...legRest, state: next.name, ...(next.note ? { note: next.note } : {}), ...(v.found ? { blockHash: v.blockHash, blockNumber: v.blockNumber } : {}),
      ...(next.failure ? { error: { code: next.failure.code, copyKey: mapFailureCode(next.failure.code).main } } : {}) };
    svc.activity.upsert({ ...r, state: next.name, updatedMs: svc.factories.now(), legs: [legNext], amounts });
    return v.found ? 'found' : v.eraExpired ? 'expired' : 'notFound';
  } catch {
    return 'error';
  }
}

function ActivityItem({ svc, r }: { svc: AppServicesValue; r: ActivityRecord }) {
  const [note, setNote] = useState<string | null>(null);
  const [copied, setCopied] = useState<'ok' | 'shown' | null>(null);
  const net = svc.net;
  const leg0 = r.legs[0];
  const line = txLine({ name: r.state, ...(leg0.note ? { note: leg0.note } : {}), ...(leg0.error ? { failure: { code: leg0.error.code } } : {}) }, false);
  const amt = (k: string, asset: 'PDEX' | 'USDT', round: 'down' | 'up'): string | null => (r.amounts[k] ? amountText(net, BigInt(r.amounts[k] as string), asset, round) : null);
  const lineKey = r.kind !== 'swap' && line.copyKey === 'tx.checkWallet' ? 'pool.tx.checkWallet' : line.copyKey;
  const { title, summary, from, to } = describeRecord(svc, r, amt);
  const details = detailLines(r).map(([k, v]) => `${hasCopy(k) ? tKey(k) : k}: ${v}`).join('\n');
  const onCopy = async (): Promise<void> => {
    try { await navigator.clipboard.writeText(details); setCopied('ok'); } catch { setCopied('shown'); }
  };
  const onCheck = async (): Promise<void> => {
    setNote(t('activity.checking'));
    const res = await recheck(svc, r);
    setNote(res === 'found' ? t('activity.found') : res === 'expired' ? t('activity.notFoundExpired') : res === 'notFound' ? t('activity.notFound') : t('activity.checkFailed'));
  };
  return (
    <li className="activity-item">
      <div className="activity-head">
        <span className="pair-icons" aria-hidden="true">
          <TokenIcon asset={from} size={24} />
          <TokenIcon asset={to} size={24} className="pair-second" />
        </span>
        <span className="activity-title">{title}</span>
        <span className={`badge-tone tone-${line.tone}`}>{tKey(lineKey, { fee: amt('feePaid', 'PDEX', 'up') ?? t('value.unknown'), amount: t('value.unknown'), asset: symbolOf(net, from), code: r.legs[0].error?.code ?? r.supportCode, max: t('value.unknown'), min: t('value.unknown'), limit: t('value.unknown') })}</span>
      </div>
      <p className="activity-amounts">{summary}</p>
      <p className="muted small">{t('activity.when', { time: new Date(r.createdMs).toLocaleString() })} {t('activity.supportCode', { code: r.supportCode })}</p>
      <div className="row">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => { void onCopy(); }}>{t('activity.copy')}</button>
        {r.legs[0].txHash && r.legs[0].sentBlock !== undefined && svc.session && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { void onCheck(); }}>{t('activity.verify')}</button>
        )}
        {dismissible(r) && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { svc.activity.remove(r.id); }}>{t('activity.dismiss')}</button>
        )}
      </div>
      <div role="status" aria-live="polite" className="small">
        {note && <p>{note}</p>}
        {copied === 'ok' && <p>{t('activity.copied')}</p>}
        {copied === 'shown' && <pre className="call">{details}</pre>}
      </div>
    </li>
  );
}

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
