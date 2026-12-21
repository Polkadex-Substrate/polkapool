// The Pool card's primary button and linked fields, decided without React.

import { describe, expect, test } from 'vitest';
import { addFieldTexts, poolCta, REMOVE_PERCENTS, sharesOf, type PoolCtaInput } from '../../src/features/pool/view.ts';
import type { PoolIssue } from '../../src/core/pool/preflight.ts';

const issue = (code: PoolIssue['code'], severity: PoolIssue['severity'] = 'block', vars: PoolIssue['vars'] = {}): PoolIssue => ({ code, severity, copyKey: 'x', vars });
const base: PoolCtaInput = { tab: 'add', wallet: 'connected', hasAccount: true, hasAmount: true, issues: [] };
const cta = (o: Partial<PoolCtaInput>) => poolCta({ ...base, ...o });

describe('primary button (UX rule 5.8, like the swap)', () => {
  test('ready: review the amount to add or withdraw', () => {
    expect(cta({})).toEqual({ key: 'pool.cta.reviewAdd', asset: null, action: 'review', disabled: false });
    expect(cta({ tab: 'remove' })).toEqual({ key: 'pool.cta.reviewRemove', asset: null, action: 'review', disabled: false });
  });
  test('environment blocks first: never an enabled Connect wallet when nothing can happen here', () => {
    for (const code of ['config', 'approvalsOff', 'capability', 'status', 'noPool', 'emptyPool'] as const) {
      expect(cta({ wallet: 'disconnected', issues: [issue(code)] })).toMatchObject({ key: 'pool.cta.reviewAdd', action: 'none', disabled: true });
    }
    for (const code of ['signing', 'protection', 'zero', 'grammar', 'tooSmall', 'tooManyDecimals', 'tooLarge'] as const) {
      expect(cta({ hasAccount: false, issues: [issue(code)] })).toMatchObject({ action: 'none', disabled: true });
    }
    for (const code of ['connecting', 'offline', 'wrongNetwork', 'poolUnknown', 'reading'] as const) {
      expect(cta({ wallet: 'none', issues: [issue(code, 'idle')] })).toMatchObject({ action: 'none', disabled: true });
    }
  });
  test('only a valid entry offers the wallet picker, even with no extension', () => {
    for (const wallet of ['none', 'loading', 'disconnected', 'connected'] as const) {
      const waiting = { wallet, hasAccount: false, issues: [issue('connect', 'idle')] };
      expect(cta(waiting)).toMatchObject({ key: 'wallet.connectWallet', action: 'connect', disabled: false });
      expect(cta({ ...waiting, hasAmount: false })).toMatchObject({ key: 'pool.cta.add', action: 'none', disabled: true });
      expect(cta({ ...waiting, tab: 'remove', hasAmount: false })).toMatchObject({ key: 'pool.tab.remove', action: 'none', disabled: true });
    }
  });
  test('a selected wallet still waiting for pool account sync cannot review', () => {
    expect(cta({ issues: [issue('connect', 'idle')] })).toMatchObject({ action: 'none', disabled: true });
  });
  test('no pool shares: said on the button, disabled (withdraw only)', () => {
    expect(cta({ tab: 'remove', hasAmount: false, issues: [issue('noShares')] })).toMatchObject({ key: 'pool.cta.noShares', disabled: true });
  });
  test('Not enough X names the short token; the network fee is PDEX', () => {
    expect(cta({ issues: [issue('notEnough', 'block', { asset: { text: 'USDT' } })] })).toMatchObject({ key: 'pool.cta.notEnough', asset: 'USDT', disabled: true });
    expect(cta({ issues: [issue('notEnough', 'block', { asset: { text: 'PDEX' } })] })).toMatchObject({ asset: 'PDEX' });
    expect(cta({ issues: [issue('feeShort')] })).toMatchObject({ key: 'pool.cta.notEnough', asset: 'PDEX' });
    expect(cta({ issues: [issue('notEnough', 'block', { asset: { text: 'DOT' } })] })).toMatchObject({ key: 'pool.cta.reviewAdd', disabled: true });
    expect(cta({ issues: [issue('notEnough', 'block', { asset: { amount: 1n, asset: 'PDEX', round: 'up' } })] })).toMatchObject({ key: 'pool.cta.reviewAdd', disabled: true });
  });
  test('other blocks and waiting steps disable the review', () => {
    expect(cta({ issues: [issue('reserveLeft')], tab: 'remove' })).toMatchObject({ key: 'pool.cta.reviewRemove', disabled: true });
    expect(cta({ issues: [issue('updating', 'idle')] })).toMatchObject({ key: 'pool.cta.reviewAdd', action: 'none', disabled: true });
  });
});

describe('linked deposit fields', () => {
  const decimals = { PDEX: 12, USDT: 6 };
  const plan = { pdexDesired: 55_804_710_573_197n, usdtDesired: 9_999_999n };
  test('the typed field keeps the text; the other shows the linked amount, rounded up (it is paid), ungrouped', () => {
    expect(addFieldTexts({ side: 'USDT', text: '10', plan, decimals })).toEqual({ PDEX: '55.804711', USDT: '10', computed: 'PDEX' });
    expect(addFieldTexts({ side: 'PDEX', text: '55.804710573197', plan, decimals })).toEqual({ PDEX: '55.804710573197', USDT: '9.999999', computed: 'USDT' });
    expect(addFieldTexts({ side: 'PDEX', text: '1000000', plan: { pdexDesired: 0n, usdtDesired: 179_196_000_000n }, decimals }).USDT).toBe('179196');
  });
  test('no plan: the other field is empty, never a zero', () => {
    expect(addFieldTexts({ side: 'USDT', text: '0.0000001', plan: null, decimals })).toEqual({ PDEX: '', USDT: '0.0000001', computed: 'PDEX' });
  });
  test('percentages offered and share formatting', () => {
    expect(REMOVE_PERCENTS).toEqual([25, 50, 75, 100]);
    expect(sharesOf(942_809_041_582n)).toBe('942,809,041,582');
    expect(sharesOf(0n)).toBe('0');
  });
});
