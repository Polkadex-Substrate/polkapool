import { Link } from 'react-router-dom';
import { t } from '../copy/en.ts';
import { ChevronIcon, WalletIcon } from './icons.tsx';

/** Optional help stays beside the task, without another onboarding screen. */
export function TradeSupport({ kind }: { kind: 'swap' | 'pool' }) {
  return (
    <div className="trade-support">
      <p className="wallet-note"><WalletIcon /><span>{t('trade.walletControl')}</span></p>
      <details className="getting-started">
        <summary>{t(kind === 'swap' ? 'trade.swapGuide' : 'trade.poolGuide')}<ChevronIcon className="chev" /></summary>
        {kind === 'swap' ? (
          <ol className="guide-steps">
            <li>{t('trade.guide.amount')}</li>
            <li>{t('trade.guide.review')}</li>
            <li>{t('trade.guide.approve')}</li>
          </ol>
        ) : <p className="guide-body">{t('trade.guide.pool')}</p>}
        <Link className="link" to="/help">{t('trade.moreHelp')}</Link>
      </details>
      <Link className="trade-next" to={kind === 'swap' ? '/pool' : '/'}>
        <span>{t(kind === 'swap' ? 'trade.poolLink' : 'trade.swapLink')}</span>
        <ChevronIcon className="chev" />
      </Link>
    </div>
  );
}
