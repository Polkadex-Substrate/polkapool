// The saved moves and the progress of one move. Shown on the Activity page
// and in the Move screen. No Ethereum code here (FR-W2): this file is part of
// the first load, so it only reads the controller it is handed.
import { useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { t, tKey } from '../../copy/en.ts';
import type { AppServicesValue } from '../../ui/AppServices.tsx';
import { toDecimalString } from '../../core/amounts/format.ts';
import { symbolOf } from '../swap/format.ts';
import { sameAccount } from '../../core/encoding/ss58.ts';
import type { MoveController, MoveRecord } from './controller.ts';
import { deliveryWindowElapsed } from './shared.ts';
import { validMoveWindow } from './history.ts';
import { AddressLine } from './AddressLine.tsx';
import { explorerTxUrl } from './explorer.ts';

export function MoveHistory({ svc, c }: { svc: AppServicesValue; c: MoveController }) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot, c.getSnapshot);
  const account = s.account, hash = svc.hash;
  if (!account || !hash) return null;
  const records = s.history.filter((r) => sameAccount(r.form.direction === 'in' ? r.recipient : r.sender, account, hash));
  return <section aria-label={t('move.historyTitle')}>
    {records.map((r) => <MoveProgress key={r.id} svc={svc} c={c} record={r} />)}
  </section>;
}

function windowText(seconds: number): string {
  if (seconds % 3600 !== 0) return t(seconds === 1 ? 'move.windowSecond' : 'move.windowSeconds', { seconds: String(seconds) });
  return t(seconds === 3600 ? 'move.windowHour' : 'move.expiryValue', { hours: String(seconds / 3600) });
}

export function MoveProgress({ svc, c, record }: { svc: AppServicesValue; c: MoveController; record?: MoveRecord }) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot, c.getSnapshot), r = record ?? s.record;
  const [hash, setHash] = useState('');
  if (!r) return null;
  const sourceUrl = r.hash && r.form.direction === 'in' && svc.net.bridge ? explorerTxUrl({ explorerUrl: svc.net.bridge.explorerUrl }, r.hash) : null;
  const windowSeconds = validMoveWindow(r.timeoutSeconds) ? r.timeoutSeconds : null;
  const elapsed = deliveryWindowElapsed(r, svc.factories.now());
  return <div className="move-progress" role="status" aria-live="polite">
    <h2>{t('move.progressTitle')}</h2>
    <p>{tKey(`move.state.${r.state}`)}</p>
    {r.sell && ['delivery', 'delivered'].includes(r.state) && <p>{r.sell.leftover === null ? t('move.sell.leftoverUnknown')
      : t('move.sell.leftover', { amount: `${toDecimalString(BigInt(r.sell.leftover), r.route.localDecimals)} ${symbolOf(svc.net, 'USDT')}` })}</p>}
    {r.state === 'delivery' && (windowSeconds === null
      ? <p className="muted">{t('move.windowUnknownNote')}</p>
      : elapsed
      ? <><p className="issue issue-block">{t('move.expired', { window: windowText(windowSeconds) })}</p><Link to="/help">{t('help.q.expired')}</Link></>
      : <p className="muted">{t(svc.factories.now() - r.created > 3600_000 ? 'move.delayed' : 'move.wait')}</p>)}
    <dl className="kv">
      {!r.approval && <div><dt>{t('move.reviewedWindow')}</dt><dd>{windowSeconds === null ? t('move.windowUnknown') : windowText(windowSeconds)}</dd></div>}
      <div><dt>{t('move.receivingWallet')}</dt><dd><AddressLine address={r.recipient} explorer={svc.net.bridge ? { url: svc.net.bridge.explorerUrl, name: svc.net.bridge.explorerName } : null} /></dd></div>
      <div><dt>{t('move.reference')}</dt><dd className="move-address">{r.hash ?? t('value.unknown')}</dd></div>
      {r.commitment && <div><dt>{t('move.deliveryReference')}</dt><dd className="move-address">{r.commitment}</dd></div>}
    </dl>
    {sourceUrl && <a href={sourceUrl} target="_blank" rel="noopener noreferrer">{t('move.viewSource')}</a>}
    {r.state === 'unknown' && !r.hash && <div><label>{t('move.recoverHash')}<input className="input" value={hash} onChange={(e) => setHash(e.target.value)} /></label><button className="btn btn-secondary" onClick={() => c.recoverHash(hash, r.id)}>{t('move.recover')}</button></div>}
    <button className="btn btn-secondary" onClick={() => void c.poll(r.id)}>{t('move.recheck')}</button>
  </div>;
}
