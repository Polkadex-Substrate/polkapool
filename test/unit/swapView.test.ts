// The Swap card's pure view decisions: the primary button's label and action
// in every state (UX rule 5.8: a prior step is performed, not described),
// the field-driven exact-in / exact-out switch, the computed field's value,
// the rate, the tracker steps and the wallet phase.

import { describe, expect, test } from 'vitest';
import { fieldTexts, kindForField, rateBase, swapCta, switchForInput, trackerSteps, type CtaInput } from '../../src/features/swap/view.ts';
import { walletPhase } from '../../src/ui/WalletMenu.tsx';
import { DESKTOP } from '../../src/wallets/environment.ts';
import type { PreflightIssue } from '../../src/core/swap/preflight.ts';
import type { TxStateName } from '../../src/core/lifecycle/txMachine.ts';
import { COPY } from '../../src/copy/en.ts';

const idle = (code: PreflightIssue['code']): PreflightIssue => ({ code, severity: 'idle', copyKey: 'swap.quoting', vars: {} });
const block = (code: PreflightIssue['code'], vars: PreflightIssue['vars'] = {}): PreflightIssue => ({ code, severity: 'block', copyKey: 'err.unexpected.main', vars });
const ready: CtaInput = { wallet: 'connected', hasAccount: true, amountValid: true, text: '10', issues: [], impactLevel: 'none' };

describe('swapCta: the primary button', () => {
  test('the empty form is about the swap in every wallet state', () => {
    for (const wallet of ['none', 'loading', 'disconnected', 'connected'] as const) {
      expect(swapCta({ ...ready, wallet, text: '' })).toMatchObject({ key: 'nav.swap', disabled: true, action: 'none' });
    }
    expect(swapCta({ ...ready, wallet: 'none', hasAccount: false })).toMatchObject({ key: 'swap.cta.connect', action: 'connect', disabled: false });
  });
  test('an invalid amount cannot ask for a wallet', () => {
    for (const code of ['grammar', 'zero', 'tooManyDecimals', 'overflow', 'amountOutTooHigh'] as const) {
      expect(swapCta({ ...ready, wallet: 'none', hasAccount: false, issues: [block(code)] })).toMatchObject({ key: 'nav.swap', disabled: true });
    }
  });
  test('wallets installed but none connected (or still loading, or no account chosen): "Connect your Polkadex wallet", enabled', () => {
    for (const w of ['disconnected', 'loading'] as const) {
      expect(swapCta({ ...ready, wallet: w, hasAccount: false })).toMatchObject({ key: 'swap.cta.connect', action: 'connect', disabled: false });
    }
    expect(swapCta({ ...ready, hasAccount: false })).toMatchObject({ key: 'swap.cta.connect', action: 'connect', disabled: false });
  });
  test('an empty or whitespace-only input keeps Swap disabled', () => {
    for (const text of ['', '   ']) {
      expect(swapCta({ ...ready, text, issues: [idle('empty')] })).toMatchObject({ key: 'nav.swap', action: 'none', disabled: true });
    }
  });
  test('short of the token: "Not enough X", disabled, naming the token that is short', () => {
    expect(swapCta({ ...ready, issues: [block('notEnough', { asset: { text: 'PDEX' } })] })).toMatchObject({ key: 'swap.cta.insufficient', asset: 'PDEX', disabled: true, action: 'none' });
    expect(swapCta({ ...ready, issues: [block('notEnough', { asset: { text: 'USDT' } })] })).toMatchObject({ key: 'swap.cta.insufficient', asset: 'USDT', disabled: true });
    // The network fee is paid in PDEX, whichever way the swap goes.
    expect(swapCta({ ...ready, issues: [block('feeShort')] })).toMatchObject({ key: 'swap.cta.insufficient', asset: 'PDEX', disabled: true });
  });
  test('any other blocking issue: "Review swap", disabled (the reason is on screen beside it)', () => {
    for (const code of ['keepMin', 'status', 'noPool', 'mismatch', 'singleSourceCap'] as const) {
      expect(swapCta({ ...ready, issues: [block(code)] })).toMatchObject({ key: 'swap.review', disabled: true, action: 'none' });
    }
    // A notEnough issue whose token cannot be read is not guessed at.
    expect(swapCta({ ...ready, issues: [block('notEnough', { asset: { text: 'DOT' } })] })).toMatchObject({ key: 'swap.review', disabled: true });
  });
  test('waiting on a price, balance or fee: "Review swap", disabled, even at a high price change', () => {
    for (const code of ['quoting', 'updating', 'balances', 'feeEstimating'] as const) {
      expect(swapCta({ ...ready, issues: [idle(code)], impactLevel: 'confirm' })).toMatchObject({ key: 'swap.review', disabled: true });
    }
  });
  test('a price change at the confirm line: "Price change too high", danger, still opens the review (which asks again)', () => {
    expect(swapCta({ ...ready, impactLevel: 'confirm' })).toMatchObject({ key: 'swap.cta.impactHigh', action: 'review', disabled: false, tone: 'danger' });
  });
  test('ready: "Review swap", enabled, opens the review; a warning-level change does not relabel it', () => {
    expect(swapCta(ready)).toMatchObject({ key: 'swap.review', action: 'review', disabled: false, tone: 'primary' });
    expect(swapCta({ ...ready, impactLevel: 'warn' })).toMatchObject({ key: 'swap.review', action: 'review', disabled: false });
    expect(swapCta({ ...ready, impactLevel: null })).toMatchObject({ key: 'swap.review', action: 'review' });
  });
  test('wallet state outranks amount and issues: a disconnected user is never told about balances', () => {
    expect(swapCta({ ...ready, wallet: 'disconnected', hasAccount: false, issues: [block('notEnough', { asset: { text: 'PDEX' } })] }).key).toBe('swap.cta.connect');
  });
  test('environment blocks come before the wallet phase: never an enabled "Connect your Polkadex wallet" when swapping is impossible', () => {
    const phases: Array<Pick<CtaInput, 'wallet' | 'hasAccount'>> = [
      { wallet: 'none', hasAccount: false }, { wallet: 'loading', hasAccount: false },
      { wallet: 'disconnected', hasAccount: false }, { wallet: 'connected', hasAccount: false },
      { wallet: 'connected', hasAccount: true },
    ];
    for (const code of ['config', 'approvalsOff', 'capability', 'status', 'noPool', 'signing', 'protection'] as const) {
      for (const p of phases) {
        for (const text of ['', '0', '10']) {
          expect(swapCta({ ...ready, ...p, text, issues: [block(code)] }), `${code} ${p.wallet} ${p.hasAccount} "${text}"`)
            .toMatchObject({ key: 'swap.review', action: 'none', disabled: true });
        }
      }
    }
  });
  test('a connection delay cannot mask an invalid amount and offer the wallet', () => {
    expect(swapCta({ ...ready, text: '0', amountValid: false, wallet: 'disconnected', hasAccount: false, issues: [idle('offline')] }))
      .toMatchObject({ key: 'nav.swap', disabled: true, action: 'none' });
  });
  test('an idle connection state is not an environment block: the wallet steps still run', () => {
    for (const code of ['connecting', 'offline', 'wrongNetwork', 'poolUnknown'] as const) {
      expect(swapCta({ ...ready, wallet: 'disconnected', hasAccount: false, issues: [idle(code)] })).toMatchObject({ key: 'swap.cta.connect', disabled: false });
    }
  });
  test('every label exists in the copy file, and the labels the brief names read as named', () => {
    expect(COPY).not.toHaveProperty(['swap.cta.getWallet']);
    const keys = ['nav.swap', 'swap.cta.connect', 'swap.cta.enterAmount', 'swap.cta.insufficient', 'swap.cta.impactHigh', 'swap.review'] as const;
    for (const k of keys) expect(COPY[k]).toBeTruthy();
    expect(COPY['swap.cta.connect']).toBe('Connect your Polkadex wallet');
    expect(COPY['swap.cta.enterAmount']).toBe('Type an amount');
    expect(COPY['swap.cta.insufficient'].replace('{asset}', 'PDEX')).toBe('Not enough PDEX');
    expect(COPY['swap.cta.insufficient'].replace('{asset}', 'tUSDT')).toBe('Not enough tUSDT');
    expect(COPY['wallet.connectWallet']).toBe('Connect wallet');
    expect(COPY['move.enterAmount']).toBe('Enter an amount');
    expect(COPY['move.copy']).toBe('Copy');
    expect(COPY['swap.review']).toBe('Review swap');
    expect(COPY['swap.cta.impactHigh']).toBe('Price change too high');
  });
});

describe('the field the user types into sets the mode', () => {
  test('pay means spend exactly; receive means receive exactly', () => {
    expect(kindForField('pay')).toBe('exactIn');
    expect(kindForField('receive')).toBe('exactOut');
  });
  test('a switch is asked for only when the field differs from the current mode', () => {
    expect(switchForInput('receive', 'exactIn')).toBe('exactOut');
    expect(switchForInput('pay', 'exactOut')).toBe('exactIn');
    expect(switchForInput('pay', 'exactIn')).toBeNull();
    expect(switchForInput('receive', 'exactOut')).toBeNull();
  });
});

describe('fieldTexts: what each field shows', () => {
  const q = { amountIn: 100n * 10n ** 12n, amountOut: 17_100_388n };
  test('exact-in: pay is the typed text verbatim; receive is the quote, ungrouped, rounded down', () => {
    expect(fieldTexts({ kind: 'exactIn', text: '100', quote: q, decimalsIn: 12, decimalsOut: 6 })).toEqual({ pay: '100', receive: '17.100388', computed: 'receive' });
    const big = { amountIn: 1n, amountOut: 1_234_567_891_234n };
    expect(fieldTexts({ kind: 'exactIn', text: '1', quote: big, decimalsIn: 12, decimalsOut: 6 }).receive).toBe('1234567.891234');
    expect(fieldTexts({ kind: 'exactIn', text: '1', quote: { amountIn: 1n, amountOut: 1_999_999_999n }, decimalsIn: 0, decimalsOut: 12 }).receive).toBe('0.001999');
  });
  test('exact-out: receive is the typed text verbatim; pay is the quote rounded up (never flatters the user)', () => {
    const r = fieldTexts({ kind: 'exactOut', text: '5', quote: { amountIn: 29_123_456_100_000n, amountOut: 5_000_000n }, decimalsIn: 12, decimalsOut: 6 });
    expect(r).toEqual({ pay: '29.123457', receive: '5', computed: 'pay' });
  });
  test('no quote: the computed field is empty, never a zero standing in for "not known"', () => {
    expect(fieldTexts({ kind: 'exactIn', text: '100', quote: null, decimalsIn: 12, decimalsOut: 6 })).toEqual({ pay: '100', receive: '', computed: 'receive' });
    expect(fieldTexts({ kind: 'exactOut', text: '5', quote: null, decimalsIn: 12, decimalsOut: 6 })).toEqual({ pay: '', receive: '5', computed: 'pay' });
  });
});

describe('rateBase: one whole input token in output base units', () => {
  test('rounds down; null when the quote cannot state a rate', () => {
    expect(rateBase({ amountIn: 100n * 10n ** 12n, amountOut: 17_100_388n }, 12)).toBe(171_003n);
    expect(rateBase({ amountIn: 3n, amountOut: 10n }, 0)).toBe(3n);
    expect(rateBase(null, 12)).toBeNull();
    expect(rateBase({ amountIn: 0n, amountOut: 5n }, 12)).toBeNull();
    expect(rateBase({ amountIn: 5n, amountOut: 0n }, 12)).toBeNull();
  });
});

describe('trackerSteps', () => {
  const cases: Array<[TxStateName, string | undefined, string]> = [
    ['built', undefined, 'active todo todo todo'],
    ['signing', undefined, 'active todo todo todo'],
    ['rejected', undefined, 'error todo todo todo'],
    ['broadcast', undefined, 'done active todo todo'],
    ['invalid', undefined, 'done error todo todo'],
    ['dropped', undefined, 'done error todo todo'],
    ['inBlock', undefined, 'done done done active'],
    ['unconfirmed', undefined, 'done done done active'],
    ['unconfirmed', 'outcomeUnknown', 'done done active todo'],
    ['unconfirmed', 'noHash', 'done done active todo'],
    ['finalized', undefined, 'done done done done'],
  ];
  test.each(cases)('%s (%s): %s', (name, note, want) => {
    expect(trackerSteps({ name, ...(note ? { note } : {}) }).join(' ')).toBe(want);
  });
  // Only a failure read from a block reached the third step. A wallet that did not answer sent nothing (#545).
  test.each([
    ['failed in a block', { blockHash: '0xb' }, true, 'done done error todo'],
    ['refused by the network after the approval', {}, true, 'done error todo todo'],
    ['the wallet did not answer', {}, false, 'error todo todo todo'],
  ] as const)('failed, %s', (_name, state, sent, want) => {
    expect(trackerSteps({ name: 'failed', ...state }, sent).join(' ')).toBe(want);
  });
  test('an included swap whose outcome was not read is never drawn as included', () => {
    expect(trackerSteps({ name: 'unconfirmed', note: 'outcomeUnknown' })[2]).not.toBe('done');
  });
});

describe('walletPhase', () => {
  const base = { extensions: ['polkadot-js'], status: 'idle' as const, error: null, accounts: [], selected: null,
    enabled: [], pending: null, errorSource: null, missing: false, env: DESKTOP, otherNetwork: {}, hiddenNetworks: {} };
  const acct = { address: '5x', name: 'A', source: 'polkadot-js', signer: {} } as never;
  test('loading, none, disconnected, connected', () => {
    expect(walletPhase(null)).toBe('loading');
    expect(walletPhase({ ...base, extensions: [] })).toBe('none');
    expect(walletPhase(base)).toBe('disconnected');
    expect(walletPhase({ ...base, status: 'connecting' })).toBe('disconnected');
    expect(walletPhase({ ...base, status: 'error', error: 'noAccounts' })).toBe('disconnected');
    expect(walletPhase({ ...base, status: 'connected', accounts: [acct], selected: acct })).toBe('connected');
    expect(walletPhase({ ...base, status: 'connecting', accounts: [acct], selected: acct })).toBe('connected'); // asking a second extension
    // "connected" with no usable account is not connected.
    expect(walletPhase({ ...base, status: 'connected', accounts: [] })).toBe('disconnected');
  });
});
