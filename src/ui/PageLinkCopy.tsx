import { useId, useSyncExternalStore } from 'react';
import { useInRouterContext, useLocation } from 'react-router-dom';
import { t } from '../copy/en.ts';
import { useClipboard } from './useClipboard.ts';

const currentUrl = () => window.location.href;
function subscribe(listener: () => void) {
  window.addEventListener('popstate', listener);
  window.addEventListener('hashchange', listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener('hashchange', listener);
  };
}

/** Preserve the actual gateway, path, query and hash used to open this app. */
export function PageLinkCopy() {
  return useInRouterContext() ? <RoutedLink /> : <CurrentLink />;
}

function RoutedLink() {
  // Router pushState navigation does not emit a native history event.
  const location = useLocation();
  return <CurrentLink key={location.key} />;
}

function CurrentLink() {
  const value = useSyncExternalStore(subscribe, currentUrl);
  return <LinkValue key={value} value={value} />;
}

function LinkValue({ value }: { value: string }) {
  const id = useId(), { phase, field, copy, attempt } = useClipboard(value, 20_000);
  return <div className="page-link-copy">
    <button type="button" className="btn btn-secondary btn-sm" aria-describedby={`${id}-message`} aria-disabled={phase === 'pending'} onClick={() => { void copy(); }}>{t('wallet.copyLink')}</button>
    {phase === 'failed' && <textarea ref={field} className="input mono reference-copy-field" rows={4} readOnly value={value} aria-label={t('wallet.pageLink')} aria-describedby={`${id}-message`} spellCheck={false} />}
    <p id={id} role="status" aria-live="polite" aria-label={t('wallet.linkCopyStatus')} className="muted small"><span key={attempt} id={`${id}-message`}>{phase === 'pending' ? t('wallet.copyingLink') : phase === 'copied' ? t('wallet.copied') : phase === 'failed' ? t('wallet.linkCopyFailed') : ''}</span></p>
  </div>;
}
