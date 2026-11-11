import { useEffect, useState, useSyncExternalStore } from 'react';
import { t } from '../../copy/en.ts';
import type { MoveController } from '../bridge/controller.ts';
import type { ActivityStore } from './store.ts';

const noSub = () => () => {};

/** Saving covers this browser's full network history, independently of the selected account or filter. */
export function ActivitySaveStatus({ activity, move }: { activity: ActivityStore; move: MoveController | null }) {
  const localSaved = useSyncExternalStore(activity.subscribe, () => activity.writable(), () => activity.writable());
  const movesSaved = useSyncExternalStore(move?.subscribe ?? noSub, () => move?.getSnapshot().historySaved ?? true, () => true);
  return <>
    <SaveStatus owner={activity} kind="local" saved={localSaved} retry={() => activity.retrySave()} />
    {move && <SaveStatus owner={move} kind="moves" saved={movesSaved} retry={() => move.retrySaveHistory()} />}
  </>;
}

function SaveStatus({ owner, kind, saved, retry }: { owner: object; kind: 'local' | 'moves'; saved: boolean; retry: () => boolean }) {
  const [tried, setTried] = useState(false);
  useEffect(() => { setTried(false); }, [owner]);
  if (saved && !tried) return null;
  return <div className={saved ? 'note' : 'note note-warn'}>
    {!saved && <>
      <p role="alert">{t(`activity.save.${kind}.warning`)}</p>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => { retry(); setTried(true); }}>{t(`activity.save.${kind}.retry`)}</button>
    </>}
    <p className="small" role="status" aria-label={t(`activity.save.${kind}.status`)} aria-live="polite">{tried ? t(`activity.save.${kind}.${saved ? 'success' : 'failed'}`) : ''}</p>
  </div>;
}
