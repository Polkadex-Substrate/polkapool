import { useId } from 'react';
import { t } from '../../copy/en.ts';
import { useClipboard } from '../../ui/useClipboard.ts';

/** The Activity row (keyed by record id) owns identity; a changed value clears the feedback but keeps the button. */
export function CopyDetails({ value }: { value: string }) {
  const id = useId(), { phase, field, copy, attempt } = useClipboard(value);
  return <>
    <button type="button" className="btn btn-ghost btn-sm" aria-describedby={`${id}-message`} aria-disabled={phase === 'pending'} onClick={() => { void copy(); }}>{t('activity.copy')}</button>
    <span id={id} className="small activity-copy-status" role="status" aria-live="polite" aria-label={t('activity.copyStatus')}>
      <span key={attempt} id={`${id}-message`}>{phase === 'pending' ? t('activity.copying') : phase === 'copied' ? t('activity.copied') : phase === 'failed' ? t('activity.copyFailed') : ''}</span>
    </span>
    {phase === 'failed' && <textarea ref={field} className="input mono reference-copy-field activity-copy-field" rows={8} readOnly value={value} aria-label={t('activity.details')} aria-describedby={`${id}-message`} spellCheck={false} />}
  </>;
}
