import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { hasCopy, t, tKey } from '../../copy/en.ts';
import { useAppServices, type AppServicesValue } from '../../ui/AppServices.tsx';
import { detailLines, forAccount, needsRecheck, type ActivityRecord } from '../../core/activity/activity.ts';
import { sameAccount } from '../../core/encoding/ss58.ts';
import { txStep } from '../../core/lifecycle/txMachine.ts';
import { mapFailureCode } from '../../core/errors/polkadexErrors.ts';
import { txLine } from '../../core/swap/txView.ts';
import { amountText, shortAddress, symbolOf } from '../swap/format.ts';
import { useWalletSnapshot } from '../swap/WalletBar.tsx';

const noSub = (): (() => void) => () => {};
const empty: ActivityRecord[] = [];

/**
 * Activity v1 (PRD FR-H1 to FR-H4, J6): swaps started from this browser,
 * newest first, each with a status that survives a reload, a support code and
 * "Copy details". Status comes from the network by transaction hash, never
 * from a server of ours: records still in progress are re-checked once when
 * the page opens, and any record can be checked again by hand.
 */
export function ActivityPage() {
  const svc = useAppServices();
  const records = useSyncExternalStore(svc ? svc.activity.subscribe : noSub, svc ? svc.activity.getSnapshot : () => empty, svc ? svc.activity.getSnapshot : () => empty);
  const w = useWalletSnapshot(svc?.wallet ?? null);
  const [message, setMessage] = useState<string | null>(null);
  const checked = useRef(new Set<string>());

  const account = w?.selected?.address ?? null;
  const hash = svc?.hash ?? null;
  const list = account && hash ? forAccount(records, account, (a, b) => sameAccount(a, b, hash)) : records;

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
    return <section className="card"><h1>{t('nav.activity')}</h1><p>{t('activity.localOnly')}</p></section>;
  }

  const onExport = (): void => {
    try {
      const blob = new Blob([svc.activity.exportText()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `polkadex-swap-activity-${svc.net.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setMessage(t('activity.exportFailed'));
    }
  };
  const onImport = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    const text = await file.text().catch(() => '');
    const r = svc.activity.importText(text);
    setMessage(t('activity.imported', { added: String(r.added), skipped: String(r.rejected) }));
  };

  return (
    <section className="card" aria-labelledby="activity-title">
      <h1 id="activity-title">{t('nav.activity')}</h1>
      <p>{t('activity.localOnly')}</p>
      {!svc.activity.readable && <p className="note">{t('activity.unsavable')}</p>}
      {svc.activity.rejectedOnLoad > 0 && <p className="note">{t('activity.someUnreadable', { n: String(svc.activity.rejectedOnLoad) })}</p>}
      {account && <p className="hint">{t('activity.forAccount', { address: shortAddress(account) })}</p>}
      <div className="row">
        <button type="button" className="secondary" onClick={onExport} disabled={records.length === 0}>{t('activity.export')}</button>
        <label className="secondary file">
          {t('activity.import')}
          <input type="file" accept="application/json,.json" onChange={(e) => { void onImport(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
      </div>
      <div role="status" aria-live="polite">{message && <p>{message}</p>}</div>
      {list.length === 0 ? <p>{t('activity.empty')}</p> : (
        <ul className="activity">
          {list.map((r) => <ActivityItem key={r.id} svc={svc} r={r} />)}
        </ul>
      )}
    </section>
  );
}

async function recheck(svc: AppServicesValue, r: ActivityRecord): Promise<'found' | 'notFound' | 'expired' | 'error'> {
  const leg = r.legs[0];
  if (!svc.session || !leg.txHash || leg.sentBlock === undefined) return 'error';
  try {
    const v = await svc.session.verify(leg.txHash, leg.sentBlock);
    const state0 = { name: r.state };
    const ev = v.found
      ? { type: 'recheck' as const, result: { found: true as const, finalized: v.finalized, blockHash: v.blockHash, outcome: v.outcome } }
      : { type: 'recheck' as const, result: { found: false as const, eraExpired: v.eraExpired } };
    // A record left in 'signing' (the page closed while the wallet was open) is treated as sent.
    const base = state0.name === 'signing' ? { name: 'broadcast' as const } : state0;
    const next = txStep(base, ev);
    const amounts = { ...r.amounts };
    if (v.found && v.swap) { amounts.inActual = v.swap.amountIn.toString(); amounts.outActual = v.swap.amountOut.toString(); }
    if (v.found && v.feePaid !== null) amounts.feePaid = v.feePaid.toString();
    const legNext = { ...leg, state: next.name, ...(v.found ? { blockHash: v.blockHash, blockNumber: v.blockNumber } : {}),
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
  const line = txLine({ name: r.state, ...(r.legs[0].error ? { failure: { code: r.legs[0].error.code } } : {}) }, false);
  const amt = (k: string, asset: 'PDEX' | 'USDT', round: 'down' | 'up'): string | null => (r.amounts[k] ? amountText(net, BigInt(r.amounts[k] as string), asset, round) : null);
  const paid = amt('inActual', r.pair.from, 'up');
  const received = amt('outActual', r.pair.to, 'down');
  const planned = r.pair.kind === 'exactIn'
    ? t('activity.plannedIn', { pay: amt('in', r.pair.from, 'up') ?? t('value.unknown'), min: amt('outMin', r.pair.to, 'down') ?? t('value.unknown') })
    : t('activity.plannedOut', { receive: amt('out', r.pair.to, 'down') ?? t('value.unknown'), max: amt('inMax', r.pair.from, 'up') ?? t('value.unknown') });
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
      <p className="activity-head">
        {t('activity.swapLine', { from: symbolOf(net, r.pair.from), to: symbolOf(net, r.pair.to) })}
        {' '}
        <span className={`tone-${line.tone}`}>{tKey(line.copyKey, { fee: amt('feePaid', 'PDEX', 'up') ?? t('value.unknown'), amount: t('value.unknown'), asset: symbolOf(net, r.pair.from), code: r.legs[0].error?.code ?? r.supportCode, max: t('value.unknown'), min: t('value.unknown'), limit: t('value.unknown') })}</span>
      </p>
      <p>{paid && received ? t('activity.actual', { paid, received }) : planned}</p>
      <p className="hint">{t('activity.when', { time: new Date(r.createdMs).toLocaleString() })} {t('activity.supportCode', { code: r.supportCode })}</p>
      <div className="row">
        <button type="button" className="secondary" onClick={() => { void onCopy(); }}>{t('activity.copy')}</button>
        {r.legs[0].txHash && r.legs[0].sentBlock !== undefined && svc.session && (
          <button type="button" className="secondary" onClick={() => { void onCheck(); }}>{t('activity.verify')}</button>
        )}
      </div>
      <div role="status" aria-live="polite">
        {note && <p>{note}</p>}
        {copied === 'ok' && <p>{t('activity.copied')}</p>}
        {copied === 'shown' && <pre className="call">{details}</pre>}
      </div>
    </li>
  );
}
