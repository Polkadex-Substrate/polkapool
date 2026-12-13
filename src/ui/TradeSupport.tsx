import { Link } from 'react-router-dom';
import { t } from '../copy/en.ts';
import { ChevronIcon, WalletIcon } from './icons.tsx';

/** Optional help stays beside the task, without another onboarding screen. */
export function TradeSupport() {
  return (
    <div className="trade-support">
      <p className="wallet-note"><WalletIcon /><span>{t('trade.walletControl')}</span></p>
      <details className="getting-started">
        <summary>{t('trade.swapGuide')}<ChevronIcon className="chev" /></summary>
        <ol className="guide-steps">
          <li>{t('trade.guide.amount')}</li>
          <li>{t('trade.guide.review')}</li>
          <li>{t('trade.guide.approve')}</li>
        </ol>
        <Link className="link" to="/help">{t('trade.moreHelp')}</Link>
      </details>
      <Link className="trade-next" to="/pool">
        <span>{t('trade.poolLink')}</span>
        <ChevronIcon className="chev" />
      </Link>
    </div>
  );
}
