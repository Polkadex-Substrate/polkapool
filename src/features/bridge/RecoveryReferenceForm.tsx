import { useEffect, useId, useRef, useState } from 'react';
import { t, tKey } from '../../copy/en.ts';
import { isTxReference } from '../../core/tx/reference.ts';

/**
 * The caller keys this form by the saved transfer or swap identity.
 * `onRecover` answers null when the reference was saved, else the reason the
 * networks gave (audit UI-2): the field, the typed text and the message stay.
 */
export function RecoveryReferenceForm({ onRecover, disabled = false, focus = false }: { onRecover(hash: string): Promise<string | null> | void; disabled?: boolean; focus?: boolean }) {
  const [hash, setHash] = useState(''), [problem, setProblem] = useState<string | null>(null), [checking, setChecking] = useState(false);
  const errorId = useId(), input = useRef<HTMLInputElement>(null), live = useRef(true);
  useEffect(() => { live.current = true; if (focus) input.current!.focus(); return () => { live.current = false; }; }, [focus]);
  return <form onSubmit={(e) => {
    e.preventDefault();
    if (disabled || checking) return;
    const reference = hash.trim();
    if (!isTxReference(reference)) { setProblem('move.invalidReference'); input.current!.focus(); return; }
    setProblem(null); setChecking(true);
    void Promise.resolve(onRecover(reference)).then((answer) => {
      if (!live.current) return;
      setChecking(false);
      if (answer) { setProblem(answer); input.current!.focus(); }
    });
  }}>
    <label>{t('move.recoverHash')}<input ref={input} className="input" value={hash}
      aria-invalid={problem !== null} aria-describedby={problem ? errorId : undefined}
      onChange={(e) => { setHash(e.target.value); setProblem(null); }} /></label>
    {problem && <p id={errorId} className="issue issue-block" role="alert">{tKey(problem, {}, 'move.referenceUnchecked')}</p>}
    <button type="submit" className="btn btn-secondary" disabled={disabled || checking}>{t('move.recover')}</button>
  </form>;
}

/**
 * Audit UI-2: a reference typed in and verified can be changed until its
 * network confirms the move. The form opens on request and "Keep this
 * reference" closes it, returning focus to the action.
 */
export function ChangeReference({ onRecover, disabled = false }: { onRecover(hash: string): Promise<string | null> | void; disabled?: boolean }) {
  const [open, setOpen] = useState(false), action = useRef<HTMLButtonElement>(null), back = useRef(false);
  useEffect(() => { if (!open && back.current) { back.current = false; action.current!.focus(); } }, [open]);
  if (!open) return <button ref={action} type="button" className="btn btn-ghost btn-sm" disabled={disabled} onClick={() => setOpen(true)}>{t('move.changeReference')}</button>;
  return <>
    <RecoveryReferenceForm onRecover={onRecover} disabled={disabled} focus />
    <button type="button" className="btn btn-ghost btn-sm" onClick={() => { back.current = true; setOpen(false); }}>{t('move.keepReference')}</button>
  </>;
}
