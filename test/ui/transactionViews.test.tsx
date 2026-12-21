// @vitest-environment happy-dom
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TxTracker } from '../../src/features/swap/TxTracker.tsx';
import { PoolTxTracker } from '../../src/features/pool/PoolTxTracker.tsx';
import { ReviewSheet } from '../../src/features/swap/ReviewSheet.tsx';
import { PoolReviewSheet } from '../../src/features/pool/PoolReviewSheet.tsx';
import { TxProgress } from '../../src/ui/TxProgress.tsx';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { TESTNET, MAINNET } from '../../src/config/networks.ts';
import { buildReview } from '../../src/core/swap/review.ts';
import { amountText, decimalsOfAsset, issueText, symbolOf } from '../../src/features/swap/format.ts';
import { t } from '../../src/copy/en.ts';
import { MoveHistory, MoveProgress } from '../../src/features/bridge/MoveRecords.tsx';
import { movesForAccount } from '../../src/features/bridge/history.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { HelpPage } from '../../src/features/help/HelpPage.tsx';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom';
import type { MoveController, MoveSnapshot } from '../../src/features/bridge/controller.ts';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';

const svc = { net: TESTNET } as AppServicesValue;
// A network with a 24 hour delivery window (testnet has none: noDeadline.test.tsx).
const WINDOWED = { ...TESTNET, bridge: { ...TESTNET.bridge!, timeoutSeconds: 86400 } };
const HASH = `0x${'ab'.repeat(32)}`;
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
test('move history shows only this wallet, explains long delivery delays and allows hash recovery', async () => {
  const hash = (b: Uint8Array) => blake2AsU8a(b, 512), owner = encodeSs58(new Uint8Array(32).fill(7), hash), user = userEvent.setup();
  let snap = { account: null, record: null, history: [], unchecked: [] } as unknown as MoveSnapshot;
  const c = { subscribe: () => () => {}, getSnapshot: () => snap, recoverHash: vi.fn(), poll: vi.fn() } as unknown as MoveController;
  const service = { ...svc, hash, factories: { now: () => 7200000 } } as AppServicesValue;
  const view = render(<><MoveHistory svc={service} c={c} records={movesForAccount(snap.history, snap.account, hash)} /><MoveProgress svc={service} c={c} /></>); expect(view.container.textContent).toBe('');
  const record = savedMove({ id: 'first', sender: owner, created: 1, hash: HASH, state: 'delivery', commitment: HASH, timeoutSeconds: 86400 });
  snap = { ...snap, account: owner, record, history: [record] }; view.rerender(<MoveHistory svc={service} c={c} records={movesForAccount(snap.history, snap.account, hash)} />);
  expect(screen.getByText(t('move.delayed'))).toBeTruthy(); await user.click(screen.getByRole('button', { name: t('move.recheck') })); expect(c.poll).toHaveBeenCalledWith('first');
  snap = { ...snap, record: { ...record, state: 'unknown', hash: null, commitment: null } }; view.rerender(<MoveProgress svc={service} c={c} />);
  await user.type(screen.getByLabelText(t('move.recoverHash')), HASH); await user.click(screen.getByRole('button', { name: t('move.recover') })); expect(c.recoverHash).toHaveBeenCalledWith(HASH, 'first');
  view.rerender(<MoveHistory svc={{ ...service, hash: null }} c={c} records={movesForAccount(snap.history, snap.account, null)} />); expect(view.container.textContent).toBe('');
});
// Only the browser comparison writes simulated tracker markup.
function checkUnreadableReceipt(state: 'swap' | 'add' | 'remove') {
  const message = t(state === 'swap' ? 'swap.result.unreadable' : 'pool.result.unreadable');
  const status = screen.getByText(message).closest('[role="status"]')!;
  expect(status.getAttribute('aria-live')).toBe('polite');
  expect(status.querySelector('.result')).toBeNull();
  expect(status.textContent).not.toContain(t('pool.result.settled'));
  const dir = process.env.POLKAPOOL_RECEIPT_PREVIEWS;
  if (dir) writeFileSync(join(dir, state + '.html'), status.closest('.tracker')!.outerHTML, { flag: 'wx' });
}

test.each(['signing', 'unconfirmed', 'failed', 'finalized'] as const)('swap tracker explains %s without inventing missing amounts', (name) => {
  const snap: any = { tx: { from: 'PDEX', to: 'USDT', state: { name, ...(name === 'failed' ? { failure: { code: 'swap.slippage' } } : {}) }, retracted: false,
    feePaid: null, record: { supportCode: '0x1234', amounts: {}, legs: [{}] }, result: name === 'finalized' ? { kind: 'unreadable' } : null }, quote: null, preflight: { max: null } };
  const view = render(<TxTracker svc={svc} snap={snap} onAgain={() => {}} />);
  expect(screen.getByRole('heading', { name: t('tx.title') })).toBeTruthy();
  if (name === 'finalized') checkUnreadableReceipt('swap');
  else expect(screen.queryByText(t('swap.result.unreadable'))).toBeNull();
  view.rerender(<TxTracker svc={svc} snap={{ ...snap, tx: null }} onAgain={() => {}} />); expect(view.container.textContent).toBe('');
});
test.each(['add', 'remove'] as const)('pool %s overflow gives advice for the pool, not a swap', kind => {
  const snap = {
    state: null, form: { side: 'PDEX' }, remove: { maxShares: null },
    tx: {
      plan: { kind }, state: { name: 'failed', failure: { code: 'assetConversion.Overflow' } },
      feePaid: null, record: { supportCode: '0x1234', amounts: {}, legs: [{}] }, retracted: false,
    },
  } as unknown as Parameters<typeof PoolTxTracker>[0]['snap'];
  render(<PoolTxTracker svc={svc} snap={snap} onAgain={() => {}} />);
  expect(Array.from(screen.getByRole('status').querySelectorAll('p'), p => p.textContent)).toEqual([
    'This amount is too large.', 'Try a smaller amount.',
  ]);
});

test.each(['add', 'remove'] as const)('pool %s tracker handles tiny positions, absent results and retained fees', (kind) => {
  const snap: any = { state: null, form: { side: 'PDEX' }, remove: { maxShares: null }, tx: { plan: { kind }, state: { name: 'finalized' }, retracted: false,
    feePaid: null, record: { supportCode: '0x1234', amounts: { fee: '1' }, legs: [{}] }, result: { kind: 'amounts', pdex: 1n, usdt: 1n, shares: 1n }, after: { tiny: true, shareBps: 0 } } };
  const view = render(<PoolTxTracker svc={svc} snap={snap} onAgain={() => {}} />);
  expect(screen.getByText(t(kind === 'add' ? 'pool.result.sharesReceived' : 'pool.result.sharesReturned', { shares: '1' }))).toBeTruthy();
  if (kind === 'add') expect(screen.getByText(t('pool.result.shareNowTiny'))).toBeTruthy();
  snap.tx.result = { kind: 'unreadable' }; snap.tx.after = null; snap.tx.record.amounts = {}; snap.tx.state.failure = { code: 'pool.Unknown' };
  view.rerender(<PoolTxTracker svc={svc} snap={snap} onAgain={() => {}} />); checkUnreadableReceipt(kind);
  snap.tx.result = null; view.rerender(<PoolTxTracker svc={svc} snap={snap} onAgain={() => {}} />); expect(screen.getByText(t('pool.result.settled'))).toBeTruthy();
  expect(screen.queryByText(t('pool.result.unreadable'))).toBeNull();
  view.rerender(<PoolTxTracker svc={svc} snap={{ ...snap, tx: null }} onAgain={() => {}} />); expect(view.container.textContent).toBe('');
});
// An unreadable result alone is not evidence that the transaction succeeded.
test.each(['swap', 'add', 'remove'] as const)('%s never reports success for failed or uncertain transactions with an unreadable result', kind => {
  for (const state of [
    { name: 'failed', failure: { code: 'swap.slippage' } },
    { name: 'unconfirmed', note: 'outcomeUnknown' },
  ]) {
    const tx = {
      state, retracted: false, feePaid: null, result: { kind: 'unreadable' },
      record: { supportCode: '0x1234', amounts: {}, legs: [{}] },
    };
    const snap: any = kind === 'swap'
      ? { tx: { ...tx, from: 'PDEX', to: 'USDT' }, quote: null, preflight: { max: null } }
      : { tx: { ...tx, plan: { kind } }, state: null, form: { side: 'PDEX' }, remove: { maxShares: null } };
    const Tracker = kind === 'swap' ? TxTracker : PoolTxTracker;
    const view = render(<Tracker svc={svc} snap={snap} onAgain={() => {}} />);
    const status = view.container.querySelector('.tracker-status')!;
    expect(status.textContent).toBeTruthy();
    expect.soft(status.textContent, state.name).not.toContain(t(kind === 'swap' ? 'swap.result.unreadable' : 'pool.result.unreadable'));
    view.unmount();
  }
});

test('tracker links to the configured explorer and clipboard errors remain recoverable', async () => {
  const user = userEvent.setup(), onAgain = vi.fn();
  const props = { net: { ...TESTNET, explorer: { ...TESTNET.explorer, extrinsicUrl: 'https://explorer.example/tx/{hash}' } }, title: 'Tracking', state: { name: 'failed' as const }, retracted: true, supportCode: 'code', txHash: HASH, vars: {}, result: null, againLabel: 'Try again', onAgain };
  const view = render(<TxProgress {...props} />); expect(screen.getByRole('link').getAttribute('href')).toBe(`https://explorer.example/tx/${HASH}`);
  await user.click(screen.getByRole('button', { name: 'Try again' })); expect(onAgain).toHaveBeenCalledOnce();
  view.rerender(<TxProgress {...props} net={TESTNET} />); vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'));
  await user.click(screen.getByRole('button', { name: t('reference.copy', { reference: t('details.txHash') }) })); expect(screen.queryByText(t('activity.copied'))).toBeNull();
  await user.click(screen.getByRole('button', { name: t('reference.copy', { reference: t('details.txHash') }) })); expect(screen.getByText(t('activity.copied'))).toBeTruthy();
  view.rerender(<TxProgress {...props} txHash={null} />); expect(screen.queryByRole('link')).toBeNull();
});
test('the named progress list keeps all four steps while a failure is not yet final', () => {
  render(<TxProgress net={TESTNET} title="Tracking" state={{ name: 'unconfirmed', note: 'failedInBlock' }}
    retracted={false} supportCode="code" txHash={HASH} vars={{}} result={null} againLabel="Try again" onAgain={vi.fn()} />);
  const steps = screen.getByRole('list', { name: 'Your progress' });
  expect(within(steps).getAllByRole('listitem').map(step => step.textContent)).toEqual([
    'Approve in your wallet', 'Sending to the network', 'Included', 'Final confirmation',
  ]);
});

test('the pending failure warning explains the wait and rules out an early retry', () => {
  render(<TxProgress net={TESTNET} title="Tracking" state={{ name: 'unconfirmed', note: 'failedInBlock' }}
    retracted={false} supportCode="code" txHash={HASH} vars={{}} result={null} againLabel="Try again" onAgain={vi.fn()} />);
  const status = screen.getByText('The network says this did not go through, but that answer is not final yet.').closest<HTMLElement>('[role="status"]')!;
  expect(status.getAttribute('aria-live')).toBe('polite');
  expect(within(status).getByText('We need final confirmation to know if this failed. Do not try again yet.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
});

test.each([
  { state: { name: 'unconfirmed' }, again: true,
    lines: ['This was included. We have not seen final confirmation for it yet.'] },
  { state: { name: 'unconfirmed', note: 'outcomeUnknown' }, again: false,
    lines: ['We do not know the result yet. We are checking with the network.'] },
  { state: { name: 'unconfirmed', note: 'sendUnknown' }, again: false,
    lines: [
      'You approved this in your wallet, but the network did not answer. It may still go through.',
      'Check Activity before you try again. We are checking if this went through on the network.',
    ] },
] as const)('tracker distinguishes the evidence for $state and preserves retry eligibility', ({ state, lines, again }) => {
  render(<TxProgress net={TESTNET} title="Tracking" state={state}
    retracted={false} supportCode="code" txHash={HASH} vars={{}} result={null} againLabel="Try again" onAgain={vi.fn()} />);
  const status = screen.getByRole('status', { name: '' });
  expect(status.getAttribute('aria-live')).toBe('polite');
  expect(Array.from(status.querySelectorAll('p'), p => p.textContent)).toEqual(lines);
  expect(screen.queryAllByRole('button', { name: 'Try again' })).toHaveLength(again ? 1 : 0);
});

test('no again button while the outcome is pending and the note says not to try again (MON-14, M1)', () => {
  const base = { net: TESTNET, title: 'Tracking', retracted: false, supportCode: 'code', txHash: HASH, vars: {}, result: null, againLabel: 'Try again', onAgain: () => {} };
  const pending = ['expiryCheck', 'failedInBlock', 'sendUnknown', 'outcomeUnknown'] as const;
  for (const note of pending) {
    const view = render(<TxProgress {...base} state={{ name: 'unconfirmed', note }} />);
    expect(view.container.querySelector('.btn-cta'), note).toBeNull(); expect(screen.queryByRole('button', { name: 'Try again' }), note).toBeNull();
    view.unmount();
  }
  for (const state of [{ name: 'unconfirmed' as const, note: 'noHash' as const }, { name: 'unconfirmed' as const }, { name: 'dropped' as const }]) {
    const view = render(<TxProgress {...base} state={state} />); expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy(); view.unmount();
  }
});
test('a failure line keeps each token name whole, as a result line does: each name after a no-break space sits in its own span (PB-027)', () => {
  // err.keepMin says "Sell at most {max}." and "{min} must stay in your wallet.", a figure on each line.
  const vars = { max: '9,999.999999\u00a0tUSDT', min: '1\u00a0PDEX' };
  const view = render(<TxProgress net={TESTNET} title="Tracking" state={{ name: 'failed', failure: { code: 'balances.Expendability' } }} retracted={false}
    supportCode="code" txHash={null} vars={vars} result={null} againLabel="Try again" onAgain={() => {}} />);
  const lines = Array.from(view.container.querySelectorAll('.tracker-status p'));
  expect(lines.map((p) => p.textContent)).toEqual([t('err.keepMin.main', vars), t('err.keepMin.second', vars)]);
  expect(lines.map((p) => Array.from(p.querySelectorAll('.token-symbol'), (s) => s.textContent))).toEqual([['tUSDT.'], ['PDEX']]);
});
test('swap review exposes the changed price, exact-output limit and explicit risk acknowledgement', async () => {
  const user = userEvent.setup(), c: any = { cancelReview: vi.fn(), confirm: vi.fn(), setAcknowledged: vi.fn(), setRetyped: vi.fn() };
  const model = buildReview({ kind: 'exactOut', from: 'USDT', to: 'PDEX', quote: { amountIn: 100n, amountOut: 20n, reserveIn: 1000n, reserveOut: 1000n }, protectionBps: 50, fee: null, balances: null, keepAlive: false, minBalancePdex: 10n ** 12n, limits: TESTNET.limits });
  model.impactLevel = 'confirm'; model.leftAfter = [{ asset: 'PDEX', amount: null }];
  const s: any = { confirmEnabled: true, preflight: { issues: [{ severity: 'block', copyKey: 'move.paused', vars: {} }] }, review: { model, notice: 'priceChanged', deviationBps: 10, singleSource: false, checking: true, acknowledged: false, retyped: '', typedText: '00000000450.123456789012', plan: { sendTo: 'short' }, call: { section: 'assetConversion', method: 'swap', args: {}, callHex: '0x2e00' } } };
  const view = render(<ReviewSheet svc={svc} s={s} c={c} account={null} />);
  expect(view.container.querySelector('.impact .field .review-number')?.textContent).toBe('00000000450.123456789012');
  expect(view.container.querySelectorAll('.review-hero .review-number')).toHaveLength(2);
  expect(view.container.querySelector('.kv .review-number')).toBeTruthy();

  expect(screen.getByText(t('swap.priceChanged'))).toBeTruthy(); expect(screen.getByText(t('swap.maximumSold'))).toBeTruthy(); expect(screen.getByText(t('swap.checkingPrice'))).toBeTruthy();
  await user.click(screen.getByRole('checkbox')); expect(c.setAcknowledged).toHaveBeenCalledWith(true);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '20' } }); expect(c.setRetyped).toHaveBeenCalledWith('20');
  await user.click(screen.getByRole('button', { name: t('swap.impactConfirm') })); expect(c.confirm).toHaveBeenCalledOnce();
  await user.click(screen.getByRole('button', { name: t('swap.cancel') })); await user.click(screen.getByRole('button', { name: t('wallet.close') })); expect(c.cancelReview).toHaveBeenCalledTimes(2);
  model.impactLevel = 'warn'; view.rerender(<ReviewSheet svc={svc} s={s} c={c} account={null} />); expect(screen.queryByRole('textbox')).toBeNull();
  view.rerender(<ReviewSheet svc={svc} s={{ ...s, review: null }} c={c} account={null} />); expect(view.container.textContent).toBe('');
});
test.each(['add', 'remove'] as const)('pool %s review explains recheck failures and unknown fees', async (kind) => {
  const user = userEvent.setup(), c: any = { cancelReview: vi.fn(), confirm: vi.fn() };
  const p = { kind, pdexDesired: 100n, usdtDesired: 10n, expectedPdex: 100n, expectedUsdt: 10n, pdexMin: 99n, usdtMin: 9n, expectedShares: 10n, shares: 10n, mintTo: 'owner', withdrawTo: 'owner' };
  const s: any = { confirmEnabled: true, add: { issues: [{ severity: 'warn' }, { severity: 'block', copyKey: 'move.paused', vars: {} }] }, remove: { issues: [{ severity: 'block', copyKey: 'move.paused', vars: {} }] }, review: { plan: p, held: 0n, fee: null, shareAfterBps: null, protectionBps: 50, checking: true, notice: 'wouldFail', deviationBps: 10, singleSource: false, call: { section: 'assetConversion', method: kind, args: {}, callHex: '0x2e00' } } };
  const view = render(<PoolReviewSheet svc={svc} s={s} c={c} account={null} />);
  expect(view.container.querySelectorAll('.review-hero .review-number')).toHaveLength(3);
  expect(view.container.querySelector('.kv .review-number')).toBeTruthy();
  if (kind === 'add') expect(screen.getByText(t('pool.review.shareAfter')).nextElementSibling?.textContent).toBe('not known yet');
  expect(screen.getByText(t('pool.review.wouldFail'))).toBeTruthy(); expect(screen.getByText(t('move.paused'))).toBeTruthy();
  await user.click(screen.getByRole('button', { name: t(kind === 'add' ? 'pool.confirmAdd' : 'pool.confirmRemove') })); expect(c.confirm).toHaveBeenCalledOnce();
  const heading = screen.getByRole('heading', { level: 2 });
  const confirm = screen.getByRole('button', { name: t(kind === 'add' ? 'pool.confirmAdd' : 'pool.confirmRemove') });
  for (const [id, notice] of [[2, 'changed'], [3, 'changed'], [4, 'wouldFail']] as const) {
    confirm.focus();
    s.review = { ...s.review, id, notice, checking: false };
    view.rerender(<PoolReviewSheet svc={svc} s={s} c={c} account={null} />);
    expect(screen.getByText(t(`pool.review.${notice}`))).toBeTruthy();
    expect(document.activeElement).toBe(heading);
    confirm.focus();
    view.rerender(<PoolReviewSheet svc={svc} s={{ ...s, review: { ...s.review } }} c={c} account={null} />);
    expect(document.activeElement).toBe(confirm);
  }
  await user.click(screen.getByRole('button', { name: t('wallet.close') })); expect(c.cancelReview).toHaveBeenCalledOnce();
  view.rerender(<PoolReviewSheet svc={svc} s={{ ...s, review: null }} c={c} account={null} />); expect(view.container.textContent).toBe('');
});
test('a review whose fresh reads could not be made stays open and announces it (role=alert), swap and pool alike', () => {
  const model = buildReview({ kind: 'exactIn', from: 'PDEX', to: 'USDT', quote: { amountIn: 100n, amountOut: 99n, reserveIn: 10n ** 12n, reserveOut: 10n ** 12n }, protectionBps: 50, fee: null, balances: null, keepAlive: true, minBalancePdex: 10n ** 12n, limits: TESTNET.limits });
  const swap: any = { confirmEnabled: true, preflight: { issues: [] }, review: { model, notice: 'notConfirmed', deviationBps: null, singleSource: false, checking: false, acknowledged: false, retyped: '', typedText: '100', plan: { sendTo: 'short' }, call: { section: 'assetConversion', method: 'swap', args: {}, callHex: '0x2e00' } } };
  const view = render(<ReviewSheet svc={svc} s={swap} c={{} as any} account={null} />);
  expect(screen.getByRole('alert').textContent).toBe(t('review.notConfirmed'));
  expect(screen.getByRole('alert').classList.contains('note-error')).toBe(true);
  expect((screen.getByRole('button', { name: t('swap.confirm') }) as HTMLButtonElement).disabled).toBe(false);
  view.unmount();
  const p = { kind: 'add', pdexDesired: 100n, usdtDesired: 10n, expectedPdex: 100n, expectedUsdt: 10n, pdexMin: 99n, usdtMin: 9n, expectedShares: 10n, shares: 10n, mintTo: 'owner', withdrawTo: 'owner' };
  const pool: any = { confirmEnabled: true, add: { issues: [] }, remove: { issues: [] }, review: { plan: p, held: 0n, fee: null, shareAfterBps: null, protectionBps: 50, checking: false, notice: 'notConfirmed', deviationBps: null, singleSource: false, call: { section: 'assetConversion', method: 'add', args: {}, callHex: '0x2e00' } } };
  render(<PoolReviewSheet svc={svc} s={pool} c={{} as any} account={null} />);
  expect(screen.getByRole('alert').textContent).toBe(t('review.notConfirmed'));
  expect(screen.getByRole('alert').classList.contains('note-error')).toBe(true);
  expect((screen.getByRole('button', { name: t('pool.confirmAdd') }) as HTMLButtonElement).disabled).toBe(false);
  cleanup();
  for (const [notice, key] of [['notConfirmedBalances', 'review.notConfirmedBalances'], ['notConfirmedConnection', 'review.notConfirmedConnection'], ['notConfirmedStalled', 'review.notConfirmedStalled']] as const) {
    render(<ReviewSheet svc={svc} s={{ ...swap, review: { ...swap.review, notice } }} c={{} as any} account={null} />);
    expect(screen.getByRole('alert').textContent).toBe(t(key)); cleanup();
    render(<PoolReviewSheet svc={svc} s={{ ...pool, review: { ...pool.review, notice } }} c={{} as any} account={null} />);
    expect(screen.getByRole('alert').textContent).toBe(t(key)); cleanup();
  }
});
test('formatting has safe labels before the token configuration exists', () => {
  expect(symbolOf(MAINNET, 'USDT')).toBe('USDT'); expect(decimalsOfAsset(MAINNET, 'USDT')).toBe(0); expect(amountText(MAINNET, 2n, 'USDT', 'down', false)).toBe('2');
  expect(issueText(TESTNET, { copyKey: 'move.paused', secondKey: 'move.offline', vars: {} }).second).toBe(t('move.offline'));
});
test('a delivery past its recorded window offers recovery help even without current bridge config', async () => {
  const hash = (b: Uint8Array) => blake2AsU8a(b, 512), owner = encodeSs58(new Uint8Array(32).fill(7), hash);
  const record: any = { id: 'late', form: { direction: 'out', asset: 'USDT' }, route: { contract: WINDOWED.bridge!.tokens.USDT }, sender: owner, recipient: `0x${'11'.repeat(20)}`, created: 1, hash: HASH, state: 'delivery', commitment: HASH, timeoutSeconds: 86400 };
  const snap = { account: owner, record, history: [record], unchecked: [] } as unknown as MoveSnapshot;
  const c = { subscribe: () => () => {}, getSnapshot: () => snap, recoverHash: vi.fn(), poll: vi.fn() } as unknown as MoveController;
  const service = { ...svc, net: WINDOWED, hash, factories: { now: () => 86_400_002 } } as AppServicesValue;
  const router = createMemoryRouter([{ path: '/', element: <MoveProgress svc={service} c={c} /> }, { path: '/help', element: <p>help page</p> }]);
  const view = render(<RouterProvider router={router} />);
  expect(screen.getByText(/Your device clock cannot confirm expiry or a refund/)).toBeTruthy(); expect(screen.queryByText(t('move.delayed'))).toBeNull();
  expect(screen.getByRole('link', { name: t('help.q.expired') }).getAttribute('href')).toBe('/help');
  view.unmount();
  const noBridge = { ...service, net: { ...TESTNET, bridge: null } } as AppServicesValue;
  render(<MemoryRouter><MoveProgress svc={noBridge} c={c} /></MemoryRouter>);
  expect(screen.getByText(/Your device clock cannot confirm expiry or a refund/)).toBeTruthy(); expect(screen.queryByText(t('move.delayed'))).toBeNull();
});
test('Help answers how to recover an expired transfer', () => {
  render(<HelpPage />);
  expect(screen.getByText(t('help.q.expired'))).toBeTruthy(); expect(screen.getByText(t('help.expired', { window: t('help.windowNone') }))).toBeTruthy();
});

test('a transaction with a reference no longer offers rejection even before the next status', () => {
  const props = { net: TESTNET, title: 'Tracking', state: { name: 'signing' as const }, retracted: false,
    supportCode: 'code', vars: {}, result: null, againLabel: 'Again', onAgain: () => {} };
  const view = render(<TxProgress {...props} txHash={null} />);
  expect(screen.getByText(/reject the request in your wallet/i)).toBeTruthy();
  view.rerender(<TxProgress {...props} txHash={HASH} />);
  expect(screen.queryByText(/reject the request in your wallet/i)).toBeNull();
});
