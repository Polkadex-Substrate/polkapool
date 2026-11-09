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
import { moveExpired } from './shared.ts';
import { AddressLine } from './AddressLine.tsx';
import { explorerTxUrl } from './explorer.ts';
import { supportCodeOf } from '../../core/activity/activity.ts';

export function MoveHistory({ svc, c }: { svc: AppServicesValue; c: MoveController }) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot, c.getSnapshot);
  const account = s.account, hash = svc.hash;
  if (!account || !hash) return null;
  const records = s.history.filter((r) => sameAccount(r.form.direction === 'in' ? r.recipient : r.sender, account, hash));
  return <section aria-label={t('move.historyTitle')}>
    {records.map((r) => <MoveProgress key={r.id} svc={svc} c={c} record={r} />)}
  </section>;
}

export function MoveProgress({ svc, c, record }: { svc: AppServicesValue; c: MoveController; record?: MoveRecord }) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot, c.getSnapshot), r = record ?? s.record;
  const [hash, setHash] = useState('');
  if (!r) return null;
  const sourceUrl = r.hash && r.form.direction === 'in' && svc.net.bridge ? explorerTxUrl({ explorerUrl: svc.net.bridge.explorerUrl }, r.hash) : null;
  const windowSeconds = svc.net.bridge?.timeoutSeconds ?? null;
  // Timeout 0 (testnet): no deadline, so no expiry and no refund path; say what to do instead.
  const noDeadline = windowSeconds === 0;
  const expired = windowSeconds !== null && moveExpired(r, svc.factories.now(), windowSeconds);
  return <div className="move-progress" role="status" aria-live="polite">
    <h2>{t('move.progressTitle')}</h2>
    <p>{tKey(`move.state.${r.state}`)}</p>
    {r.sell && ['delivery', 'delivered'].includes(r.state) && <p>{r.sell.leftover === null ? t('move.sell.leftoverUnknown')
      : t('move.sell.leftover', { amount: `${toDecimalString(BigInt(r.sell.leftover), r.route.localDecimals)} ${symbolOf(svc.net, 'USDT')}` })}</p>}
    {r.state === 'delivery' && (noDeadline
      ? <><p className="muted">{t('move.noDeadline', { code: supportCodeOf(r.hash ?? undefined, r.id) })}</p><Link to="/help">{t('help.q.noDeadline')}</Link></>
      : expired ? <><p className="issue issue-block">{t('move.expired', { hours: String(windowSeconds! / 3600) })}</p><Link to="/help">{t('help.q.expired')}</Link></>
      : <p className="muted">{t(svc.factories.now() - r.created > 3600_000 ? 'move.delayed' : 'move.wait')}</p>)}
    <dl className="kv"><div><dt>{t('move.receivingWallet')}</dt><dd><AddressLine address={r.recipient} explorer={svc.net.bridge ? { url: svc.net.bridge.explorerUrl, name: svc.net.bridge.explorerName } : null} /></dd></div>
      <div><dt>{t('move.reference')}</dt><dd className="move-address">{r.hash ?? t('value.unknown')}</dd></div>
      {r.commitment && <div><dt>{t('move.deliveryReference')}</dt><dd className="move-address">{r.commitment}</dd></div>}
    </dl>
    {sourceUrl && <a href={sourceUrl} target="_blank" rel="noopener noreferrer">{t('move.viewSource')}</a>}
    {r.state === 'unknown' && !r.hash && <div><label>{t('move.recoverHash')}<input className="input" value={hash} onChange={(e) => setHash(e.target.value)} /></label><button className="btn btn-secondary" onClick={() => c.recoverHash(hash, r.id)}>{t('move.recover')}</button></div>}
    <button className="btn btn-secondary" onClick={() => void c.poll(r.id)}>{t('move.recheck')}</button>
  </div>;
}
