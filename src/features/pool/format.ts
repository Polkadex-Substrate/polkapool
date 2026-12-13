import { t } from '../../copy/en.ts';
import { percentText } from '../swap/format.ts';

// A valid deposit always mints shares. Zero here is a positive share
// rounded down to the nearest basis point, even for a first deposit.
export function depositShareText(bps: number): string {
  return bps === 0 ? t('pool.review.shareTiny') : t('pool.review.shareAfterValue', { x: percentText(bps) });
}
