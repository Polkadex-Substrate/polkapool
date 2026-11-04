// One address as the review and the progress view show it: the full text, a
// Copy button, and (for an Ethereum address) a link to the block explorer
// named by the network's config. The button's visible text is "Copy" and its
// accessible name is "Copy address 0x..." so the name contains the visible
// text (WCAG label in name) and says which address it copies. The result is
// announced in a status line rather than by changing the button's text.
import { useState } from 'react';
import { t } from '../../copy/en.ts';
import { explorerAddressUrl } from './explorer.ts';

export function AddressLine({ address, explorer }: { address: string; explorer: { url: string; name: string } | null }) {
  const [copied, setCopied] = useState<'idle' | 'ok' | 'failed'>('idle');
  const href = explorer ? explorerAddressUrl({ explorerUrl: explorer.url }, address) : null;
  const copy = async (): Promise<void> => {
    try { await navigator.clipboard.writeText(address); setCopied('ok'); } catch { setCopied('failed'); }
  };
  return <span className="address-line">
    <span className="move-address">{address}</span>
    {' '}
    <button type="button" className="pill-button" aria-label={t('move.copyAddress', { address })} onClick={() => { void copy(); }}>{t('move.copy')}</button>
    {href && explorer && <>{' '}<a href={href} target="_blank" rel="noopener noreferrer" aria-label={t('move.explorerLink', { address, explorer: explorer.name })}>{explorer.name}</a></>}
    <span role="status" aria-live="polite" className="small">{copied === 'ok' ? t('move.copied') : copied === 'failed' ? t('move.copyFailed') : ''}</span>
  </span>;
}
