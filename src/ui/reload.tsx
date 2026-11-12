// Reload the page after a lazy chunk could not load. After a deploy an open
// tab still runs the old index.html, which names chunk files that are no
// longer served; "Try again" asks for the same missing name, while a reload
// fetches the current index.html (served no-cache) and the chunk names it
// lists. Saved moves, journeys and pending swaps survive a reload.
import { t } from '../copy/en.ts';

/** A field of an object so a test can watch it without reloading the test page. */
export const pageReload = { run: (): void => { window.location.reload(); } };

export function ReloadPageButton({ className = 'btn btn-secondary' }: { className?: string }) {
  return <button type="button" className={className} onClick={() => pageReload.run()}>{t('move.reloadPage')}</button>;
}

/** Keep keyboard position when a load retry removes its own button. */
export function RetryLoadButton({ onRetry, className = 'btn btn-secondary' }: { onRetry(): void; className?: string }) {
  return <button type="button" className={className} onClick={(e) => {
    // Focus only on explicit activation of this button. Later async results
    // must leave focus wherever the user has moved it.
    if (document.activeElement === e.currentTarget) e.currentTarget.closest<HTMLElement>('main')?.focus();
    onRetry();
  }}>{t('move.retryLoad')}</button>;
}

/** The chain session chunk could not load: say so, offer Try again and Reload page (same pair as every lazy chunk). */
export function SessionLoadFailed({ title, onRetry }: { title: string; onRetry(): void }) {
  return (
    <section className="card">
      <h1>{title}</h1>
      <p className="issue issue-block" role="alert">{t('conn.sessionLoadFailed')}</p>
      <div className="row"><RetryLoadButton onRetry={onRetry} /><ReloadPageButton /></div>
    </section>
  );
}
