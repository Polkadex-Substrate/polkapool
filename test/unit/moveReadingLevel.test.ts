// #225. Score each English string separately, including short button labels.
// This small, reviewed pronunciation list avoids heuristic counts and fails
// closed on new words. Count a number as spoken (e.g. thirteen, twenty).
import { expect, test } from 'vitest';
import { COPY } from '../../src/copy/en.ts';

const pronunciations = [
  'a add all an and app back be both can check claim clears do does each fail fails fee first for from funds get gives grants has help how if in is it its least mode most move moves must just need needs new next no none not of old on once one or own paste pay pick plus price sale see send set sets so spend start stay stays step steps still swap switch take takes that the them this time to too top wait what when will yet you your 5 at block changed checked closed could far fees give go had have keep keeps left less looks may more now out paid pool put reach reached sent share shares some stalled stopped stops than then through try was we were while with would leaves',
  'about added address after again allow allowed amount approve around arrive arrives better browser cannot changes changing confirm confirmed connect cover deadline either exact expire expired expires explains extra finish include includes later limit minutes moving network networks never only other refund returned review sending swapping token tokens transfer updates wallet window within zero 13 20 account always amounts apply arrived before checking details emptied even final latest longer missing moment empty needed nothing opened prices receive recheck update value withdrawn',
  'existing afterwards approval delivered execute limited permission recover refunded separate balances completely connection deposit included minimum protection required reviewing',
  'automatic confirmation delivery separately usually information',
  'automatically',
];
const syllables = new Map(pronunciations.flatMap((group, i) =>
  group.split(' ').map(word => [word, i + 1] as const)));

// Count a configured token or network name as one short word. Match the
// entire name or slot. Never drop a surrounding warning or a new placeholder.
const names = new Set(['Polkadex', 'Ethereum', 'PDEX', 'USDT', '{asset}', '{token}', '{chain}', '{network}']);

function grade(text: string): number {
  const sentences = text.split(/[.!?]+/).filter(part => part.trim());
  const words = text.match(/\{\w+\}|[\p{L}\d]+/gu) ?? [];
  if (!words.length) throw new Error('No words to score');
  let total = 0;
  for (const word of words) {
    const n = names.has(word) ? 1 : syllables.get(word.toLowerCase());
    if (!n) throw new Error('Check the syllable count for ' + word);
    total += n;
  }
  return 0.39 * words.length / sentences.length + 11.8 * total / words.length - 15.59;
}

test('count labels, names, spoken numbers and sentence breaks without rounding down', () => {
  expect(grade('Other Networks')).toBeCloseTo(8.79);
  expect(grade('Move to {chain}. Wait 20 minutes!')).toBeCloseTo(0.39 * 3 + 11.8 * 8 / 6 - 15.59);
  expect(grade('PDEX on Polkadex')).toBeCloseTo(0.39 * 3 + 11.8 - 15.59);
  expect(() => grade('Move to {unknown}')).toThrow('{unknown}');
  expect(() => grade('EthereumX')).toThrow('EthereumX');
  expect(() => grade('...')).toThrow('No words');
});

// This slice covers Move steps, estimates and review notes. The exact
// mode label "Other Networks" still needs the #293 decision reconciled.
const keys = [
  'move.stepDelivery',
  'move.separate',
  'move.linked',
  'move.waitOut',
  'move.waitIn',
  'move.expiryLabel',
  'move.expiryNone',
  'move.expiryNoteNone',
  'move.expiryNote',
  'move.approvalNote',
  'move.approvalTitle',
  'move.approve',
  'move.resetApproval',
  'move.resetLimit',
  'move.reviewNoteNoDeadline',
  'move.reviewNote',
  'move.pasteHint',
  'move.sell.note',
  'move.mode',
  'move.local',
  'move.intro',
  'move.steps',
  'move.stepIn',
  'move.stepSwap',
  'move.stepOut',
  'move.checkReceipt',
  'move.checkAfterSwap',
  'move.checkSale',
  'move.review',
  'move.reviewTitle',
  'move.pasteRecipient',
  'move.swapFirst',
  'move.wrongNetwork',
  'move.switchChain',
  'move.stepSellOne',
  'move.amount',
  'move.from',
  'move.to',
  'move.in',
  'move.out',
  'move.tokenFee',
] as const;

// Swap and Pool share the check failures. Check each fee and limit separately.
const reviewKeys = [
  'review.notConfirmed',
  'review.notConfirmedBalances',
  'review.notConfirmedConnection',
  'review.notConfirmedStalled',
  'swap.networkFeeNote',
  'pool.networkFeeNote',
  'pool.review.minAddedNote',
  'pool.review.minReceivedNote',
  'pool.review.keepsMinimum',
  'pool.review.risk',
  'pool.review.wouldFail',
  'swap.accountChanged',
  'swap.callChanged',
  'action.refused',
  'review.checkingPrice',
  'review.readFailed',
  'swap.checkingPrice',
  'swap.priceChanged',
  'pool.review.changed',
  'swap.reviewHint',
  'swap.protectionSummary',
  'swap.poolFeeNote',
  'swap.poolFeeLabel',
  'swap.networkFeeLabel',
  'swap.cancel',
  'swap.review',
  'swap.reviewTitle',
  'swap.youPay',
  'swap.youPayAbout',
  'swap.youReceive',
  'swap.youReceiveAbout',
  'pool.review.youAdd',
  'pool.review.youGiveBack',
  'pool.review.youGet',
  'pool.review.youReceive',
  'pool.review.shareAfter',
  'pool.review.minAdded',
  'pool.review.maxAdded',
  'pool.review.sharesLeft',
  'pool.review.sharesTo',
] as const;

test.each([...keys, ...reviewKeys])('%s is at most grade five', key => {
  expect(COPY[key]).toBeTypeOf('string');
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test('the time on Ethereum is part of the inbound estimate', () => {
  expect(COPY['move.waitIn']).toMatch(/around 20 minutes in all\. That includes about 13 minutes for Ethereum to confirm the move\./);
  expect(COPY['move.waitOut']).toBe('Most moves take about 5 minutes.');
});

test('the two expiry policies and their recovery instructions stay distinct', () => {
  expect(COPY['move.expiryNoteNone']).toContain('This move has no time limit. It cannot expire.');
  expect(COPY['move.expiryNote']).toContain('See Help for the next steps.');
  expect(COPY['move.expiryNote']).toContain('The move expires if it is not confirmed in time.');
  for (const key of ['move.expiryNote', 'move.expiryNoteNone'] as const) {
    expect(COPY[key]).toMatch(/you do not get an automatic refund\. See Help/i);
  }
});

test('permission is limited and separate from sending or swapping', () => {
  expect(COPY['move.resetApproval']).toContain('This step sets the old limit to zero.');
  expect(COPY['move.resetApproval']).toContain('Once this step is confirmed, review the new limit.');
  for (const key of ['move.approvalNote', 'move.resetApproval'] as const) {
    expect(COPY[key]).toContain('No tokens move yet. You still pay the network fee.');
  }
  expect(COPY['move.approvalNote']).toContain('The limit is the amount of this move plus its fee.');
  expect(COPY['move.approvalNote']).toContain('Once this step is confirmed, review the fee to send them.');
  for (const key of ['move.reviewNote', 'move.reviewNoteNoDeadline'] as const) {
    expect(COPY[key]).toContain('You pay the move fee on top of the amount you send.');
    expect(COPY[key]).toContain('Both networks must confirm the move. This step does not swap your tokens.');
  }
  expect(COPY['move.reviewNote']).toContain('If the move expires and you get a refund, you do not get the move fee back.');
  expect(COPY['move.reviewNoteNoDeadline']).not.toMatch(/expires|refund/);
});

test('the swap needs its own approval and only a later swap needs the receiving wallet', () => {
  expect(COPY['move.separate']).toContain('You approve the move. A swap needs its own approval.');
  expect(COPY['move.separate']).toContain('If a later swap or move cannot start, your tokens stay in your wallet on that network.');
  expect(COPY['move.separate']).toContain('The swap price is set when you review the swap.');
  expect(COPY['move.pasteHint']).toContain('You only need the address to get the tokens. You need the wallet to swap them later.');
});
