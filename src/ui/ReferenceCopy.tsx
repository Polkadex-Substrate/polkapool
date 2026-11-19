import { useId } from 'react';
import { t } from '../copy/en.ts';
import { useClipboard } from './useClipboard.ts';

/** Each record and reference owns its clipboard feedback, even when hashes repeat. */
export function ReferenceCopy({ identity, value, label }: { identity: string; value: string; label: string }) {
  return <ReferenceValue key={`${identity}:${label}:${value}`} value={value} label={label} />;
}

function ReferenceValue({ value, label }: { value: string; label: string }) {
  const id = useId(), { phase, field, copy, attempt } = useClipboard(value);

  return <span className="reference-copy">
    {phase === 'failed'
      ? <textarea ref={field} className="input mono reference-copy-field" rows={4} readOnly value={value} aria-label={label} aria-describedby={`${id}-message`} spellCheck={false} />
      : <code className="mono record-hash">{value}</code>}
    <button type="button" className="pill-button" aria-label={t('reference.copy', { reference: label })} aria-describedby={`${id}-message`} aria-disabled={phase === 'pending'} onClick={() => { void copy(); }}>{t('tx.copyRecord')}</button>
    <span id={id} className="small reference-copy-status" role="status" aria-live="polite" aria-label={t('reference.status', { reference: label })}>
      <span key={attempt} id={`${id}-message`}>{phase === 'pending' ? t('reference.copying') : phase === 'copied' ? t('activity.copied') : phase === 'failed' ? t('reference.failed') : ''}</span>
    </span>
  </span>;
}
