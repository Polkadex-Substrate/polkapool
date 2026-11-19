import { useEffect, useLayoutEffect, useState, type ComponentType } from 'react';
import { focusArrivedHeading } from './routeFocus.ts';
import { t } from '../copy/en.ts';
import { pageLoaders, type DeferredPage as PageName, type PageProps } from './pageLoaders.ts';
import { RetryLoadButton, ReloadPageButton } from './reload.tsx';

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

  // The loaded page replaces the placeholder: its heading takes focus only if the route change had put it on the placeholder.
  useLayoutEffect(() => { if (Screen) focusArrivedHeading(); }, [Screen]);
  if (Screen) return <Screen net={net} build={build} />;
  // One heading for loading and failed, so a failed load keeps focus where the route change put it.
  return (
    <section className="card page-card">
      <h1 className="card-title" tabIndex={-1}>{name}</h1>
      {failed ? <>
        <p className="issue issue-block" role="alert">{t('page.loadFailed', { page: name })}</p>
        <div className="row">
          <RetryLoadButton onRetry={() => setAttempt((n) => n + 1)} />
          <ReloadPageButton />
        </div>
      </> : <p className="muted" role="status">{t('page.loading', { page: name })}</p>}
    </section>
  );
}
