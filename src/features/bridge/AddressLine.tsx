// One address as the review and the progress view show it: the full text, a
// Copy button, and (for an Ethereum address) a link to the block explorer
// named by the network's config. The button's visible text is "Copy" and its
// accessible name is "Copy address 0x..." so the name contains the visible
// text (WCAG label in name) and says which address it copies. The result is
// announced in a status line rather than by changing the button's text.
import { useId } from 'react';
import { t } from '../../copy/en.ts';
import { useClipboard } from '../../ui/useClipboard.ts';
import { explorerAddressUrl } from './explorer.ts';

interface AddressProps { address: string; explorer: { url: string; name: string } | null }

/** A new address cannot inherit an older clipboard request or its feedback. */
export function AddressLine(props: AddressProps) {
  return <AddressValue key={props.address} {...props} />;
}

function AddressValue({ address, explorer }: AddressProps) {
  const id = useId(), { phase, field, copy, attempt } = useClipboard(address);
  const href = explorer ? explorerAddressUrl({ explorerUrl: explorer.url }, address) : null;
  return <span className="address-line">
    {phase === 'failed'
      ? <textarea ref={field} className="input mono reference-copy-field" rows={3} readOnly value={address} aria-label={t('move.addressField', { address })} aria-describedby={`${id}-message`} spellCheck={false} />
      : <span className="move-address">{address}</span>}
    <button type="button" className="pill-button" aria-label={t('move.copyAddress', { address })} aria-describedby={`${id}-message`} aria-disabled={phase === 'pending'} onClick={() => { void copy(); }}>{t('move.copy')}</button>
    {href && explorer && <a href={href} target="_blank" rel="noopener noreferrer" aria-label={t('move.explorerLink', { address, explorer: explorer.name })}>{explorer.name}</a>}
    <span id={id} role="status" aria-label={t('move.addressCopyStatus', { address })} aria-live="polite" className="small address-copy-status"><span key={attempt} id={`${id}-message`}>{phase === 'pending' ? t('move.copyingAddress') : phase === 'copied' ? t('move.copied') : phase === 'failed' ? t('move.copyFailed') : ''}</span></span>
  </span>;
}
