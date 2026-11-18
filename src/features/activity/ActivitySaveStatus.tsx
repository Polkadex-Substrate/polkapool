import { useEffect, useState, useSyncExternalStore } from 'react';
import { t } from '../../copy/en.ts';
import type { MoveController } from '../bridge/controller.ts';
import type { ActivityStore } from './store.ts';
import { noSub } from '../../ui/noSub.ts';


/** Saving covers this browser's full network history, independently of the selected account or filter. */
export function ActivitySaveStatus({ activity, move }: { activity: ActivityStore; move: MoveController | null }) {
  const localSaved = useSyncExternalStore(activity.subscribe, () => activity.writable(), () => activity.writable());
  const movesSaved = useSyncExternalStore(move?.subscribe ?? noSub, () => move?.getSnapshot().historySaved ?? true, () => true);
  return <>
    <SaveStatus owner={activity} kind="local" saved={localSaved} blocked={!activity.readable || !activity.unreadableKept} retry={() => activity.retrySave()} />
    {move && <SaveStatus owner={move} kind="moves" saved={movesSaved} blocked={!move.historyReadable || !move.getSnapshot().unreadableKept} retry={() => move.retrySaveHistory()} />}
  </>;
}

function SaveStatus({ owner, kind, saved, blocked, retry }: { owner: object; kind: 'local' | 'moves'; saved: boolean; blocked: boolean; retry: () => boolean }) {
  const [tried, setTried] = useState(false);
  useEffect(() => { setTried(false); }, [owner]);
  if (blocked) return <p className="note note-warn" role="alert">{t(`activity.save.${kind}.blocked`)}</p>;
  if (saved && !tried) return null;
  return <div className={saved ? 'note' : 'note note-warn'}>
    {!saved && <>
      <p role="alert">{t(`activity.save.${kind}.warning`)}</p>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => { retry(); setTried(true); }}>{t(`activity.save.${kind}.retry`)}</button>
    </>}
    <p className="small" role="status" aria-label={t(`activity.save.${kind}.status`)} aria-live="polite">{tried ? t(`activity.save.${kind}.${saved ? 'success' : 'failed'}`) : ''}</p>
  </div>;
}
