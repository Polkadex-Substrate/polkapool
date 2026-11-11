import { useEffect, useState, useSyncExternalStore } from 'react';
import { t } from '../../copy/en.ts';
import { ReferenceCopy } from '../../ui/ReferenceCopy.tsx';
import type { MoveController } from './controller.ts';

/** A browser save is separate from verification or continuing the staged swap. */
export function SwapRecoverySaveStatus({ c }: { c: MoveController }) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot, c.getSnapshot);
  const [tried, setTried] = useState(false);
  useEffect(() => { setTried(false); }, [c, s.checkpoint, s.account]);
  const blocked = !c.journeyReadable || !s.unreadableKept;
  if (s.journeySaved && !blocked && !tried) return null;
  return <div className={s.journeySaved && !blocked ? 'note' : 'note note-warn'}>
    {(blocked || !s.journeySaved) && <>
      <p role="alert">{t(blocked ? 'move.recovery.blocked' : 'move.recovery.warning')}</p>
      {s.checkpoint?.hash && s.checkpoint.account === s.account && <ReferenceCopy
        identity={`${s.checkpoint.account}:${s.checkpoint.id}`} value={s.checkpoint.hash} label={t('move.recovery.reference')} />}
      {!blocked && <button type="button" className="btn btn-secondary btn-sm" onClick={() => { c.retrySaveJourney(); setTried(true); }}>{t('move.recovery.retry')}</button>}
    </>}
    {!blocked && <p className="small" role="status" aria-live="polite" aria-label={t('move.recovery.status')}>
      {tried ? t(s.journeySaved ? 'move.recovery.success' : 'move.recovery.failed') : ''}
    </p>}
  </div>;
}
