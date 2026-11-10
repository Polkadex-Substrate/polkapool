import { useEffect, useId, useRef, useState } from 'react';
import { t } from '../copy/en.ts';

/** Each record and reference owns its clipboard feedback, even when hashes repeat. */
export function ReferenceCopy({ identity, value, label }: { identity: string; value: string; label: string }) {
  return <ReferenceValue key={`${identity}:${label}:${value}`} value={value} label={label} />;
}

function ReferenceValue({ value, label }: { value: string; label: string }) {
  const id = useId(), field = useRef<HTMLTextAreaElement>(null), generation = useRef(0);
  // Keep the attempt with its phase: two synchronous failures still need two
  // renders so a retry can restore the complete manual selection.
  const [state, setState] = useState<{ phase: 'idle' | 'pending' | 'copied' | 'failed'; request: number }>({ phase: 'idle', request: 0 });
  useEffect(() => () => { generation.current++; }, []);
  useEffect(() => {
    if (state.phase === 'failed') { field.current!.focus(); field.current!.select(); }
  }, [state]);

  async function copy() {
    const request = ++generation.current;
    setState({ phase: 'pending', request });
    try {
      await navigator.clipboard.writeText(value);
      if (request === generation.current) setState({ phase: 'copied', request });
    } catch {
      if (request === generation.current) setState({ phase: 'failed', request });
    }
  }

  return <span className="reference-copy">
    {state.phase === 'failed'
      ? <textarea ref={field} className="input mono reference-copy-field" rows={4} readOnly value={value} aria-label={label} aria-describedby={id} spellCheck={false} />
      : <code className="mono record-hash">{value}</code>}
    <button type="button" className="pill-button" aria-label={t('reference.copy', { reference: label })} disabled={state.phase === 'pending'} onClick={() => { void copy(); }}>{t('tx.copyRecord')}</button>
    <span id={id} className="small reference-copy-status" role="status" aria-live="polite" aria-label={t('reference.status', { reference: label })}>
      {state.phase === 'pending' ? t('reference.copying') : state.phase === 'copied' ? t('activity.copied') : state.phase === 'failed' ? t('reference.failed') : ''}
    </span>
  </span>;
}
