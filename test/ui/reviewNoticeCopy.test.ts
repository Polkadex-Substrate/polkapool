// UI-22 5.3: the "could not check" lines name the buttons that exist (Back, and "confirm again").
import { expect, test } from 'vitest';
import { t } from '../../src/copy/en.ts';

test('the four could-not-check lines keep the cause, no-send result and retry or back action', () => {
  expect(t('review.notConfirmed')).toBe('We could not check the latest prices. Nothing was sent. Confirm again to check, or go back.');
  expect(t('review.notConfirmedBalances')).toBe('We could not check your balances. Nothing was sent. Confirm again to check, or go back.');
  expect(t('review.notConfirmedConnection')).toBe('We could not reach the network to check prices and balances. Nothing was sent. Check your connection. Then confirm again, or go back.');
  expect(t('review.notConfirmedStalled')).toBe('The connection looks stalled. We have had no update from the network for a while. Nothing was sent. Wait a moment. Then confirm again, or go back.');
  for (const k of ['review.notConfirmed', 'review.notConfirmedBalances', 'review.notConfirmedConnection', 'review.notConfirmedStalled'] as const) expect(t(k)).not.toMatch(/Cancel|Press/);
});

test('review still distinguishes estimated amounts and the fee due at inclusion even if price protection stops the action', () => {
  for (const key of ['swap.youReceiveAbout', 'pool.review.youGet', 'pool.review.youReceive'] as const) {
    expect(t(key)).toBe('You get about');
  }
  expect(t('swap.youReceive')).toBe('You receive');
  expect(t('swap.networkFeeNote')).toBe('You pay the network in PDEX when your swap is included. You still pay if price protection stops the swap.');
  expect(t('pool.networkFeeNote')).toBe('You pay the network in PDEX when this is included. You still pay if price protection stops it.');
});

test.each([
  ['pool.review.minAddedNote', 'you add nothing.'],
  ['pool.review.minReceivedNote', 'nothing leaves the pool.'],
] as const)('%s explains both token minimums at inclusion', (key, outcome) => {
  expect(t(key)).toBe('Price protection checks both tokens. Each has its own minimum. If either amount falls short when this is included, ' + outcome);
});

test('the pool still has a floor and a risk of loss', () => {
  expect(t('pool.review.keepsMinimum')).toBe('The pool must keep a minimum of each token. The pool can never be empty.');
  expect(t('pool.review.risk')).toBe('The value of your share moves with the price. You may get back less value than you put in.');
});

test('a closed or refused review does not imply that anything was sent', () => {
  expect(t('swap.accountChanged')).toBe('The account changed. We closed the review. Nothing was sent.');
  expect(t('swap.callChanged')).toBe('The network changed while you checked the details. Nothing was sent. Review again.');
  expect(t('action.refused')).toBe('Some needed details were missing. We stopped before your wallet opened. Nothing was sent. Review again.');
});

// A smaller wallet holding can invalidate the old plan without any pool change.
test('a fresh plan replaces the old amounts without blaming the pool or suggesting the new plan failed', () => {
  expect(t('pool.review.wouldFail')).toBe('The old amounts would fail now. Nothing was sent. Check the new amounts.');
});

// A share estimate or a new cross-check warning can change without the pool price moving.
test('a refreshed Pool review asks for a new check before sending without assuming a price move', () => {
  expect(t('pool.review.changed')).toBe('The pool details changed. Nothing was sent. Review again.');
});
