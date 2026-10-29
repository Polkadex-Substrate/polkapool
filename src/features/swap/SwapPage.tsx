import { t } from '../../copy/en.ts';

export function SwapPage() {
  return (
    <section className="card" aria-labelledby="swap-title">
      <h1 id="swap-title">{t('nav.swap')}</h1>
      <p>{t('placeholder.swap')}</p>
    </section>
  );
}
