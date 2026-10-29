import { Link } from 'react-router-dom';
import { t } from '../../copy/en.ts';
import { EmptyIcon } from '../../ui/icons.tsx';

export function PoolPage() {
  return (
    <section className="card page-card" aria-labelledby="pool-title">
      <h1 id="pool-title" className="card-title">{t('nav.pool')}</h1>
      <div className="empty">
        <EmptyIcon kind="pool" className="empty-icon" />
        <h2 className="empty-title">{t('pool.emptyTitle')}</h2>
        <p className="muted">{t('placeholder.pool')}</p>
        <Link to="/" className="btn btn-accent">{t('shell.backToSwap')}</Link>
      </div>
    </section>
  );
}
