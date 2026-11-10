import { useEffect, useId, useRef, useState } from 'react';
import { t } from '../copy/en.ts';

/** A new address owns new feedback, including while an older clipboard write is pending. */
export function ReceivingAddress({ address }: { address: string }) {
  return <AddressCopy key={address} address={address} />;
}

function AddressCopy({ address }: { address: string }) {
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const generation = useRef(0);
  const [state, setState] = useState<'idle' | 'pending' | 'copied' | 'failed'>('idle');
  useEffect(() => () => { generation.current++; }, []);

  async function copy() {
    const request = ++generation.current;
    setState('pending');
    try {
      await navigator.clipboard.writeText(address);
      if (request === generation.current) setState('copied');
    } catch {
      if (request !== generation.current) return;
      setState('failed');
      // This request still owns a mounted field. Leave the full address selected
      // for the browser's Copy action when clipboard permission is unavailable.
      field.current!.focus();
      field.current!.select();
    }
  }

  return <div className="receiving-address">
    <label className="small" htmlFor={id}>{t('wallet.receivingAddress')}</label>
    <textarea id={id} ref={field} className="input mono receiving-address-field" rows={3} value={address} readOnly aria-describedby={`${id}-status`} spellCheck={false} />
    <button type="button" className="btn btn-secondary btn-sm" disabled={state === 'pending'} onClick={() => { void copy(); }}>{t('wallet.copyAddress')}</button>
    <p id={`${id}-status`} role="status" aria-live="polite" aria-label={t('wallet.addressCopyStatus')} className="small muted">{state === 'pending' ? t('wallet.copyingAddress') : state === 'copied' ? t('wallet.addressCopied') : state === 'failed' ? t('wallet.addressCopyFailed') : ''}</p>
  </div>;
}
