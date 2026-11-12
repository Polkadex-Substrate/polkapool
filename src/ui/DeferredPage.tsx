import { useEffect, useState, type ComponentType } from 'react';
import { t } from '../copy/en.ts';
import { pageLoaders, type DeferredPage as PageName, type PageProps } from './pageLoaders.ts';
import { ReloadPageButton } from './reload.tsx';

/** Mounted with a route key, below the persistent wallet and transaction services. */
export function DeferredPage({ page, net, build }: PageProps & { page: PageName }) {
  const [Screen, setScreen] = useState<ComponentType<PageProps> | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const name = t(`nav.${page}`);
  useEffect(() => {
    let current = true;
    setScreen(null); setFailed(false);
    void pageLoaders[page]().then(
      (module) => { if (current) setScreen(() => module.default); },
      () => { if (current) setFailed(true); },
    );
    return () => { current = false; };
  }, [page, attempt]);

  if (Screen) return <Screen net={net} build={build} />;
  if (failed) return (
    <section className="card page-card">
      <h1 className="card-title">{name}</h1>
      <p className="issue issue-block" role="alert">{t('page.loadFailed', { page: name })}</p>
      <div className="row">
        <button type="button" className="btn btn-secondary" onClick={(e) => {
          // This button disappears during retry. Keep keyboard position in the
          // persistent main region; a later result must not reclaim focus.
          if (document.activeElement === e.currentTarget) e.currentTarget.closest<HTMLElement>('main')?.focus();
          setAttempt((n) => n + 1);
        }}>{t('move.retryLoad')}</button>
        <ReloadPageButton />
      </div>
    </section>
  );
  return (
    <section className="card page-card" role="status" aria-live="polite" aria-label={t('page.loading', { page: name })}>
      <h1 className="card-title">{t('page.loading', { page: name })}</h1>
    </section>
  );
}
