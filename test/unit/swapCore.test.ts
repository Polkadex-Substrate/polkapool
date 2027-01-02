// Core pieces of M2: quote integrity (LLD 3.5a), refresh and pre-sign rules
// (FR-S1), the review model (J3, Appendix B), the tracker lines (LLD 3.9),
// price protection input (FR-S2), the fee planner (LLD 3.10), and SS58
// decoding under any prefix (UX rule 7.6).

import { describe, expect, test } from 'vitest';
import {
  integrityVerdict, judgeCrossCheck, quoteDeviationBps, sharedFinalized, toPoolOrder, usdtSideOf,
} from '../../src/core/quotes/integrity.ts';
import { presignDecision, quoteView } from '../../src/core/quotes/refresh.ts';
import { buildReview, confirmAllowed, impactLevelOf, swapResult } from '../../src/core/swap/review.ts';
import { txLine, txSucceeded } from '../../src/core/swap/txView.ts';
import { bpsToPercentText, effectiveProtection, parseProtectionPercent } from '../../src/core/swap/protectionInput.ts';
import { planFeePayer } from '../../src/core/fees/feeAssetPlanner.ts';
import { decodeAnySs58, encodeSs58, publicKeyOf, sameAccount } from '../../src/core/encoding/ss58.ts';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { DEFAULT_LIMITS } from '../../src/config/limits.ts';

const P = 10n ** 12n;
const R: readonly [bigint, bigint] = [2_227_222_222_222_222n, 399_110_075n];
const L = { deviationReviewBps: 200, deviationRefuseBps: 500, referenceMaxAgeBlocks: 20 };

describe('cross-check at a shared finalized block (LLD 3.5a)', () => {
  test('shared block is the lowest finalized number among those that answered; null without ours', () => {
    expect(sharedFinalized({ endpoint: 'a', finalized: 100 }, [{ endpoint: 'b', finalized: 98 }, { endpoint: 'c', finalized: null }])).toBe(98);
    expect(sharedFinalized({ endpoint: 'a', finalized: 100 }, [{ endpoint: 'b', finalized: 101 }])).toBe(100);
    expect(sharedFinalized({ endpoint: 'a', finalized: null }, [{ endpoint: 'b', finalized: 101 }])).toBeNull();
  });
  const mine = { endpoint: 'a', hash: '0xh', reserves: R };
  test('agreement to the base unit is a match, with the reference block', () => {
    expect(judgeCrossCheck(98, mine, [{ endpoint: 'b', hash: '0xh', reserves: [R[0], R[1]] }])).toEqual({ result: 'match', reference: { number: 98, reserves: R }, agreeing: 1 });
  });
  test('one base unit apart, or a different hash, is a mismatch', () => {
    expect(judgeCrossCheck(98, mine, [{ endpoint: 'b', hash: '0xh', reserves: [R[0], R[1] + 1n] }]).result).toBe('mismatch');
    expect(judgeCrossCheck(98, mine, [{ endpoint: 'b', hash: '0xother', reserves: R }]).result).toBe('mismatch');
    expect(judgeCrossCheck(98, mine, [{ endpoint: 'b', hash: '0xh', reserves: 'none' }]).result).toBe('mismatch');
  });
  test('an endpoint that did not answer is left out, never counted as agreement', () => {
    expect(judgeCrossCheck(98, mine, [{ endpoint: 'b', hash: null, reserves: null }])).toEqual({ result: 'unavailable', reference: { number: 98, reserves: R }, agreeing: 0 });
    expect(judgeCrossCheck(98, mine, [{ endpoint: 'b', hash: '0xh', reserves: null }, { endpoint: 'c', hash: '0xh', reserves: R }]).result).toBe('match');
    expect(judgeCrossCheck(98, mine, []).result).toBe('unavailable');
  });
  test('ours not answering is unavailable with no reference; both "no pool" agree with no reference', () => {
    expect(judgeCrossCheck(null, mine, [])).toEqual({ result: 'unavailable', reference: null, agreeing: 0 });
    expect(judgeCrossCheck(98, { endpoint: 'a', hash: null, reserves: null }, []).reference).toBeNull();
    expect(judgeCrossCheck(98, { endpoint: 'a', hash: '0xh', reserves: 'none' }, [{ endpoint: 'b', hash: '0xh', reserves: 'none' }])).toEqual({ result: 'match', reference: null, agreeing: 1 });
  });
  test('deviation of the quote mid price from the reference, rounded up', () => {
    expect(quoteDeviationBps(R, R)).toBe(0);
    expect(quoteDeviationBps([R[0], (R[1] * 103n) / 100n], R)).toBe(300);
    expect(quoteDeviationBps(R, null)).toBeNull();
    expect(quoteDeviationBps([0n, 1n], R)).toBeNull();
    expect(quoteDeviationBps(R, [1n, 0n])).toBeNull();
  });
  test('pool order and the USDT side of a trade', () => {
    expect(toPoolOrder(true, 1n, 2n)).toEqual([1n, 2n]);
    expect(toPoolOrder(false, 1n, 2n)).toEqual([2n, 1n]);
    expect(usdtSideOf(true, 5n, 7n)).toBe(7n);
    expect(usdtSideOf(false, 5n, 7n)).toBe(5n);
  });
});

describe('integrity verdict (NFR-22)', () => {
  const v = (o: Partial<Parameters<typeof integrityVerdict>[0]>) => integrityVerdict({ consistency: 'match', crossCheck: 'match', deviationBps: 0, storedDeviationBps: null, referenceAgeBlocks: 1, ...o }, L);
  test('match and small deviation: nothing to do', () => {
    expect(v({})).toEqual({ block: null, review: false, singleSource: false, deviation: 'ok', shownDeviationBps: 0 });
  });
  test('a lying endpoint (consistency or cross-check mismatch) blocks', () => {
    expect(v({ consistency: 'mismatch' }).block).toBe('mismatch');
    expect(v({ crossCheck: 'mismatch' }).block).toBe('mismatch');
  });
  test('3% move: review again; 6%: refuse', () => {
    expect(v({ deviationBps: 300 })).toMatchObject({ block: null, review: true, deviation: 'review', shownDeviationBps: 300 });
    expect(v({ deviationBps: 600 })).toMatchObject({ block: 'deviationRefuse', review: false, deviation: 'refuse' });
  });
  test('a 6% gap against a reference more than 20 blocks old says "confirmed state is behind", not "too fast"', () => {
    expect(v({ deviationBps: 600, referenceAgeBlocks: 20 })).toMatchObject({ block: 'deviationRefuse' });
    expect(v({ deviationBps: 600, referenceAgeBlocks: 21 })).toMatchObject({ block: 'referenceStale', review: false, deviation: 'refuse' });
    expect(v({ deviationBps: 600, referenceAgeBlocks: null })).toMatchObject({ block: 'deviationRefuse' });
    // An old reference with a small gap is no reason to stop.
    expect(v({ deviationBps: 10, referenceAgeBlocks: 500 })).toMatchObject({ block: null, review: false });
    // A lying endpoint is still named as such, whatever the reference age.
    expect(v({ crossCheck: 'mismatch', deviationBps: 600, referenceAgeBlocks: 500 }).block).toBe('mismatch');
  });
  test('single-source mode is labelled; the stored backstop can only ask for a look, never refuse', () => {
    expect(v({ crossCheck: 'unavailable' }).singleSource).toBe(true);
    expect(v({ storedDeviationBps: 900 })).toMatchObject({ block: null, review: true, shownDeviationBps: 900 });
    expect(v({ deviationBps: null, storedDeviationBps: 100 })).toMatchObject({ review: false, shownDeviationBps: null });
  });
});

describe('quote view and the pre-sign rule (FR-S1, LLD 3.5)', () => {
  const lim = { quoteMaxAgeBlocks: 1, quoteMaxAgeMs: 15_000 };
  test('"Updating" instead of an old number', () => {
    expect(quoteView(null, 5, 0, lim)).toBe('none');
    expect(quoteView({ atBlock: 5, fetchedAtMs: 0 }, null, 0, lim)).toBe('updating');
    expect(quoteView({ atBlock: 5, fetchedAtMs: 0 }, 6, 1_000, lim)).toBe('fresh');
    expect(quoteView({ atBlock: 5, fetchedAtMs: 0 }, 7, 1_000, lim)).toBe('updating');
    expect(quoteView({ atBlock: 5, fetchedAtMs: 0 }, 5, 20_000, lim)).toBe('updating');
  });
  const reviewed = { kind: 'exactIn' as const, amountIn: 100n, amountOut: 10_000n, deviationShown: false };
  const ok = { block: null, review: false };
  test('proceed when the fresh quote is at most 0.1% worse', () => {
    expect(presignDecision(reviewed, { kind: 'exactIn', amountIn: 100n, amountOut: 9_990n }, ok, 10)).toEqual({ action: 'proceed' });
    expect(presignDecision(reviewed, { kind: 'exactIn', amountIn: 100n, amountOut: 20_000n }, ok, 10)).toEqual({ action: 'proceed' });
  });
  test('worse by more than 0.1%: review again', () => {
    expect(presignDecision(reviewed, { kind: 'exactIn', amountIn: 100n, amountOut: 9_989n }, ok, 10)).toEqual({ action: 'reReview', reason: 'priceChanged' });
    const out = { kind: 'exactOut' as const, amountIn: 10_000n, amountOut: 5n, deviationShown: false };
    expect(presignDecision(out, { kind: 'exactOut', amountIn: 10_011n, amountOut: 5n }, ok, 10)).toEqual({ action: 'reReview', reason: 'priceChanged' });
    expect(presignDecision(out, { kind: 'exactOut', amountIn: 10_010n, amountOut: 5n }, ok, 10)).toEqual({ action: 'proceed' });
  });
  test('deviation asks for one look; a review that already showed it is enough', () => {
    expect(presignDecision(reviewed, { kind: 'exactIn', amountIn: 100n, amountOut: 10_000n }, { block: null, review: true }, 10)).toEqual({ action: 'reReview', reason: 'deviation' });
    expect(presignDecision({ ...reviewed, deviationShown: true }, { kind: 'exactIn', amountIn: 100n, amountOut: 10_000n }, { block: null, review: true }, 10)).toEqual({ action: 'proceed' });
  });
  test('refuse: no quote, another kind or amount, mismatch, too fast', () => {
    expect(presignDecision(reviewed, null, ok, 10)).toEqual({ action: 'refuse', reason: 'noQuote' });
    expect(presignDecision(reviewed, { kind: 'exactIn', amountIn: 100n, amountOut: 1n }, null, 10)).toEqual({ action: 'refuse', reason: 'noQuote' });
    expect(presignDecision(reviewed, { kind: 'exactOut', amountIn: 100n, amountOut: 10_000n }, ok, 10)).toEqual({ action: 'refuse', reason: 'noQuote' });
    expect(presignDecision(reviewed, { kind: 'exactIn', amountIn: 101n, amountOut: 10_000n }, ok, 10)).toEqual({ action: 'refuse', reason: 'noQuote' });
    expect(presignDecision({ ...reviewed, kind: 'exactOut' }, { kind: 'exactOut', amountIn: 100n, amountOut: 9n }, ok, 10)).toEqual({ action: 'refuse', reason: 'noQuote' });
    expect(presignDecision(reviewed, { kind: 'exactIn', amountIn: 100n, amountOut: 10_000n }, { block: 'mismatch', review: false }, 10)).toEqual({ action: 'refuse', reason: 'mismatch' });
    expect(presignDecision(reviewed, { kind: 'exactIn', amountIn: 100n, amountOut: 10_000n }, { block: 'deviationRefuse', review: false }, 10)).toEqual({ action: 'refuse', reason: 'deviationRefuse' });
  });
});

describe('review model (LLD 6.1, 6.2)', () => {
  const lim = { impactWarnBps: 500, impactConfirmBps: 1500 };
  const balances = { native: { free: 1000n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 50_000_000n, status: 'Liquid' as const } };
  test('E1 sell 100 PDEX: at least 17.014887, 4.29%, pool fee 0.3 PDEX, left after excludes the minimum', () => {
    const m = buildReview({ kind: 'exactIn', from: 'PDEX', to: 'USDT', quote: { amountIn: 100n * P, amountOut: 17_100_388n, reserveIn: R[0], reserveOut: R[1] }, protectionBps: 50, fee: 19_408_000_000n, balances, keepAlive: true, minBalancePdex: P, limits: lim });
    expect(m.minReceive).toEqual({ amount: 17_014_887n, asset: 'USDT', round: 'down' });
    expect(m.maxPay).toBeNull();
    expect(m.impactBps).toBe(429);
    expect(m.impactLevel).toBe('none');
    expect(m.poolFee).toEqual({ amount: 300_000_000_000n, asset: 'PDEX', round: 'up' });
    expect(m.networkFee).toEqual({ amount: 19_408_000_000n, asset: 'PDEX', round: 'up' });
    expect(m.leftAfter).toEqual([{ asset: 'PDEX', amount: 1000n * P - 100n * P - 19_408_000_000n }]);
    expect(m.pay.round).toBe('up');
    expect(m.receive.round).toBe('down');
  });
  test('E3 receive exactly 50 PDEX: pay at most 9.239125', () => {
    const m = buildReview({ kind: 'exactOut', from: 'USDT', to: 'PDEX', quote: { amountIn: 9_193_160n, amountOut: 50n * P, reserveIn: R[1], reserveOut: R[0] }, protectionBps: 50, fee: null, balances, keepAlive: true, minBalancePdex: P, limits: lim });
    expect(m.maxPay).toEqual({ amount: 9_239_125n, asset: 'USDT', round: 'up' });
    expect(m.minReceive).toBeNull();
    expect(m.impactBps).toBe(225);
    expect(m.networkFee).toBeNull();
    expect(m.leftAfter).toEqual([{ asset: 'USDT', amount: 50_000_000n - 9_193_160n }, { asset: 'PDEX', amount: null }]);
  });
  test('buying PDEX: PDEX left after counts the least that arrives, not only the fee (#550)', () => {
    const buy = { from: 'USDT' as const, to: 'PDEX' as const, quote: { amountIn: 9_193_160n, amountOut: 50n * P, reserveIn: R[1], reserveOut: R[0] }, protectionBps: 50, fee: 19_408_000_000n, balances, keepAlive: true, minBalancePdex: P, limits: lim };
    expect(buildReview({ kind: 'exactOut', ...buy }).leftAfter[1]).toEqual({ asset: 'PDEX', amount: 1050n * P - 19_408_000_000n });
    const sold = buildReview({ kind: 'exactIn', ...buy });
    expect(sold.leftAfter[1]).toEqual({ asset: 'PDEX', amount: 1000n * P - 19_408_000_000n + sold.minReceive!.amount });
  });
  test('E2 sell 1,000 PDEX: 30.9% needs high-impact confirmation; left after unknown when it does not fit; no balances', () => {
    const m = buildReview({ kind: 'exactIn', from: 'PDEX', to: 'USDT', quote: { amountIn: 1000n * P, amountOut: 123_413_560n, reserveIn: R[0], reserveOut: R[1] }, protectionBps: 50, fee: 1n, balances, keepAlive: false, minBalancePdex: P, limits: lim });
    expect(m.impactBps).toBe(3093);
    expect(m.impactLevel).toBe('confirm');
    expect(m.leftAfter).toEqual([{ asset: 'PDEX', amount: null }]);
    expect(m.keepAlive).toBe(false);
    const u = buildReview({ kind: 'exactIn', from: 'USDT', to: 'PDEX', quote: { amountIn: 60_000_000n, amountOut: 1n, reserveIn: R[1], reserveOut: R[0] }, protectionBps: 50, fee: 2000n * P, balances, keepAlive: true, minBalancePdex: P, limits: lim });
    expect(u.leftAfter).toEqual([{ asset: 'USDT', amount: null }, { asset: 'PDEX', amount: null }]);
    const u2 = buildReview({ kind: 'exactIn', from: 'USDT', to: 'PDEX', quote: { amountIn: 1_000_000n, amountOut: 1n, reserveIn: R[1], reserveOut: R[0] }, protectionBps: 50, fee: 5n, balances, keepAlive: true, minBalancePdex: P, limits: lim });
    expect(u2.leftAfter).toEqual([{ asset: 'USDT', amount: 49_000_000n }, { asset: 'PDEX', amount: 1000n * P - 5n + 1n }]);
    expect(buildReview({ kind: 'exactIn', from: 'PDEX', to: 'USDT', quote: { amountIn: 0n, amountOut: 0n, reserveIn: R[0], reserveOut: R[1] }, protectionBps: 50, fee: null, balances: null, keepAlive: true, minBalancePdex: P, limits: lim }).leftAfter).toEqual([]);
  });
  test('sell everything: PDEX below the minimum that the network removes with the wallet is not "left after" (audit MON-15)', () => {
    const ten = { native: { free: 10n * P, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'none' as const } };
    const sell = (amountIn: bigint, keepAlive: boolean) => buildReview({ kind: 'exactIn', from: 'PDEX', to: 'USDT', quote: { amountIn, amountOut: 1_000_000n, reserveIn: R[0], reserveOut: R[1] }, protectionBps: 50, fee: P / 100n, balances: ten, keepAlive, minBalancePdex: P, limits: lim });
    // free 10, in 9.4, fee 0.01: 0.59 would stay below the 1 PDEX minimum and goes with the wallet.
    expect(sell(94n * P / 10n, false).leftAfter).toEqual([{ asset: 'PDEX', amount: 0n, removed: 59n * P / 100n }]);
    // Exactly everything: nothing left, nothing removed.
    expect(sell(10n * P - P / 100n, false).leftAfter).toEqual([{ asset: 'PDEX', amount: 0n }]);
    // At or above the minimum the wallet stays, and so does the remainder.
    expect(sell(9n * P - P / 100n, false).leftAfter).toEqual([{ asset: 'PDEX', amount: P }]);
    // Keep-alive on: pre-flight never lets it end below the minimum; the figure is the plain remainder.
    expect(sell(94n * P / 10n, true).leftAfter).toEqual([{ asset: 'PDEX', amount: 59n * P / 100n }]);
  });
  test('impact levels and the confirm rule (J3)', () => {
    expect(impactLevelOf(499, lim)).toBe('none');
    expect(impactLevelOf(500, lim)).toBe('warn');
    expect(impactLevelOf(1500, lim)).toBe('confirm');
    expect(confirmAllowed('none', false, '', '1')).toBe(true);
    expect(confirmAllowed('warn', false, '', '1')).toBe(false);
    expect(confirmAllowed('warn', true, '', '1')).toBe(true);
    expect(confirmAllowed('confirm', true, '', '1000')).toBe(false);
    expect(confirmAllowed('confirm', true, '999', '1000')).toBe(false);
    expect(confirmAllowed('confirm', false, '1000', '1000')).toBe(false);
    expect(confirmAllowed('confirm', true, ' 1000 ', '1000')).toBe(true);
  });
  test('the result is the event, checked against the requested pair (FR-S6, LLD 5.3)', () => {
    const req = { from: 'Native' as const, to: { WithId: '777001' } };
    expect(swapResult({ requested: req, executed: { amountIn: 10n, amountOut: 20n, pathFirst: 'Native', pathLast: { WithId: '777001' } } })).toEqual({ kind: 'amounts', paid: 10n, received: 20n });
    expect(swapResult({ requested: req, executed: null })).toEqual({ kind: 'unreadable' });
    expect(swapResult({ requested: req, executed: { amountIn: 10n, amountOut: 20n, pathFirst: null, pathLast: null } })).toEqual({ kind: 'unreadable' });
    expect(swapResult({ requested: req, executed: { amountIn: 10n, amountOut: 20n, pathFirst: { WithId: '1' }, pathLast: { WithId: '777001' } } })).toEqual({ kind: 'unreadable' });
    expect(swapResult({ requested: req, executed: { amountIn: 10n, amountOut: 20n, pathFirst: 'Native', pathLast: { WithId: '777002' } } })).toEqual({ kind: 'unreadable' });
  });
});

describe('tracker lines (LLD 3.9)', () => {
  test('progress, success and the neutral cancel', () => {
    expect(txLine({ name: 'built' }, false)).toMatchObject({ copyKey: 'tx.ready', terminal: false });
    expect(txLine({ name: 'signing' }, false)).toMatchObject({ copyKey: 'tx.waitingWallet', tone: 'progress' });
    expect(txLine({ name: 'broadcast' }, false)).toEqual({ copyKey: 'tx.sent', tone: 'progress', terminal: false, error: null });
    expect(txLine({ name: 'broadcast' }, true)).toMatchObject({ copyKey: 'tx.sent', secondKey: 'tx.retracted' });
    expect(txLine({ name: 'inBlock' }, false)).toMatchObject({ copyKey: 'tx.confirmed', tone: 'success', terminal: false });
    expect(txLine({ name: 'unconfirmed' }, false)).toMatchObject({ copyKey: 'tx.unconfirmed', tone: 'neutral' });
    // Never "went through" without ExtrinsicSuccess.
    expect(txLine({ name: 'unconfirmed', note: 'outcomeUnknown' }, false)).toMatchObject({ copyKey: 'tx.checkingChain', tone: 'neutral', terminal: false });
    expect(txLine({ name: 'unconfirmed', note: 'noHash' }, false)).toMatchObject({ copyKey: 'tx.checkWallet', tone: 'neutral', terminal: false });
    expect(txSucceeded({ name: 'unconfirmed', note: 'outcomeUnknown' })).toBe(false);
    expect(txSucceeded({ name: 'unconfirmed', note: 'noHash' })).toBe(false);
    expect(txSucceeded({ name: 'unconfirmed' })).toBe(true);
    expect(txLine({ name: 'finalized' }, false)).toMatchObject({ copyKey: 'tx.done', terminal: true });
    expect(txLine({ name: 'rejected' }, false)).toMatchObject({ copyKey: 'err.walletRejected.main', tone: 'neutral', terminal: true });
  });
  test('failures map to the plain copy with what was spent', () => {
    const f = txLine({ name: 'failed', failure: { code: 'assetConversion.ProvidedMinimumNotSufficientForSwap' } }, false);
    expect(f).toMatchObject({ copyKey: 'err.priceMoved.main', secondKey: 'err.priceMoved.second', tone: 'error', terminal: true });
    expect(f.error?.spent).toBe('feeOnly');
    expect(txLine({ name: 'dropped', failure: { code: 'era.Expired' } }, false)).toMatchObject({ copyKey: 'err.dropped.main' });
    expect(txLine({ name: 'dropped' }, false)).toMatchObject({ copyKey: 'err.dropped.main' });
    expect(txLine({ name: 'invalid' }, false)).toMatchObject({ copyKey: 'err.notAccepted.main' });
    expect(txLine({ name: 'invalid', failure: { code: 'pool.Payment' } }, false)).toMatchObject({ copyKey: 'err.needFee.main' });
    expect(txLine({ name: 'failed' }, false)).toMatchObject({ copyKey: 'err.notAccepted.main' });
  });
  test('succeeded once included with clean events', () => {
    expect(['inBlock', 'finalized', 'unconfirmed'].every((n) => txSucceeded({ name: n as 'inBlock' }))).toBe(true);
    expect(['built', 'signing', 'broadcast', 'failed', 'dropped'].some((n) => txSucceeded({ name: n as 'inBlock' }))).toBe(false);
  });
});

describe('price protection input (FR-S2)', () => {
  test('percent to bps, at most two decimals, capped at 5%', () => {
    expect(parseProtectionPercent('0.5', 500)).toEqual({ ok: true, bps: 50 });
    expect(parseProtectionPercent(' 1 ', 500)).toEqual({ ok: true, bps: 100 });
    expect(parseProtectionPercent('0.05', 500)).toEqual({ ok: true, bps: 5 });
    expect(parseProtectionPercent('5', 500)).toEqual({ ok: true, bps: 500 });
    expect(parseProtectionPercent('0', 500)).toEqual({ ok: true, bps: 0 });
    expect(parseProtectionPercent('5.01', 500)).toEqual({ ok: false, reason: 'tooHigh' });
    expect(parseProtectionPercent('0.125', 500)).toEqual({ ok: false, reason: 'tooManyDecimals' });
    expect(parseProtectionPercent('', 500)).toEqual({ ok: false, reason: 'empty' });
    expect(parseProtectionPercent(undefined as unknown as string, 500)).toEqual({ ok: false, reason: 'empty' });
    for (const bad of ['1,5', '-1', '.5', '5.', 'abc', '1e1']) expect(parseProtectionPercent(bad, 500)).toEqual({ ok: false, reason: 'grammar' });
  });
  test('bps to percent text', () => {
    expect([10, 50, 100, 5, 0, 500, 125].map(bpsToPercentText)).toEqual(['0.1', '0.5', '1', '0.05', '0', '5', '1.25']);
    expect(() => bpsToPercentText(-1)).toThrow(RangeError);
    expect(() => bpsToPercentText(1.5)).toThrow(RangeError);
  });
  test('the value used: preset, valid custom, or the default with the custom error shown', () => {
    expect(effectiveProtection({ preset: 100, custom: '' }, DEFAULT_LIMITS)).toEqual({ bps: 100, customError: null });
    expect(effectiveProtection({ preset: 77, custom: '' }, DEFAULT_LIMITS)).toEqual({ bps: 50, customError: null });
    expect(effectiveProtection({ preset: null, custom: '2.5' }, DEFAULT_LIMITS)).toEqual({ bps: 250, customError: null });
    expect(effectiveProtection({ preset: null, custom: '9' }, DEFAULT_LIMITS)).toEqual({ bps: 50, customError: 'tooHigh' });
  });
});

describe('fee payer (LLD 3.10)', () => {
  const base = { feePdex: 100n, spendablePdex: 1000n, usdtSpendable: 0n, usdtLeavingInTx: 0n, feeInUsdtAllowed: false, usdtForFee: null };
  test('PDEX first; USDT only when allowed and it fits; otherwise how much PDEX is missing', () => {
    expect(planFeePayer(base)).toEqual({ asset: 'PDEX' });
    expect(planFeePayer({ ...base, spendablePdex: 30n })).toEqual({ asset: 'none', needPdex: 70n });
    expect(planFeePayer({ ...base, spendablePdex: -5n })).toEqual({ asset: 'none', needPdex: 105n }); // below the minimum: that gap is missing too
    expect(planFeePayer({ ...base, spendablePdex: 0n, feeInUsdtAllowed: true, usdtForFee: 20n, usdtSpendable: 100n, usdtLeavingInTx: 80n })).toEqual({ asset: 'USDT', estUsdt: 20n });
    expect(planFeePayer({ ...base, spendablePdex: 0n, feeInUsdtAllowed: true, usdtForFee: 20n, usdtSpendable: 100n, usdtLeavingInTx: 81n })).toEqual({ asset: 'none', needPdex: 100n });
    expect(planFeePayer({ ...base, spendablePdex: 0n, feeInUsdtAllowed: true, usdtForFee: null, usdtSpendable: 100n })).toEqual({ asset: 'none', needPdex: 100n });
    expect(planFeePayer({ ...base, spendablePdex: 0n, feeInUsdtAllowed: false, usdtForFee: 1n, usdtSpendable: 100n })).toEqual({ asset: 'none', needPdex: 100n });
    expect(() => planFeePayer({ ...base, feePdex: -1n })).toThrow(RangeError);
  });
});

describe('SS58 under any prefix (UX rule 7.6: compare keys, never printed text)', () => {
  const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
  const key = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
  const at88 = encodeSs58(key, hash, 88);
  const at42 = encodeSs58(key, hash, 42);
  const at0 = encodeSs58(key, hash, 0);
  test('decodes any prefix with the checksum verified', () => {
    expect(at88.startsWith('es')).toBe(true);
    for (const [a, p] of [[at88, 88], [at42, 42], [at0, 0]] as const) {
      const d = decodeAnySs58(a, hash);
      expect(d.ok && d.prefix).toBe(p);
      expect(d.ok && Array.from(d.publicKey)).toEqual(Array.from(key));
    }
  });
  test('rejects what is not an address', () => {
    expect(decodeAnySs58('', hash)).toEqual({ ok: false, reason: 'empty' });
    expect(decodeAnySs58(undefined as unknown as string, hash)).toEqual({ ok: false, reason: 'empty' });
    expect(decodeAnySs58('0x1234', hash)).toEqual({ ok: false, reason: 'hex' });
    expect(decodeAnySs58('0OIl', hash)).toEqual({ ok: false, reason: 'alphabet' });
    expect(decodeAnySs58('z'.repeat(60), hash).ok).toBe(false);
    const broken = at42.slice(0, -1) + (at42.endsWith('a') ? 'b' : 'a');
    expect(decodeAnySs58(broken, hash).ok).toBe(false);
  });
  test('same account across prefixes; different keys or undecodable input are never the same', () => {
    expect(sameAccount(at88, at42, hash)).toBe(true);
    expect(sameAccount(at0, at88, hash)).toBe(true);
    const other = encodeSs58(Uint8Array.from({ length: 32 }, () => 9), hash, 88);
    expect(sameAccount(at88, other, hash)).toBe(false);
    expect(sameAccount(at88, 'nonsense', hash)).toBe(false);
    expect(sameAccount('', at88, hash)).toBe(false);
  });
  test('public key of an address (S8-2 signer match): 32 bytes at any prefix; empty, so matching nothing, when it does not decode', () => {
    expect(publicKeyOf(at88, hash)).toEqual(publicKeyOf(at42, hash));
    expect(publicKeyOf(at88, hash).length).toBe(32);
    expect(publicKeyOf('nonsense', hash)).toEqual(new Uint8Array(0));
  });
  test('a byte above 127 is not a valid prefix byte', () => {
    expect(decodeAnySs58('5' + 'z'.repeat(47), hash).ok).toBe(false);
  });
});
