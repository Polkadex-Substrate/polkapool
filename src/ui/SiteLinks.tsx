// Support and terms are pages on the Polkadex website, so their text can change without a new release of the app (#116).
// Both addresses are fixed: the website keeps them.
import { t } from '../copy/en.ts';

const PAGES = [
  ['shell.support', 'https://polkadex.ee/polkapool/support'],
  ['shell.terms', 'https://polkadex.ee/polkapool/terms'],
] as const;

export function SiteLinks({ className }: { className: string }) {
  return PAGES.map(([label, href]) => (
    <a key={label} className={className} href={href} target="_blank" rel="noopener noreferrer">
      {t(label)} <span className="sr-only">{t('shell.newTab')}</span>
    </a>
  ));
}
