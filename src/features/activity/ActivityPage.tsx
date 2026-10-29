import { t } from '../../copy/en.ts';

export function ActivityPage() {
  return (
    <section className="card" aria-labelledby="activity-title">
      <h1 id="activity-title">{t('nav.activity')}</h1>
      <p>{t('placeholder.activity')}</p>
    </section>
  );
}
