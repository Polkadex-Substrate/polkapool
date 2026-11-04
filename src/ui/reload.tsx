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
