import { useEffect, useId, useRef, useState } from 'react';
import { t, tKey } from '../../copy/en.ts';
import { isTxReference } from '../../core/tx/reference.ts';

/**
 * The caller keys this form by the saved transfer or swap identity.
 * `onRecover` answers null when the reference was saved, else the reason the
 * networks gave (audit UI-2): the field, the typed text and the message stay.
 */
export function RecoveryReferenceForm({ onRecover, disabled = false, focus = false, otherAccount }: { onRecover(hash: string): Promise<string | null> | void; disabled?: boolean; focus?: boolean;
  /** The short form of the account the saved swap belongs to, when that is why the form is disabled (UI-23). */
  otherAccount?: string }) {
  const [hash, setHash] = useState(''), [problem, setProblem] = useState<string | null>(null), [checking, setChecking] = useState(false);
  const errorId = useId(), input = useRef<HTMLInputElement>(null), live = useRef(true);
  useEffect(() => { live.current = true; if (focus) input.current!.focus(); return () => { live.current = false; }; }, [focus]);
  return <form aria-busy={checking} noValidate onSubmit={(e) => {
    e.preventDefault();
    if (disabled || checking) return;
    // White space at both ends is dropped and a leading 0X is read as 0x; the 64 characters are kept as typed.
    const reference = hash.trim().replace(/^0X/, '0x');
    if (!isTxReference(reference)) { setProblem('move.invalidReference'); input.current!.focus(); return; }
    setProblem(null); setChecking(true);
    void Promise.resolve(onRecover(reference)).then((answer) => {
      if (!live.current) return;
      setChecking(false);
      if (answer) { setProblem(answer); input.current!.focus(); }
    });
  }}>
    {otherAccount && <p className="note">{t('move.recovery.otherAccount', { address: otherAccount })}</p>}
    <label>{t('move.recoverHash')}<input ref={input} className="input mono" value={hash} disabled={disabled} readOnly={checking}
      autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} inputMode="text" enterKeyHint="go" placeholder="0x"
      aria-invalid={problem !== null} aria-describedby={problem ? errorId : undefined}
      onChange={(e) => { setHash(e.target.value); setProblem(null); }} /></label>
    {problem && <p id={errorId} className="issue issue-block">{tKey(problem, {}, 'move.referenceUnchecked')}</p>}
    <button type="submit" className="btn btn-secondary" disabled={disabled || checking}>{t(checking ? 'move.check.action' : 'move.recover')}</button>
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
