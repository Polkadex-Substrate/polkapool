// UI-22 5.3: the "could not check" lines name the buttons that exist (Back, and "confirm again").
import { expect, test } from 'vitest';
import { t } from '../../src/copy/en.ts';

test('the four could-not-check lines are exactly the approved text and name no button that does not exist', () => {
  expect(t('review.notConfirmed')).toBe('The latest prices could not be checked, so nothing was sent. Confirm again to recheck, or go back.');
  expect(t('review.notConfirmedBalances')).toBe('Your balances could not be checked, so nothing was sent. Confirm again to recheck, or go back.');
  expect(t('review.notConfirmedConnection')).toBe('The network could not be reached to check prices and balances, so nothing was sent. Check your connection, then confirm again, or go back.');
  expect(t('review.notConfirmedStalled')).toBe('The connection looks stalled: no update from the network has arrived for a while, so nothing was sent. Wait a moment, then confirm again, or go back.');
  for (const k of ['review.notConfirmed', 'review.notConfirmedBalances', 'review.notConfirmedConnection', 'review.notConfirmedStalled'] as const) expect(t(k)).not.toMatch(/Cancel|Press/);
});
