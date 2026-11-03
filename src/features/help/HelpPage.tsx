import { t, type CopyKey } from '../../copy/en.ts';
import { ChevronIcon } from '../../ui/icons.tsx';

/** Short answers, each a native details element (UX rule 5.4). */
const FAQ: ReadonlyArray<readonly [CopyKey, CopyKey]> = [
  ['help.q.realApp', 'help.realApp'],
  ['help.q.fees', 'help.fees'],
  ['help.q.protection', 'swap.protection.help'],
  ['help.q.pool', 'help.pool'],
  ['help.q.expired', 'help.expired'],
  ['help.q.minimum', 'help.minimum'],
  ['help.q.support', 'help.support'],
];

export function HelpPage() {
  return (
    <section className="card page-card" aria-labelledby="help-title">
      <h1 id="help-title" className="card-title">{t('nav.help')}</h1>
      <p className="muted">{t('placeholder.help')}</p>
      <div className="faq">
        {FAQ.map(([q, a]) => (
          <details key={q} className="faq-item">
            <summary>{t(q)}<ChevronIcon className="chev" /></summary>
            <p>{t(a)}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
