import { t } from '../../copy/en.ts';

export function PoolPage() {
  return (
    <section className="card" aria-labelledby="pool-title">
      <h1 id="pool-title">{t('nav.pool')}</h1>
      <p>{t('placeholder.pool')}</p>
    </section>
  );
}
