import { useId } from 'react';
import { t } from '../copy/en.ts';
import { useClipboard } from './useClipboard.ts';

/** A new address owns new feedback, including while an older clipboard write is pending. */
export function ReceivingAddress({ address }: { address: string }) {
  return <AddressCopy key={address} address={address} />;
}

function AddressCopy({ address }: { address: string }) {
  const id = useId(), { phase, field, copy, attempt } = useClipboard(address);

  return <div className="receiving-address">
    <label className="small" htmlFor={id}>{t('wallet.receivingAddress')}</label>
    <textarea id={id} ref={field} className="input mono receiving-address-field" rows={3} value={address} readOnly aria-describedby={`${id}-message`} spellCheck={false} />
    <button type="button" className="btn btn-secondary btn-sm" aria-describedby={`${id}-message`} aria-disabled={phase === 'pending'} onClick={() => { void copy(); }}>{t('wallet.copyAddress')}</button>
    <p id={`${id}-status`} role="status" aria-live="polite" aria-label={t('wallet.addressCopyStatus')} className="small muted"><span key={attempt} id={`${id}-message`}>{phase === 'pending' ? t('wallet.copyingAddress') : phase === 'copied' ? t('wallet.addressCopied') : phase === 'failed' ? t('wallet.addressCopyFailed') : ''}</span></p>
  </div>;
}
