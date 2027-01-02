// #225. Score each English string separately, including short button labels.
// This small, reviewed pronunciation list avoids heuristic counts and fails
// closed on new words. Count a number as spoken (e.g. thirteen, twenty).
import { expect, test } from 'vitest';
import { supportCodeOf } from '../../src/core/activity/activity.ts';
import { mapFailureCode, mapPoolRejection } from '../../src/core/errors/polkadexErrors.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { amountText, issueText, shortAddress } from '../../src/features/swap/format.ts';
import { windowText } from '../../src/features/bridge/windowText.ts';
import { COPY, t, tKey } from '../../src/copy/en.ts';

// Read es as two letters, 0x as zero ex and 40 as forty and 64 as sixty-four.
const pronunciations = [
  'linked learn why way ways pass link dot tip date straight part please load fast case passed come host went swaps a add all an and app back be both can check claim clears do does each fail fails fee first for from funds get gives grants has help how if in is it its least mode most move moves must just need needs new next no none not of old on once one or own paste pay pick plus price sale see send set sets so spend start stay stays stayed step steps still stop swap switch take takes that the them this time to too top wait what when will yet you your 5 at past changed checked closed could far fees give go had have keep keeps left less looks may more now out paid pool put reach reached sent share shares some stalled stopped stops than then through try was we were while with would leaves asked by change ends falls high holds i know lose lost my off same sell staked trade turn type want ten rule last few moved call ask close name sam known five two point use goes swapped much fall low short checks end up kept worth three comes pays adds here fixed which cleared gain risk hold are those full whole choose large as locked small used four six eight nine typed there make right drop drops per these spent they gets wrong block list match yes bans down round rest shared yours launch caps u t c work max did page failed claimed should f bytes 9 shows gave pause paused let fresh got sure track saved found save leave file text hand view read site free space clear helps lack room pair side route routes buy done quote prove clock tell show shown took place such dropped been charged but reads state sped speed find showed lists says day code seen chain',
  'action busy except frozen message service something valid copied eighty ninety equals exchange getting manage loading engine wallets behind repeats greater between refused setting asking ready remain gateway often confirms affect open upgrade about added address after again allow allowed amount approve around arrive arrives better browser cannot changes changing confirm confirmed connect cover deadline either exact expire expired expires explains extra finish include includes later limit minutes moving network networks never only other refund returned review sending swapping token tokens transfer updates wallet window within zero 13 20 account always amounts apply arrived before checking details emptied even final latest longer missing moment empty needed nothing opened prices receive recheck update value withdrawn below remove removed removes very percent despite applies withdraw during seconds data against without custom settings digits number current holding compared return every depends total people promise fifty twenty hundred waiting given numbers enough many using items enter seven reading status offer selling compare received pasted rounded fewer places daily resets midnight limits itself uses thousand working cancelled declined inside installed above smaller unit accept followed 40 letters contract es copy 0 transfers whether allows until remains fully proceeds complete any instead approved retry minute saving leaving export exports resume status record select trying access loaded reload restore safely starting storage untouched aside over making under balance guided progress reviewed advanced tracking resumes taking passing started hour hours ago device delay alone second belongs result finished shortly cancel visit describe outcome unknown follows replaced never contact support import testnet spending pending reject request happened answer calling version',
  'etherscan updated approving different connecting existing afterwards approval delivered execute limited permission recover refunded separate balances completely connection deposit included minimum protection required reviewing anyway continue everything understand withdrawal connected decimals promises position another already average deliver receiving issuer recovered decimal direction updating estimate disconnect computer positive represent verified supported exactly addresses 0x remaining actual previous transaction reference 64 characters copying replacement unconfirmed expiry explorer recorded following example',
  'automatic confirmation delivery separately usually information available estimated estimating continuing activity recovery references combination',
  'automatically unavailable',
];
const syllables = new Map(pronunciations.flatMap((group, i) =>
  group.split(' ').map(word => [word, i + 1] as const)));

// Count a configured token or network name as one short word. Match the
// entire name or slot. Never drop a surrounding warning or a new placeholder.
const names = new Set(['Polkadex', 'Ethereum', 'Sepolia', 'PDEX', 'USDT', 'tUSDT', '{asset}', '{token}', '{chain}', '{network}']);

function grade(text: string): number {
  // Only the complete, standalone token labels qualify as a single name.
  if (text === 'Tether USD' || text === 'Test Tether USD') text = '{token}';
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

test('one word for a wallet: the app says connect, on Swap, on the estimate and in the name of the guided routes', () => {
  expect(COPY['swap.cta.connect']).toBe(COPY['move.connectPolkadex']);
  expect(COPY['move.estimateWallet']).toBe('Connect your wallet to check the fees.');
  expect(COPY['route.group']).toBe('Buy or sell PDEX with your Ethereum wallet');
  expect(grade(COPY['route.group'])).toBeLessThanOrEqual(5);
  for (const [key, text] of Object.entries(COPY)) if (!key.startsWith('move.')) expect(text, key).not.toMatch(/\b[Ll]ink (your |a )?wallet/);
});
test('Swap actions stay at grade five for each displayed token', () => {
  for (const label of [COPY['swap.cta.connect'], COPY['swap.cta.enterAmount'],
    ...['PDEX', 'USDT', 'tUSDT'].map(asset => t('swap.cta.insufficient', { asset }))]) {
    expect(grade(label), label).toBeLessThanOrEqual(5);
  }
});

test('count labels, names, spoken numbers and sentence breaks without rounding down', () => {
  expect(grade('Untouched.')).toBeCloseTo(0.39 + 11.8 * 2 - 15.59);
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
  'move.etaIn', 'move.etaOut',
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
  'move.startSwap',
  'move.continueSwap',
  'move.arrivedForSwap',
  'move.swapThenMove',
  'move.continuePending',
  'move.continueMove',
  'move.back',
  'move.checkSwap',
  'move.restoreSwap',
  'move.neverSentNote',
  'move.neverSent',
  'move.retrySwap',
  'move.wrongNetwork',
  'move.switchChain',
  'move.stepSellOne',
  'move.amount',
  'move.from',
  'move.to',
  'move.amountCleared', 'move.swapFirstOff', 'move.switchBusy', 'move.linkedWay',
  'move.in',
  'move.out',
  'move.tokenFee',
] as const;

// Swap and Pool share the check failures. Check each fee and limit separately.
const reviewKeys = [
  'pool.cta.reviewAdd',
  'pool.cta.reviewRemove',
  'pool.review.addTitle',
  'pool.review.removeTitle',
  'pool.confirmAdd',
  'pool.confirmRemove',
  'review.notConfirmed',
  'review.notConfirmedBalances',
  'review.notConfirmedConnection',
  'review.notConfirmedStalled',
  'swap.networkFeeNote',
  'pool.networkFeeNote',
  'err.addPriceMoved.main',
  'err.addPriceMoved.second',
  'err.removePriceMoved.main',
  'err.removePriceMoved.second',
  'pool.review.minAddedNote',
  'pool.review.minReceivedNote',
  'pool.review.keepsMinimum',
  'pool.review.risk',
  'pool.risk.title',
  'pool.risk.body',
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

test.each(['move.in', 'move.out'] as const)('closed direction names both networks at grade five or below: %s', key => {
  const line = t('move.closed', { direction: COPY[key] });
  expect(grade(line), line).toBeLessThanOrEqual(5);
  expect(line).toBe(`${COPY[key]} is closed.`);
  const other = t('move.switch', { direction: COPY[key] });
  expect(grade(other), other).toBeLessThanOrEqual(5);
  const now = t('move.switched', { direction: COPY[key] });
  expect(grade(now), now).toBeLessThanOrEqual(5);
});

test('closed Move help and signing reasons read at grade five', () => {
  for (const key of ['move.bothClosed', 'move.noSigning', 'move.helpLink', 'help.q.moveClosed', 'help.moveClosed'] as const) {
    expect(grade(COPY[key]), key).toBeLessThanOrEqual(5);
  }
});

test('estimates distinguish outbound arrival from confirmation and include Ethereum time inbound', () => {
  expect(COPY['move.waitIn']).toMatch(/around 20 minutes in all\. Ethereum needs most of that time to confirm\./);
  expect(COPY['move.waitOut']).toBe('Funds often arrive in about 5 minutes. The app shows Received once the receiving network confirms the move. That can take longer.');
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
  expect(COPY['move.separate']).toContain('You get a quote when you review the swap. The price can still change.');
  expect(COPY['move.pasteHint']).toContain('You only need the address to get the tokens. You need the wallet to swap them later.');
});

// Read the fixed warning with representative spoken values. A decimal point
// must not become a sentence break or a new placeholder disappear.
const safetyKeys = [
  'swap.priceChange',
  'swap.minimumReceived',
  'swap.maximumSold',
  'swap.impactWarn',
  'swap.impactConfirm',
  'swap.advanced',
  'swap.keepMinToggle',
  'swap.spendAtLeast',
  'swap.leftAfterOf',
  'swap.leftAfterRemoved',
  'swap.review.removedWarn',
  'swap.impactAck',
  'swap.impactRetype',
  'swap.confirm',
  'swap.cta.impactHigh',
  'swap.cta.impactHighHint',
  'swap.impactHigh',
  'swap.impactVeryHigh',
  'swap.keepMinOff',
  'swap.keepMinWarn',
  'err.cannotEmpty.main',
  'err.cannotEmpty.second',
  'err.keepMin.main',
  'err.keepMin.second',
] as const;

test.each(safetyKeys)('%s is at most grade five with spoken values', key => {
  const text = t(key, {
    x: 'ten', amount: 'ten', walletMin: 'one PDEX', asset: 'PDEX', min: 'one PDEX', max: 'ten PDEX',
  }).replaceAll('%', ' percent');
  expect(text).not.toMatch(/[{}]/);
  expect(grade(text), text).toBeLessThanOrEqual(5);
});

test('high impact keeps the percentage, exact retype and a distinct final choice', () => {
  expect(t('swap.impactWarn', { x: '30.9' })).toBe('This trade changes the price by 30.9%. Check the amount.');
  expect(t('swap.impactAck', { x: '30.9' })).toBe('I understand this trade changes the price by 30.9%.');
  expect(t('swap.impactRetype', { amount: '0001.05' })).toBe('Type the same amount again (0001.05) to go on');
  expect(COPY['swap.cta.impactHighHint']).toBe('You can still review this swap. You will need to type the amount again.');
  expect(COPY['swap.impactConfirm']).toBe('Swap despite the price change');
});

test('a wallet with other holdings must still keep the configured minimum', () => {
  expect(t('err.cannotEmpty.main', { walletMin: '2 PDEX' })).toBe('This wallet must keep at least 2 PDEX. This rule applies while it holds pool shares, other tokens or staked PDEX.');
  expect(t('err.cannotEmpty.second', { max: '9 PDEX' })).toBe('Sell at most 9 PDEX.');
});

test('the Pool form opens a review before the user chooses to add or withdraw funds', () => {
  expect(COPY['pool.cta.reviewAdd']).toBe('Review what you add');
  expect(COPY['pool.cta.reviewRemove']).toBe('Review what you withdraw');
  expect(COPY['pool.review.addTitle']).toBe('Check your pool deposit');
  expect(COPY['pool.review.removeTitle']).toBe('Check your pool withdrawal');
  expect(COPY['pool.confirmAdd']).toBe('Add funds');
  expect(COPY['pool.confirmRemove']).toBe('Withdraw funds');
});

// Check the fixed wording with sample spoken amounts and identifiers.
// Separately verify the exact names, digits and call supplied by the app.
const detailKeys = [
  'swap.protection', 'swap.percent', 'swap.poolFee', 'swap.networkFee',
  'swap.recipient', 'swap.recipientSelf', 'swap.details', 'swap.details.call', 'swap.details.callData',
  'quote.deviationReview.main', 'quote.deviationReview.second',
  'quote.singleSource.main', 'quote.singleSource.second',
  'pool.both', 'pool.shares', 'pool.review.shareAfterValue',
  'value.unknown', 'wallet.unnamed', 'wallet.close',
] as const;

test.each(detailKeys)('%s stays at grade five or below in a review', key => {
  const line = t(key, {
    name: 'Sam', address: 'address', call: 'call', x: 'ten', poolFee: 'one percent',
    amount: 'one PDEX', fee: 'one PDEX', cap: 'ten USDT', shares: 'ten', pdex: 'one PDEX', usdt: 'one USDT',
  }).replaceAll('%', ' percent');
  expect(line).not.toMatch(/[{}]/);
  expect(grade(line), line).toBeLessThanOrEqual(5);
});

test('the price move, protection and single connection limit stay distinct', () => {
  expect(t('pool.review.shareAfterValue', { x: '2.44' })).toBe('about 2.44% of the pool');
  expect(COPY['swap.protection']).toBe('Price protection for this step');
  expect(t('quote.deviationReview.main', { x: '1.25' })).toBe('The price moved 1.25% in the last few seconds.');
  expect(COPY['quote.deviationReview.second']).toBe('Check the price again.');
  expect(COPY['quote.singleSource.main']).toBe('We checked with just one network connection.');
  expect(t('quote.singleSource.second', { cap: '12.345 tUSDT' })).toContain('each swap is limited to 12.345 tUSDT.');
});

test('the wallet, short address and exact call remain visible in the review', () => {
  expect(t('swap.recipientSelf', { name: 'My wallet', address: 'abcdef...1234' }))
    .toBe('This is the wallet you have connected: My wallet (abcdef...1234)');
  expect(COPY['swap.details']).toBe('See details');
  expect(t('swap.details.call', { call: 'assetConversion.addLiquidity' }))
    .toBe('What your wallet will ask you to approve: assetConversion.addLiquidity');
  expect(COPY['swap.details.callData']).toBe('Exact data for this call');
});

const priceSettingsKeys = [
  'swap.settingsLabel', 'swap.settings', 'swap.settingsTitle',
  'swap.protection.custom', 'swap.protection.customLabel', 'protection.invalid',
  'swap.protection.help', 'pool.settingsHelp',
] as const;

test.each(priceSettingsKeys)('%s stays at grade five or below with the current limits', key => {
  const text = t(key, { max: 'five%', protectionMax: 'five%' }).replaceAll('0%', 'zero%').replaceAll('%', ' percent');
  expect(text).not.toMatch(/[{}]/);
  expect(grade(text), text).toBeLessThanOrEqual(5);
});

test('the visible trigger starts its accessible name and the field asks for a percent', () => {
  expect(COPY['swap.settings'].startsWith(COPY['swap.settingsLabel'])).toBe(true);
  expect(COPY['swap.settings']).toBe('Set a limit for price protection');
  expect(COPY['swap.settingsTitle']).toBe('Set your price protection');
  expect(COPY['swap.protection.custom']).toBe('My own');
  expect(COPY['swap.protection.customLabel']).toBe('My own limit in percent');
  expect(t('protection.invalid', { protectionMax: '2.75%' }))
    .toBe('Use 0% to 2.75%. Type the number with at most two digits after the point.');
});

test('price protection keeps the cap, adverse direction, inclusion and fee outcomes', () => {
  const swap = t('swap.protection.help', { max: '2.75%' });
  const pool = t('pool.settingsHelp', { protectionMax: '2.75%' });
  for (const text of [swap, pool]) {
    expect(text).toContain('The limit can be at most 2.75%.');
    expect(text).toContain('You pay only the network fee.');
  }
});

test('Swap describes the adverse side for both quote directions at inclusion', () => {
  const swap = t('swap.protection.help', { max: '5%' });
  expect(swap).toContain('how much less you can get or how much more you can pay');
  expect(swap).toContain('If the amounts go past your limit when the swap is included, nothing is swapped.');
});

test('Pool binds each token amount at inclusion', () => {
  const pool = t('pool.settingsHelp', { protectionMax: '5%' });
  expect(pool).toContain('how far each token amount can fall');
  expect(pool).toContain('If either amount is too low when your deposit or withdrawal is included, nothing is added or withdrawn.');
});

test('the Pool fee disclosure stays at grade five with the current fee read aloud', () => {
  const text = t('pool.fees.body', { poolFee: 'zero point three percent' });
  expect(text).toContain('zero point three percent');
  expect(grade(text), text).toBeLessThanOrEqual(5);
});

test('the fee in the deposit note follows the supplied rate', () => {
  expect(t('pool.fees.body', { poolFee: '0.25%' })).toContain('Each swap pays a pool fee of 0.25%.');
});

test.each([
  'pool.position.title', 'pool.position.connect', 'pool.position.none', 'pool.yourShares',
  'pool.yourShare', 'pool.shareTiny', 'pool.yourValue', 'pool.yourValueNote',
  'pool.add.label', 'pool.add.linked', 'pool.add.sharesAbout', 'pool.add.total',
  'pool.add.newOnly', 'pool.review.shareTiny',
] as const)('%s stays at grade five for Pool estimates', key => {
  for (const share of [t('pool.review.shareAfterValue', { x: 'two point five' }), COPY['pool.review.shareTiny']]) {
    const line = t(key, { shares: 'ten', share }).replaceAll('0.01%', 'zero point zero one percent').replaceAll('%', ' percent');
    expect(line).not.toMatch(/[{}]/);
    expect(grade(line), line).toBeLessThanOrEqual(5);
  }
});

test.each([
  'pool.remove.percentLabel', 'pool.remove.percentOf', 'pool.remove.exactLabel',
  'pool.remove.sharesOut', 'pool.remove.receiveAbout', 'pool.remove.atLeast',
  'pool.remove.max', 'pool.sharesGrammar', 'pool.moreThanHeld', 'pool.removeTooSmall',
  'err.reserveLeft.main', 'pool.reserveLeft.second', 'pool.noShares', 'pool.enterShares',
  'pool.tooLarge', 'pool.cta.chooseAmount', 'pool.cta.noShares', 'pool.connectFirstWithdraw',
] as const)('%s stays at grade five with withdrawal amounts read aloud', key => {
  const line = t(key, { x: 'fifty', max: 'one hundred', min: 'twenty five', held: 'ten' }).replaceAll('%', ' percent');
  expect(line).not.toMatch(/[{}]/);
  expect(grade(line), line).toBeLessThanOrEqual(5);
});

test('withdrawal limits keep the amount and distinguish the wallet, minimum return and pool reserve', () => {
  expect(COPY['pool.sharesGrammar']).toBe('Use a whole number of pool shares. Type digits only.');
  expect(t('pool.moreThanHeld', { held: '12,345' })).toBe('You hold 12,345 pool shares. You cannot give back more than you hold.');
  expect(t('pool.removeTooSmall', { min: '1,415' })).toBe('You need at least 1,415 pool shares to get both tokens back.');
  expect(t('pool.reserveLeft.second', { max: '12,300' })).toBe('The pool must keep a set amount of each token. Give back at most 12,300 pool shares.');
});

test.each([
  'pool.notEnough', 'pool.cta.notEnough', 'pool.addAtMost', 'pool.addAtMostPlain',
  'pool.consumerLimit', 'pool.addTooSmall', 'pool.addAtLeast', 'pool.connectFirst', 'pool.enterAmount',
] as const)('Pool deposit limits stay at grade five or below: %s', key => {
  // Read the browser fixtures aloud, including the zeros in 0.000002 and 0.000001.
  for (const max of key === 'pool.addAtMost'
    ? ['one point nine eight one five two PDEX', 'zero point nine nine zero seven six USDT']
    : ['nine point nine nine nine nine nine nine PDEX', 'four point nine nine nine nine nine nine USDT']) {
    const text = t(key, {
      max, walletMin: 'one PDEX', tokenMin: 'zero point zero zero zero zero zero one USDT',
      asset: 'USDT', min: 'zero point zero zero zero zero zero two PDEX',
    });
    expect(text).not.toMatch(/[{}]/);
    expect(grade(text), text).toBeLessThanOrEqual(5);
  }
});

test('the first holding limit explains why and how to proceed', () => {
  expect(COPY['pool.consumerLimit']).toBe('This wallet holds as many items as it can. It cannot take pool shares. Use another wallet for this deposit.');
});

test('small balances and a pool minimum near one base unit stay clear when read aloud', () => {
  const tokenMin = 'zero point zero zero zero zero zero one USDT';
  const small = 'zero point zero zero zero zero zero seven';
  const warnings = [
    t('pool.addAtMostPlain', { max: tokenMin, tokenMin }),
    t('pool.addAtMostPlain', { max: small + ' USDT', tokenMin }),
    t('pool.addAtLeast', { min: small + ' PDEX' }),
  ];
  for (const line of warnings) expect.soft(grade(line), line).toBeLessThanOrEqual(5);
});

test.each([
  'pool.reading', 'pool.depth.loading', 'pool.none.main', 'pool.none.second', 'pool.empty.main',
  'pool.empty.second', 'pool.unavailable.main', 'pool.unavailable.second',
] as const)('Pool availability stays at grade five or below: %s', key => {
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test('pool warnings keep the first price rule, network scope and next step', () => {
  expect(COPY['pool.empty.second']).toBe('The first deposit sets the price. You cannot make that deposit in this app. See Status.');
  expect(COPY['pool.unavailable.main']).toBe('You cannot use the pool on this network right now.');
  expect(COPY['pool.unavailable.second']).toBe('See Status.');
  expect(COPY['pool.none.second']).toBe('See Status.');
});

test.each([
  'pool.overview', 'pool.subtitle', 'pool.reserves', 'pool.price', 'pool.totalShares',
  'pool.depth.label', 'pool.depth.note', 'pool.feeLabel', 'pool.feeValue',
] as const)('Pool details stay at grade five or below: %s', key => {
  const line = t(key, { poolFee: 'zero point three percent' });
  expect(line).not.toMatch(/[{}]/);
  expect(grade(line), line).toBeLessThanOrEqual(5);
});

test.each(['one', 'two', 'five'])('the drop of %s percent is plain when read aloud', n => {
  const line = t('pool.depth.line', { x: n + ' percent' });
  expect(line).toBe(`About ${n} percent less per PDEX`);
  expect(grade(line), line).toBeLessThanOrEqual(5);
});

test('the pool fee follows the supplied rate and stays in the pool', () => {
  expect(t('pool.feeValue', { poolFee: '0.25%' })).toBe('0.25% of every swap, kept in the pool');
});

test.each([
  'move.sendAmount', 'move.totalToken', 'move.deliveryFee', 'move.networkFeeLabel', 'move.networkFeeNote',
  'move.receiveAmount', 'move.confirm', 'wallet.gas',
] as const)('Move amounts and fees stay at grade five or below: %s', key => {
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test.each([
  'move.recipient', 'move.confirmAddress', 'move.confirmEvmAddress',
  'move.receivingWallet', 'move.plannedWallet', 'move.pastedLabel', 'move.recipientKind', 'move.recipientConnected',
  'move.confirmAddressCheck', 'move.confirmEvmAddressCheck', 'move.blockListLabel',
  'move.blockList.senderClear', 'move.blockList.recipientClear', 'move.blockList.notChecked',
] as const)('Move addresses and the issuer check stay at grade five or below: %s', key => {
  expect(COPY[key]).toBeDefined();
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test.each([
  'move.sell.review', 'move.sell.reviewTitle', 'move.sell.youSell', 'move.sell.arrivesAtLeast',
  'move.sell.staysAbout', 'move.sell.protection', 'move.sell.confirm', 'move.tokenFee',
  'move.roundedFrom', 'move.dailyRemaining', 'move.capNote', 'move.needsPdex',
] as const)('sale and limit reviews stay at grade five or below: %s', key => {
  // Read the amounts and reset time from the simulated reviews aloud.
  const line = t(key, {
    chain: 'Ethereum', typed: 'one point zero zero zero zero zero zero one USDT',
    left: 'one point two USDT', cap: 'two thousand five hundred USDT',
    asset: 'USDT', need: 'one point one PDEX', walletMin: 'one PDEX',
  }).replace('00:00 UTC', 'midnight U T C');
  expect(line).not.toMatch(/[{}0-9]/);
  expect(grade(line), line).toBeLessThanOrEqual(5);
});

test.each([
  'swap.amountHint', 'swap.pay', 'swap.receive', 'swap.max', 'swap.flip', 'swap.estimate',
  'value.none', 'value.updating', 'swap.feeWorking', 'preflight.feeFailed', 'swap.feeRetry',
  'swap.cta.impactHigh', 'swap.cta.impactHighHint',
] as const)('Swap field and fee messages stay at grade five or below: %s', key => {
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test('Swap balance reads plainly with a known amount or while waiting for the wallet', () => {
  for (const amount of ['ten PDEX', 'zero point one USDT', COPY['value.unknown']]) {
    const line = t('swap.balance', { amount });
    expect(line).toBe(`In your wallet: ${amount}`);
    expect(grade(line), line).toBeLessThanOrEqual(5);
  }
});

test('Swap distinguishes an estimate from a pending update and a failed fee read', () => {
  expect(COPY['swap.estimate']).toBe('About this much');
  expect(COPY['value.updating']).toBe('Checking now');
  expect(COPY['swap.flip']).toBe('Switch which token you pay');
  expect(COPY['preflight.feeFailed']).toBe('We could not work out the network fee.');
});

test.each(['swap.readingBalances', 'swap.estimatingFee'] as const)('%s stays at grade five while waiting', key => {
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test.each([
  ['move.connectPolkadex', 'Connect your Polkadex wallet'],
  ['move.connectEthereum', 'Connect your Ethereum wallet'],
  ['move.polkadexLinked', 'Polkadex wallet linked'],
  ['move.ethereumLinked', 'Ethereum wallet linked'],
  ['move.disconnectEthereum', 'Stop using this Ethereum wallet'],
  ['move.evmDisconnected', 'Your Ethereum wallet is not connected. Connect it again to go on.'],
] as const)('%s names the wallet and explains the connection at grade five', (key, expected) => {
  expect.soft(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
  expect(COPY[key]).toBe(expected);
});

test.each(['move.checking', 'move.check.action', 'move.check.checking'] as const)(
  '%s explains the wait at grade five or below', key => {
    expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
  },
);

test.each([
  'move.pinMismatch', 'move.recheck', 'move.checkStatus', 'move.check.pending', 'move.check.complete', 'move.check.error',
  'move.check.busy', 'move.check.unavailable', 'move.check.missing', 'move.check.offline',
] as const)('Saved move check feedback reads at grade five or below: %s', key => {
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test.each([
  'unknown', 'source', 'delivery', 'delivered', 'approved', 'failed', 'notSent',
  'unreadable', 'cancelled', 'unchecked', 'noMessage',
] as const)('Move status reads at grade five or below: %s', state => {
  const message = COPY[`move.state.${state}`];
  expect(grade(message), message).toBeLessThanOrEqual(5);
});

test('Move names the wallet while waiting at grade five or below', () => {
  const label = (COPY as Record<string, string>)['move.walletWait'];
  expect(label).toBe('Waiting for your Ethereum wallet');
  expect(grade(label!), label).toBeLessThanOrEqual(5);
});

test.each(['move.balance', 'move.offline', 'move.connecting', 'move.wrongChain', 'move.upgradeNote'] as const)(
  '%s keeps the Move warning at grade five or below', key => {
    const line = (COPY as Record<string, string>)[key];
    expect(line).toBeDefined();
    expect(grade(line!), line).toBeLessThanOrEqual(5);
  },
);

test.each([
  'move.walletCancelled', 'move.noEvmWalletPhone', 'move.noEvmWallet', 'move.chooseEthereum',
  'move.switchRejected', 'move.evmAccountChanged', 'move.approvalNetwork', 'move.accountChanged',
] as const)('Move wallet guidance stays at grade five or below: %s', key => {
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test.each([
  'move.amountInvalid', 'move.precision', 'move.receivePolkadex', 'move.sendPolkadex',
  'move.receiveEthereum', 'move.sendEthereum',
] as const)('Direct transfer amount and wallet steps stay at grade five or below: %s', key => {
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test('the app limit stays distinct from the network and reads plainly with the launch cap', () => {
  const line = t('move.capExceeded', { cap: 'two thousand five hundred USDT' });
  expect(line).toContain('This app limits each move to two thousand five hundred USDT during launch.');
  expect(line).toContain('The network itself does not set this limit.');
  expect(grade(line), line).toBeLessThanOrEqual(5);
});

test.each(['move.feeUnavailable', 'move.receivingBalance'] as const)(
  'Incoming Move errors stay at grade five or below: %s', key => {
    expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
  });

test.each(['move.pastedInvalid', 'move.evmAddress', 'move.evmRecipientContract', 'move.evmWalletAddress'] as const)(
  'Transfer address warnings stay at grade five or below: %s', key => {
    expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
  });

test.each(['move.senderListed', 'move.recipientListed', 'move.contractListed', 'move.blockListUnavailable'] as const)(
  'Issuer refusals stay at grade five or below: %s', key => {
    expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
  });

test.each([
  ['move.dailyExhausted', 'zero USDT'],
  ['move.dailyExceeded', 'zero point five USDT'],
  ['move.dailyUnavailable', ''],
] as const)('Daily limit refusals stay at grade five or below: %s', (key, left) => {
  const line = t(key, { left }).replace('00:00 UTC', 'midnight U T C');
  expect(line).not.toMatch(/[{}0-9]/);
  expect(grade(line), line).toBeLessThanOrEqual(5);
});

test.each(['move.enterIfShown', 'move.enterIfSpedUp'])('The reference hint reads at grade five or below: %s', key => {
  const hint = (COPY as Record<string, string>)[key];
  expect(hint).toBeDefined();
  expect(grade(hint!), hint).toBeLessThanOrEqual(5);
});

test.each([
  'move.referenceUnseen', 'move.replacedUnknown',
  'move.replacedFollowing', 'move.recoverHash', 'move.recover', 'move.changeReference', 'move.keepReference',
  'move.invalidReference', 'move.referenceNotFound', 'move.referenceOther', 'move.referenceUnchecked',
] as const)('The shared recovery form reads at grade five or below: %s', key => {
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

// The second nonce read can return null even after a match (evmReplacementEdges).
// That does not prove this reference belongs to a different transaction.
test('An unverified match points to the sending wallet without claiming another transaction', () => {
  expect(COPY['move.referenceOther']).toBe(
    'The app could not match this reference to your transaction. Check it in the wallet you used for this step.',
  );
  expect(COPY['move.referenceUnchecked']).toBe(
    'This reference could not be checked right now. Nothing was saved. Try again in a moment.',
  );
});

test('A missing match names the wallet and says when to check again', () => {
  expect(COPY['move.referenceNotFound']).toBe(
    'No match on the network for this step. Copy the reference from the wallet you used. If you just took this step, wait a minute and try this reference again.',
  );
});

test.each([
  ['status.paused.main', 'You cannot start this swap right now.'],
  ['status.paused.pool', 'You cannot add funds to the pool right now.'],
  ['status.paused.second', 'This pause does not affect your funds. You can still track moves in Activity. You can still withdraw from the pool.'],
] as const)('%s names the affected action or explains what still works at grade five or below', (key, expected) => {
  expect(COPY[key]).toBe(expected);
  expect(grade(COPY[key])).toBeLessThanOrEqual(5);
});

// Exercise the same token and network slots as the picker, without
// treating arbitrary placeholders or surrounding instructions as names.
const routeKeys = (Object.keys(COPY) as (keyof typeof COPY)[]).filter(key => key.startsWith('route.'));
test.each(routeKeys)('%s reads at grade five or below on a guided route', key => {
  const local = 'PDEX', remote = 'USDT', chain = 'Ethereum', network = 'Polkadex';
  const line = t(key, { token: local, local, remote, chain, network });
  expect(grade(line), line).toBeLessThanOrEqual(5);
});

test('pair errors distinguish the same balance, a remote swap and a local pause', () => {
  expect(COPY['route.blocked.same']).toBe('Pick a new token or network.');
  expect(COPY['route.blocked.remote']).toBe('You can swap only on Polkadex.');
  expect(COPY['route.blocked.swap']).toBe('You cannot swap on Polkadex right now.');
});

test.each([
  ['move.historyInvalid',
    'This browser could not read some saved move details. Check your sending wallet before you start a new move.'],
  ['move.unreadableNotKept',
    'Some saved move or swap details could not be read. This browser could not set them aside. The app will not save over them. New moves may not be saved here. Keep any new transaction references. Export what you can from Activity. The file may lack some details. Let this site use browser storage or free up space. Do not clear data for this site. Then reload the page.'],
  ['move.notSaved',
    'This browser could not save all the move details. Before you leave, keep any references you have for this move. One is from the wallet you used. The other helps you check if the funds arrived.'],
] as const)('%s explains what to keep or check at grade five or below', (key, expected) => {
  expect.soft(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
  expect(COPY[key]).toBe(expected);
});

test.each([
  'move.reference', 'move.deliveryReference', 'move.recovery.reference',
  'move.recovery.blocked', 'move.recovery.warning', 'move.recovery.retry',
  'move.recovery.status', 'move.recovery.success', 'move.recovery.failed',
  'details.txHash', 'swap.viewRecord', 'move.viewWalletReference', 'tx.copyRecord', 'reference.copying', 'reference.failed',
] as const)('Move and swap reference copy reads at grade five or below: %s', key => {
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test.each([
  'move.reference', 'move.deliveryReference', 'move.recovery.reference', 'details.txHash',
] as const)('The full accessible names for %s read at grade five or below', key => {
  const reference = COPY[key];
  for (const template of ['reference.copy', 'reference.status'] as const) {
    const name = t(template, { reference });
    expect(name).toContain(reference);
    if (template === 'reference.copy') expect(name.startsWith(COPY['tx.copyRecord'])).toBe(true);
    expect(grade(name), name).toBeLessThanOrEqual(5);
  }
});

test.each([
  'move.untrackedDelivery', 'move.untrackedWindow', 'move.untrackedDelay',
  'move.reviewedWindow', 'move.windowUnknown', 'move.windowUnknownNote', 'move.delayed', 'move.trackingResumes',
] as const)('%s reads at grade five or below on a saved move', key => {
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

// Check the exact display first. Read only the number aloud for the grade.
test.each([
  [1, '1 second', 'one'],
  [3601, '3601 seconds', 'three thousand six hundred one'],
  [60, '1 minute', 'one'],
  [120, '2 minutes', 'two'],
  [3600, '1 hour', 'one'],
  [86400, '24 hours', 'twenty four'],
] as const)('the warning for a %s-second limit keeps the duration and reads at grade five or below', (seconds, expected, spoken) => {
  const duration = windowText(seconds);
  expect(duration).toBe(expected);
  const line = t('move.expired', { window: duration });
  expect(line).toContain(duration);
  const readAloud = line.replace(duration, duration.replace(/^[0-9]+/, spoken));
  expect(grade(readAloud), readAloud).toBeLessThanOrEqual(5);
});

test('untracked delivery advice reads at grade five with a sample support code', () => {
  const text = t('move.untrackedNoDeadline', { code: '0x33333333' });
  expect(text).toContain('0x33333333');
  expect(grade(text.replace('0x33333333', '0x three three three three three three three three')), text).toBeLessThanOrEqual(5);
});

test.each([
  ['move.details', 'Details for this step'],
  ['move.contract', 'The contract for the token gateway'],
  ['move.detailsToken', 'Token contract on Ethereum'],
  ['move.detailsHost', 'Contract for the network host'],
  ['move.sourceWallet', 'Wallet you use for this step'],
  ['move.detailsTokenSame', 'Same as the token gateway contract'],
] as const)('Move review details keep the address roles clear at grade five or below: %s', (key, expected) => {
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
  expect(COPY[key]).toBe(expected);
});

test.each([
  ['move.swapPending', 'Finish checking your last swap before you start a new one.'],
  ['move.invalid', 'Check the address you send to or the reference for this step.'],
  ['move.nativeFeeUnavailable', 'We could not check the delivery fee. Nothing was sent.'],
  ['move.failed', 'This step failed. Check your wallet and any reference before you try again.'],
  ['move.notSent', 'Your wallet did not approve this transfer. Nothing was sent. No fee was charged.'],
] as const)('Move action alerts explain what to check at grade five or below: %s', (key, expected) => {
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
  expect(COPY[key]).toBe(expected);
});

test.each(['move.polkadexAccount', 'move.sourcePosition'] as const)(
  '%s labels the saved move at grade five or below', key => {
    expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
  },
);

test('the reviewed amount label reads plainly even without the number and token', () => {
  const label = COPY['move.reviewedAmount'].replace(/: \{amount\}$/, '');
  expect(grade(label), label).toBeLessThanOrEqual(5);
  for (const amount of ['ten PDEX', 'zero point one USDT']) {
    const line = t('move.reviewedAmount', { amount });
    expect(line).toBe(`Amount reviewed for this move: ${amount}`);
    expect(grade(line), line).toBeLessThanOrEqual(5);
  }
});

test('the token import instructions include the full mode name at grade five or below', () => {
  const line = t('move.importManually', { chain: 'Sepolia', mode: COPY['move.across'] });
  expect(grade(line), line).toBeLessThanOrEqual(5);
  expect(line).toContain(`In ${COPY['nav.swap']}, choose ${COPY['move.across']}.`);
  expect(line).toContain('Sepolia');
});

test('the delivered token contract and wallet button each read at grade five or below', () => {
  expect(grade(COPY['move.addToWallet'])).toBeLessThanOrEqual(5);
  for (const symbol of ['PDEX', 'tUSDT']) {
    const label = t('move.walletToken', { chain: 'Sepolia', symbol });
    expect(label).toBe(`${symbol} contract on Sepolia`);
    expect(grade(label), label).toBeLessThanOrEqual(5);
  }
});

test.each(['pool.tx.titleAdd', 'pool.tx.titleRemove'] as const)(
  '%s keeps the pool progress heading at grade five or below', key => {
    expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
  },
);

test('the pending address message reads at grade five or below', () => {
  expect(grade(COPY['move.copyingAddress'])).toBeLessThanOrEqual(5);
});

test('the copy status names the full address and its label reads at grade five or below', () => {
  const label = COPY['move.addressCopyStatus'].replace(/:? \{address\}$/, '');
  expect(grade(label), label).toBeLessThanOrEqual(5);
  const address = `0x${'aB'.repeat(20)}`;
  expect(t('move.addressCopyStatus', { address })).toBe(`Copy status for this full address: ${address}`);
});

test.each(['move.browserWallet', 'move.otherNetwork'] as const)(
  '%s stays at grade five or below when a name is missing', key => {
    expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
  },
);

test('the missing network name reads plainly in both directions, sales and permissions', () => {
  const network = COPY['move.otherNetwork'];
  for (const line of [
    t('move.historyTransfer', { asset: 'PDEX', from: network, to: 'Polkadex testnet' }),
    t('move.historyTransfer', { asset: 'tUSDT', from: 'Polkadex testnet', to: network }),
    t('move.historySell', { asset: 'tUSDT', network }),
    t('move.historyApproval', { asset: 'PDEX', network }),
  ]) expect(grade(line), line).toBeLessThanOrEqual(5);
});

test('wallet cancellation guidance stays at grade five or below', () => {
  const line = COPY['tx.cancelInWallet'];
  expect(grade(line), line).toBeLessThanOrEqual(5);
});

test.each(['swap.unavailable.main', 'swap.unavailable.second', 'move.swapNotIncluded'] as const)(
  '%s explains swap availability or recovery at grade five or below', key => {
    expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
  },
);

test('an unavailable swap points to Status', () => {
  expect(COPY['swap.unavailable.main']).toBe('You cannot swap on this network right now.');
  expect(COPY['swap.unavailable.second']).toBe('See Status.');
});

test('a swap proven absent explains the outcome, fee and option to retry', () => {
  expect(COPY['move.swapNotIncluded']).toBe('The network did not include your last swap. Nothing happened. No fee was charged. You can swap again.');
});

test.each(['tx.steps', 'tx.failedInBlock', 'tx.failedInBlockSecond'] as const)(
  '%s keeps the progress list and pending failure guidance at grade five or below', key => {
    expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
  },
);

test.each([
  'tx.title', 'tx.waitingWallet', 'tx.sent', 'tx.retracted', 'tx.done',
  'tx.step.wallet', 'tx.step.sent', 'tx.unconfirmed', 'tx.checkingChain',
  'tx.sendUnknown', 'tx.sendUnknownSecond', 'tx.expiryCheck', 'tx.expiryCheckSecond',
  'tx.checkWallet', 'pool.tx.checkWallet',
] as const)('%s uses plain words in the shared tracker', key => {
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test.each([
  'move.historyTitle', 'move.nodeRefused', 'move.upgradeRequired', 'move.notRegistered',
  'move.changed', 'move.chainPrompt', 'move.cancelled', 'move.smallProceeds',
] as const)('%s keeps Move history and guidance at grade five or below', key => {
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test('the shared zero amount warning reads at grade five or below', () => {
  const warning = COPY['err.zeroAmount.main'];
  expect(grade(warning), warning).toBeLessThanOrEqual(5);
  expect(warning).toBe('Use an amount greater than zero.');
});

// Read the same shortfall and fee as the three browser fixtures. A decimal
// point in a displayed amount must not count as a sentence break.
test('the fee shortfall reads at grade five with the full gap, fee and wallet minimum', () => {
  const warning = t('preflight.feeShort', {
    need: 'zero point five one eight four eight PDEX',
    fee: 'zero point zero one eight four eight PDEX',
    walletMin: 'one PDEX',
  });
  expect(grade(warning), warning).toBeLessThanOrEqual(5);
});

test('the fee shortfall distinguishes the amount to add from the buffered allowance and balance to keep', () => {
  expect(t('preflight.feeShort', { need: '0.51848 PDEX', fee: '0.01848 PDEX', walletMin: '1 PDEX' })).toBe(
    'Add at least 0.51848 PDEX to pay the network fee. We allow 0.01848 PDEX in case the fee goes up. 1 PDEX must stay in your wallet.',
  );
});

test.each([
  'err.notEnough.main', 'err.notEnough.second', 'err.notEnough.feeAndMinimum', 'preflight.useAtMost',
  'err.belowMinimum.main', 'err.belowMinimum.second', 'preflight.badRecipient',
] as const)('%s explains the balance or recipient limit at grade five or below', key => {
  const warning = t(key, {
    min: 'one PDEX', max: 'nine point nine eight one five two PDEX', walletMin: 'one PDEX', asset: 'PDEX',
  });
  expect(warning).not.toMatch(/[{}]/);
  expect(grade(warning), warning).toBeLessThanOrEqual(5);
});

test.each(['preflight.spendAtLeastForUsdt', 'preflight.receiveAtLeastUsdt'] as const)(
  '%s keeps the receiving minimum at grade five or below', key => {
    const warning = t(key, { amount: 'two PDEX', min: 'one tUSDT' });
    expect(warning).toContain('one tUSDT');
    expect(grade(warning), warning).toBeLessThanOrEqual(5);
  },
);

test.each([
  'quote.mismatch.main', 'quote.mismatch.second', 'quote.deviationRefuse.main',
  'quote.deviationRefuse.second', 'quote.referenceStale.main', 'quote.referenceStale.second',
] as const)('%s explains the price check or next step at grade five or below', key => {
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test('old confirmed data prevents a price check without claiming the price is moving too fast', () => {
  expect(COPY['quote.referenceStale.main']).toBe('The confirmed network data we have is too old. We cannot check prices now.');
  expect(COPY['quote.referenceStale.second']).toBe('Try again in a minute.');
});

test('a rapid price change names the pool on Pool and keeps the Swap warning and retry', () => {
  const copy: Readonly<Record<string, string>> = COPY;
  const warning = copy['pool.deviationRefuse'] ?? '';
  expect(warning).toBe('The pool price is moving too fast now.');
  expect(grade(warning), warning).toBeLessThanOrEqual(5);
  expect(COPY['quote.deviationRefuse.main']).toBe('The price is moving too fast to swap now.');
  expect(COPY['quote.deviationRefuse.second']).toBe('Try again in a minute.');
});

test.each([
  ['move.loading', 'Please wait while we load Other Networks.'],
  ['move.loadFailed', 'We could not load Other Networks. Check your connection and try again. If the site was updated while you were here, reload the page.'],
] as const)('%s names the visible mode and reads at grade five or below', (key, expected) => {
  expect(COPY[key]).toBe(expected);
  expect(COPY[key]).toContain(COPY['move.across']);
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test.each(['move.retryLoad', 'move.reloadPage'] as const)('%s is a plain recovery action', key => {
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test.each([
  ['conn.appPartLoadFailed', 'Part of this app could not load. You cannot use wallets, swaps or the pool yet. Nothing was sent.'],
  ['conn.sessionLoadFailed', 'The swap engine could not load.'],
] as const)('%s keeps the reason and both recovery steps at grade five or below', (key, reason) => {
  expect(COPY[key]).toBe(reason + ' Check your connection and try again. If the site was updated while you were here, reload the page.');
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test.each([
  ['err.noPool.main', 'You cannot swap right now.'],
  ['err.noPool.second', 'There is no pool, or the pool is empty. See Status.'],
] as const)('%s explains the swap block at grade five or below', (key, message) => {
  expect(COPY[key]).toBe(message);
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test.each([
  ['conn.connecting', 'The app is connecting to Polkadex.'],
  ['conn.offline', 'No connection. The app will try again.'],
] as const)('%s names the network or explains the automatic retry in plain words', (key, message) => {
  expect(COPY[key]).toBe(message);
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test('the session import error gives a short recovery step', () => {
  const message = 'The swap engine could not load. Reload the page.';
  expect(COPY).toHaveProperty(['status.error.sessionLoad'], message);
  expect(grade(message)).toBeLessThanOrEqual(5);
});

test.each([
  ['conn.wrongNetwork', 'The app found the wrong network. It will try again.'],
  ['conn.preparing', 'The app is connected. The last part is loading.'],
] as const)('%s distinguishes a wrong network from a connected app that is still loading', (key, message) => {
  expect(COPY[key]).toBe(message);
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test('the save notice describes browser storage without claiming the request was sent', () => {
  const message = COPY['activity.notSaved'];
  expect(message).toBe('This browser could not save all the details. Check Activity before you leave.');
  expect(grade(message), message).toBeLessThanOrEqual(5);
});

test.each([
  ['conn.upgraded', 'The network had an update. Check the details again.'],
  ['runtime.checking', 'The app is checking a network update. You cannot approve on Polkadex while it checks.'],
  ['runtime.updateDelayed', 'The network update check is taking longer. You still cannot approve on Polkadex. Reload the page to check again.'],
] as const)('%s explains a network update and the next step at grade five', (key, message) => {
  expect(COPY[key]).toBe(message);
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test.each(['five', 'zero point zero one'])('sale refusal explains the %s percent threshold and both choices', percent => {
  const line = t('move.sellImpact', { percent }).replace('%', ' percent');
  expect(line).toBe(`This sale would change the price by ${percent} percent or more. Sell less. Or swap on Polkadex first. There you can check and confirm a large price change.`);
  expect(grade(line), line).toBeLessThanOrEqual(5);
});

test.each(['Sepolia', 'Ethereum'])('small sales explain why nothing would reach %s', chain => {
  const line = t('move.sellTooSmall', { chain });
  expect(line).toBe(`This sale is too small. After price protection and the move fee, nothing would reach ${chain}. Sell more PDEX.`);
  expect(grade(line), line).toBeLessThanOrEqual(5);
});

test.each([
  ['move.routeUnchecked', 'The app could not check this route. Nothing was sent. Check your connection and try again.'],
  ['move.priceCheck', 'The app could not confirm the price for a sale with one approval. Nothing was sent. Check again in a moment. Or swap on Polkadex first.'],
] as const)('%s explains the failed check, no send and recovery at grade five', (key, message) => {
  expect(COPY[key]).toBe(message);
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test.each([
  ['swap.result.unreadable', 'The swap went through. The app could not read the exact amounts. Check Activity.'],
  ['pool.result.unreadable', 'The pool change went through. The app could not read the exact amounts. Check Activity.'],
  ['pool.result.settled', 'Done. Amounts will show in your pool position.'],
] as const)('%s distinguishes success from the availability of amounts at grade five', (key, message) => {
  expect(COPY[key]).toBe(message);
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test.each([
  'swap.result.received', 'swap.result.paid', 'swap.again',
  'pool.result.added', 'pool.result.sharesReceived', 'pool.result.received',
  'pool.result.sharesReturned', 'pool.result.shareNow', 'pool.result.shareNowTiny', 'pool.again',
] as const)('%s reads at grade five with spoken receipt values', key => {
  const line = t(key, {
    amount: 'five tUSDT', pdex: 'ten PDEX', usdt: 'five tUSDT', shares: 'ten', x: 'two',
  }).replace('0.01%', 'zero point zero one percent').replace('%', ' percent');
  expect(grade(line), line).toBeLessThanOrEqual(5);
});

test.each([
  ['move.releaseRequired', 'This network needs an upgrade for moves to work. Nothing was sent.'],
  ['move.rpc', 'The app could not read the network. Check again in a moment.'],
  ['move.routeMismatch', 'The token or network settings do not match. You cannot use this route.'],
  ['move.unavailable', 'This step could not finish. Check your connection. Check your latest move before you try again.'],
] as const)('%s keeps network status and retry guidance at grade five or below', (key, message) => {
  expect(COPY[key]).toBe(message);
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test.each([
  ['move.paused', 'This step is paused for now.'],
  ['move.unknown', 'The outcome is not known yet. Check the sending wallet. Keep any reference for this step.'],
] as const)('%s distinguishes a pause from an unknown outcome at grade five or below', (key, message) => {
  expect(COPY[key]).toBe(message);
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test('the minimum names the destination and says nothing was sent at grade five or below', () => {
  expect(t('move.roundsToZero', { chain: 'Sepolia', min: '0.000001 tUSDT' })).toBe(
    'This amount is too small to reach Sepolia. Move at least 0.000001 tUSDT. Nothing was sent.');
  const line = t('move.roundsToZero', { chain: 'Sepolia', min: 'zero point zero zero zero zero zero one tUSDT' });
  expect(grade(line), line).toBeLessThanOrEqual(5);
});

test.each(['USDT', 'tUSDT'])('known and unknown sale leftovers name %s at grade five or below', token => {
  const known = t('move.sell.leftover', { amount: `two ${token}` });
  const unknown = t('move.sell.leftoverUnknown', { token });
  expect(known).toBe(`two ${token} stayed in your Polkadex wallet.`);
  expect(unknown).toBe(`Check your Polkadex wallet for any ${token} left after the sale.`);
  for (const line of [known, unknown]) expect(grade(line), line).toBeLessThanOrEqual(5);
});

test.each(['move.sell.moveToo', 'move.sell.moveTooLater', 'move.sell.swapBack'] as const)(
  '%s stays at grade five or below', key => {
    expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
  },
);

test.each([
  'swap.subtitle', 'swap.quoting', 'swap.noQuote',
  'pool.intro', 'pool.tabs', 'pool.tab.add', 'pool.learn',
] as const)('%s reads at grade five or below', key => {
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test.each([
  ['swap.token.usdt', 'Tether USD'],
  ['swap.token.testUsdt', 'Test Tether USD'],
] as const)('%s counts as one complete token name', (key, name) => {
  expect(COPY[key]).toBe(name);
  expect(grade(COPY[key])).toBe(grade('{token}'));
});

test('the token name allowance does not cover extra words or a partial match', () => {
  expect(() => grade('Test Tether USDX')).toThrow();
  expect(() => grade('Tether USD {unknown}')).toThrow();
});

test.each(['one hundred PDEX', 'ten USDT', 'ten tUSDT'])('the swap limit keeps %s at grade five or below', limit => {
  const line = t('swap.maxAtOnce', { limit });
  expect(line).toBe(`Swap at most ${limit} at a time.`);
  expect(grade(line), line).toBeLessThanOrEqual(5);
});

// The screen fixtures have one digit before the point. Read every fractional
// digit, including zeros, without treating the point as a sentence break.
function readRate(from: string, amount: string, to: string): string {
  const line = t('swap.rate', { from, rate: `${amount} ${to}` });
  expect(line).toBe(`1 ${from} = ${amount} ${to}`);
  expect(amount).toMatch(/^\d\.\d+$/);
  const digits = 'zero one two three four five six seven eight nine'.split(' ');
  const spoken = [...amount].map(c => c === '.' ? 'point' : digits[Number(c)]).join(' ');
  return line.replace(/^1 /, 'one ').replace('=', 'equals').replace(amount, spoken);
}

test.each([
  ['PDEX', '0.179196', 'tUSDT'],
  ['tUSDT', '5.580471', 'PDEX'],
])('the Pool rate for %s at %s %s reads at grade five or below', (from, amount, to) => {
  const line = readRate(from, amount, to);
  expect(grade(line), line).toBeLessThanOrEqual(5);
});

// Scorer calibration only. The Swap fixture in screens.test.tsx is still
// above grade five under #225. Keep the original precision.
test('count every digit of the Swap rate and the spoken equals sign', () => {
  const line = readRate('PDEX', '0.171003', 'tUSDT');
  expect(line).toBe('one PDEX equals zero point one seven one zero zero three tUSDT');
  expect(grade(line)).toBeCloseTo(0.39 * 12 + 11.8 * 17 / 12 - 15.59);
});

// The exact-in preflight fixture in preflight.test.ts exceeds grade five.
// Calibrate the count separately from the short limits above.
test('count the full spoken testnet limit when the pool cannot fill a swap', () => {
  const limit = amountText(TESTNET, 891_181_261_864n, 'USDT', 'down');
  const line = t('swap.maxAtOnce', { limit });
  expect(line).toBe('Swap at most 891,181.261864\u00a0tUSDT at a time.');
  const spoken = line.replace('891,181.261864',
    'eight hundred ninety one thousand one hundred eighty one point two six one eight six four');
  expect(grade(spoken)).toBeCloseTo(0.39 * 23 + 11.8 * 28 / 23 - 15.59);
});

test.each(['move.progressTitle', 'move.statusLink', 'move.copyFailed'] as const)(
  '%s reads at grade five or below', key => {
    expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
  },
);

test('the Ethereum wallet label names the configured network at grade five or below', () => {
  const line = t('move.ethereumWallet', { chain: SEPOLIA.chainName });
  expect(line).toBe('Ethereum wallet on Sepolia');
  expect(grade(line)).toBeLessThanOrEqual(5);
});

// Check each rendered identifier first. Grade only the English around it.
// Never split the recovery message at the dots in the shortened account.
test('recovery names the original account and tells the reader how to resume', () => {
  const address = shortAddress(`esABCD${'x'.repeat(39)}WXYZ`);
  const line = t('move.recovery.otherAccount', { address });
  expect(line).toBe('This swap was started with Polkadex account esABCD...WXYZ. Connect that account to continue it.');
  expect(grade(line.replace(` ${address}`, ''))).toBeLessThanOrEqual(5);
});

// AddressLine shows just the explorer name. Its grade remains above five.
test('count the visible explorer name separately from the accessible name', () => {
  expect(SEPOLIA.explorerName).toBe('Sepolia Etherscan');
  expect(grade(SEPOLIA.explorerName)).toBeCloseTo(8.79);
});

test('the source link and accessible address label name the explorer at grade five or below', () => {
  const explorer = SEPOLIA.explorerName;
  const address = `0x${'aB'.repeat(20)}`;
  const source = t('move.viewSource', { explorer });
  const link = t('move.explorerLink', { address, explorer });
  expect(source).toBe('View on Sepolia Etherscan');
  expect(link).toBe(`View ${address} on Sepolia Etherscan`);
  expect(grade(source)).toBeLessThanOrEqual(5);
  expect(grade(link.replace(` ${address}`, ''))).toBeLessThanOrEqual(5);
});

// Preserve the Copy action in Decision 118. Calibrate these scores without
// granting an exception or weakening the full address and label-in-name checks.
test('count the copy button, its accessible name, the manual field and the success status', () => {
  const address = `0x${'aB'.repeat(20)}`;
  const button = COPY['move.copy'];
  const name = t('move.copyAddress', { address });
  const field = t('move.addressField', { address });
  const status = COPY['move.copied'];
  expect(button).toBe('Copy');
  expect(name).toBe(`${button} address ${address}`);
  expect(field).toBe(`Address ${address}`);
  expect(status).toBe('Copied.');
  expect(grade(button)).toBeCloseTo(8.40);
  expect(grade(name.replace(` ${address}`, ''))).toBeCloseTo(8.79);
  expect(grade(field.replace(` ${address}`, ''))).toBeCloseTo(8.40);
  expect(grade(status)).toBeCloseTo(8.40);
});

// Keep pre-send failures separate from outcomes with or without a fee.
test.each([
  ['err.approvalInvalid.main', 'The review is no longer valid. Nothing was sent. Review the details again.'],
  ['err.approvalPaused.main', 'This action is paused. Nothing was sent.'],
  ['err.approvalStatus.main', 'The latest service status could not be confirmed. Nothing was sent.'],
  ['err.approvalAccount.main', 'Your account changed. Nothing was sent.'],
  ['err.busy.main', 'The network is busy right now. Nothing was sent.'],
  ['err.notAccepted.main', 'The network did not accept this. Nothing was sent.'],
  ['err.arith.main', 'The amounts did not add up on the network. Nothing changed except the network fee.'],
  ['err.unexpected.main', 'This did not go through. Nothing changed except the network fee.'],
  ['err.dropped.main', 'The network dropped this. Nothing happened and no fee was charged.'],
  ['err.removed.main', 'This was added to the network, then removed again. Nothing happened and no fee was charged.'],
] as const)('%s preserves the outcome at grade five or below', (key, expected) => {
  expect(COPY[key]).toBe(expected);
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test.each([
  'err.priceMoved.main', 'err.overflow.main', 'err.shareTooSmall.main',
  'err.addMismatch.main', 'err.appOutOfDate.main', 'err.frozen.main',
  'err.tokenPaused.main', 'err.tokenPaused.second', 'err.arith.second',
  'err.needFee.second', 'err.busy.second', 'err.dropped.second',
  'err.moveNotSetUp.main', 'err.moveNotSetUp.second', 'err.moveNotEnough.main',
  'err.moveFailed.main', 'err.noMessage',
] as const)('%s reads at grade five or below', key => {
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

// The two small pool limits from preflight.test.ts. Verify the displayed
// amount and asset before reading the digits aloud, one line at a time.
test.each([
  ['PDEX', 4_000_000_000n, 'PDEX', '0.004', 'zero point zero zero four'],
  ['USDT', 5_000n, 'tUSDT', '0.005', 'zero point zero zero five'],
] as const)('the %s pool output limit keeps the asset and amount at grade five or below', (asset, amount, symbol, shown, spoken) => {
  const { main, second } = issueText(TESTNET, {
    copyKey: 'err.amountOutTooHigh.main',
    secondKey: 'err.amountOutTooHigh.second',
    vars: { asset: { text: asset }, max: { amount, asset, round: 'down' } },
  });
  expect(main).toBe(`The pool does not hold that much ${symbol}.`);
  expect(second).toBe(`Ask for at most ${shown}\u00a0${symbol}.`);
  expect(grade(main), main).toBeLessThanOrEqual(5);
  expect(grade(second!.replace(shown, spoken))).toBeLessThanOrEqual(5);
});

test.each([
  ['err.walletChanged.main', 'We could not match the approval from your wallet to this review. Nothing was sent.'],
  ['err.walletChanged.second', 'Check your wallet for a time limit or a tip setting. Try again or use another wallet.'],
] as const)('%s explains the refusal and next step at grade five or below', (key, expected) => {
  expect(COPY[key]).toBe(expected);
  expect(grade(COPY[key]), COPY[key]).toBeLessThanOrEqual(5);
});

test.each([
  ['pool.BadProof', 'Your wallet may have used the wrong version of the network.', 'Update your wallet. Or try another one.'],
  ...['pool.Stale', 'pool.Future', 'pool.Usurped'].map(code =>
    [code, 'This approval did not go through. Another one from this wallet may have replaced it.', undefined] as const),
] as const)('%s explains a possible cause without claiming it is certain', (code, main, second) => {
  const failure = mapFailureCode(code);
  expect(tKey(failure.main)).toBe(main);
  expect(grade(main)).toBeLessThanOrEqual(5);
  expect(failure.second && tKey(failure.second)).toBe(second);
  if (second) expect(grade(second)).toBeLessThanOrEqual(5);
});

test('the tracker keeps the record code and reads all eight digits aloud', () => {
  const code = supportCodeOf(`0x${'33'.repeat(32)}`, 'abcd1234');
  const line = t('activity.supportCode', { code });
  expect(line).toBe('Support code 0x33333333');
  expect(grade(line.replace(code, '0x three three three three three three three three'))).toBeLessThanOrEqual(5);
});

test('the network rejection keeps the failure code and reads its dot within the sentence', () => {
  const failure = mapPoolRejection('Other');
  expect(failure.second).toBe('err.notAccepted.second');
  const line = t('err.notAccepted.second', { code: failure.code });
  expect(line).toBe('Try again. If it repeats, contact support with code pool.Other.');
  expect(grade(line.replace(failure.code, 'pool dot other'))).toBeLessThanOrEqual(5);
});

test('the network fee message keeps the displayed PDEX fee and both zeros', () => {
  const fee = amountText(TESTNET, 15_400_000_000n, 'PDEX', 'up');
  const line = t('err.needFee.main', { fee });
  expect(line).toBe('You need 0.0154\u00a0PDEX for the network fee.');
  expect(grade(line.replace('0.0154', 'zero point zero one five four'))).toBeLessThanOrEqual(5);
});

test('wallet rejection stays neutral and clear at grade five or below', () => {
  const line = COPY['err.walletRejected.main'];
  expect(grade(line), line).toBeLessThanOrEqual(5);
  expect(line).toBe('The approval was cancelled. Nothing was sent.');
});

test('a fee refusal without a saved amount still names the token at grade five or below', () => {
  const line = t('err.needFee.main', { fee: TESTNET.assets.PDEX.symbol });
  expect(line).toBe('You need PDEX for the network fee.');
  expect(grade(line)).toBeLessThanOrEqual(5);
});

test.each([
  ['activity.poolAddLine', 'PDEX/USDT pool deposit'],
  ['activity.poolRemoveLine', 'PDEX/USDT pool withdrawal'],
] as const)('%s names the action without claiming it went through', (key, expected) => {
  expect(COPY[key]).toBe(expected);
  expect(grade(COPY[key])).toBeLessThanOrEqual(5);
});

test.each([
  [15_400_000_000n, '0.0154', 'zero point zero one five four'],
  [15_400_000_001n, '0.015401', 'zero point zero one five four zero one'],
  [1n, '0.000001', 'zero point zero zero zero zero zero one'],
] as const)('Activity labels the saved fee quote at grade five for %s units', (units, shown, spoken) => {
  const fee = amountText(TESTNET, units, 'PDEX', 'up');
  const line = t('activity.feeQuote', { fee, token: TESTNET.assets.PDEX.symbol });
  expect(line).toBe(`You need PDEX for the network fee. The quote was ${shown}\u00a0PDEX.`);
  expect(grade(line.replace(shown, spoken))).toBeLessThanOrEqual(5);
});

test('direct Move estimate labels and quote reasons read at grade five', () => {
  for (const key of ['move.estimateMinimum', 'move.estimateFees', 'move.estimatePermission',
    'move.estimateBalance', 'move.estimateCap', 'move.estimateAmount', 'move.estimateAddress',
    'move.estimateReset', 'move.estimateNew', 'move.estimateAfter', 'move.estimateFailed', 'move.estimateWait', 'move.estimateWallet'] as const) {
    expect(grade(COPY[key]), key).toBeLessThanOrEqual(5);
  }
});
