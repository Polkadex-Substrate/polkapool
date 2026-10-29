import { t } from '../../copy/en.ts';

export function HelpPage() {
  return (
    <section className="card" aria-labelledby="help-title">
      <h1 id="help-title">{t('nav.help')}</h1>
      <p>{t('placeholder.help')}</p>
      <ul>
        <li>{t('help.realApp')}</li>
        <li>{t('help.minimum')}</li>
        <li>{t('help.support')}</li>
      </ul>
    </section>
  );
}
