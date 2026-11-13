import { useId, useRef, useState } from 'react';
import { t } from '../../copy/en.ts';

/** The caller keys this form by the saved transfer or swap identity. */
export function RecoveryReferenceForm({ onRecover, disabled = false }: { onRecover(hash: string): void; disabled?: boolean }) {
  const [hash, setHash] = useState(''), [invalid, setInvalid] = useState(false);
  const errorId = useId(), input = useRef<HTMLInputElement>(null);
  return <form onSubmit={(e) => {
    e.preventDefault();
    if (disabled) return;
    const reference = hash.trim();
    if (!/^0x[0-9a-fA-F]{64}$/.test(reference)) { setInvalid(true); input.current!.focus(); return; }
    setInvalid(false); onRecover(reference);
  }}>
    <label>{t('move.recoverHash')}<input ref={input} className="input" value={hash}
      aria-invalid={invalid} aria-describedby={invalid ? errorId : undefined}
      onChange={(e) => { setHash(e.target.value); setInvalid(false); }} /></label>
    {invalid && <p id={errorId} className="issue issue-block" role="alert">{t('move.invalidReference')}</p>}
    <button type="submit" className="btn btn-secondary" disabled={disabled}>{t('move.recover')}</button>
  </form>;
}
