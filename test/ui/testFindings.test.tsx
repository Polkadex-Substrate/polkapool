// @vitest-environment happy-dom
// Faults found by hand on the test network (#545 to #551).
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { TxTracker } from '../../src/features/swap/TxTracker.tsx';
import { PoolTxTracker } from '../../src/features/pool/PoolTxTracker.tsx';
import { ReviewSheet } from '../../src/features/swap/ReviewSheet.tsx';
import { WalletConnectOptions } from '../../src/ui/WalletMenu.tsx';
import { TokenPanel } from '../../src/ui/TokenPanel.tsx';
import { dateTimeText } from '../../src/ui/dateTime.ts';
import { buildReview } from '../../src/core/swap/review.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { shortAddress } from '../../src/features/swap/format.ts';
import { t } from '../../src/copy/en.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import type { WalletController, WalletSnapshot } from '../../src/wallets/walletController.ts';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const svc = { net: TESTNET } as AppServicesValue;
const OWNER = 'esOwner1111111111111111111111111111111111111111', OTHER = 'esOther2222222222222222222222222222222222222222';
const steps = () => [...document.querySelectorAll('.step')].map(s => s.className.replace('step step-', ''));
const tx = (state: object, hash?: string) => ({ from: 'PDEX', to: 'USDT', plan: { kind: 'add' }, state, retracted: false, feePaid: null, result: null, after: null,
  record: { account: OWNER, supportCode: '0x1234', amounts: {}, legs: [{ ...(hash ? { txHash: hash } : {}) }] } });
const swap = (state: object, account: string | null, hash?: string): any => ({ account, tx: tx(state, hash), quote: null, preflight: { max: null } });
const pool = (state: object, account: string | null, hash?: string): any => ({ account, tx: tx(state, hash), state: null, form: { side: 'PDEX' }, remove: { maxShares: null } });
const TIMEOUT = { name: 'failed', failure: { code: 'sign.WalletTimeout' } };

test.each([
  ['swap', () => <TxTracker svc={svc} snap={swap(TIMEOUT, OWNER)} onAgain={() => {}} />],
  ['pool deposit', () => <PoolTxTracker svc={svc} snap={pool(TIMEOUT, OWNER)} onAgain={() => {}} />],
])('a %s the wallet never answered shows no tick', (_name, view) => {
  render(view());
  expect(screen.getByText(/Nothing was sent/)).toBeTruthy();
  expect(steps()).toEqual(['error', 'todo', 'todo', 'todo']);
});

test.each([
  ['swap', (account: string | null) => <TxTracker svc={svc} snap={swap({ name: 'broadcast' }, account)} onAgain={() => {}} />],
  ['pool', (account: string | null) => <PoolTxTracker svc={svc} snap={pool({ name: 'broadcast' }, account)} onAgain={() => {}} />],
])('a %s card names its account once another one is in use', (_name, view) => {
  const line = t('tx.otherAccount', { address: shortAddress(OWNER) });
  const { rerender } = render(view(OWNER));
  expect(screen.queryByText(line)).toBeNull();
  rerender(view(OTHER));
  expect(screen.getByText(line)).toBeTruthy();
  rerender(view(null));
  expect(screen.getByText(line)).toBeTruthy();
});

test('waiting for a wallet gives a hint after a while, and drops it when the wallet answers', () => {
  const snap = { status: 'connecting', error: null, extensions: ['talisman'], selected: null, accounts: [], enabled: [], pending: 'talisman', errorSource: null,
    missing: false, env: { mobile: false, nova: false }, otherNetwork: {}, hiddenNetworks: {} } as unknown as WalletSnapshot;
  const wallet = { connect: vi.fn() } as unknown as WalletController;
  const { rerender } = render(<WalletConnectOptions wallet={wallet} snapshot={snap} />);
  act(() => { vi.advanceTimersByTime(7_000); });
  expect(screen.queryByText(t('wallet.connectingHelp'))).toBeNull();
  act(() => { vi.advanceTimersByTime(2_000); });
  expect(screen.getByText(t('wallet.connectingHelp')).closest('[role="status"]')).toBeTruthy();
  rerender(<WalletConnectOptions wallet={wallet} snapshot={{ ...snap, status: 'idle' }} />);
  expect(screen.queryByText(t('wallet.connectingHelp'))).toBeNull();
});

test('the review shows an exact amount to pay as it is, never rounded above the balance', () => {
  const P = 10n ** 12n, pay = 998_976_710_412_345n;
  const model = buildReview({ kind: 'exactIn', from: 'PDEX', to: 'USDT', quote: { amountIn: pay, amountOut: 17_100_388n, reserveIn: 2227n * P, reserveOut: 399_110_075n }, protectionBps: 50, fee: 1n, balances: null, keepAlive: true, minBalancePdex: P, limits: TESTNET.limits });
  const s: any = { confirmEnabled: true, preflight: { issues: [] }, review: { model, notice: null, deviationBps: null, singleSource: false, checking: false, acknowledged: false, retyped: '', typedText: '998.976710412345', plan: { sendTo: OWNER }, call: { section: 'a', method: 'b', args: {}, callHex: '0x' } } };
  render(<ReviewSheet svc={svc} s={s} c={{} as any} account={null} />);
  expect(document.querySelector('.review-hero .hero-amount')!.textContent).toBe('998.976710412345\u00a0PDEX');
});

test('a fixed token box names the network, as the Swap card does', () => {
  for (const asset of ['PDEX', 'USDT'] as const) {
    const view = render(<TokenPanel id="a" name="a" label="You add" asset={asset} net={TESTNET} inputRef={{ current: null }} value="" computed={false} tag={null} updating={false} balance={null} onChange={() => {}} issueId="b" max={null} />);
    expect(view.container.querySelector('.token-name')!.textContent).toBe(TESTNET.label);
    view.unmount();
  }
});

test('a date names its month and its time zone', () => {
  const text = dateTimeText(Date.UTC(2027, 0, 2, 12, 5));
  expect(text).toMatch(/Jan/);
  expect(text).toMatch(/2027/);
  expect(text).toMatch(/(UTC|GMT|[A-Z]{2,5})([+-]\d+(:\d+)?)?$/);
});
