// @vitest-environment happy-dom
// #329. Over the balance, the next block's read must not lift the error or
// turn the button into Review swap. #232's queue stays for a form whose last
// full check found nothing blocking.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SwapPage } from '../../src/features/swap/SwapPage.tsx';
import { t } from '../../src/copy/en.ts';
import { setupM6, m6Stops, M6_ACCOUNT } from '../helpers/m6Setup.tsx';
import { flush } from '../helpers/fakeSession.ts';

afterEach(() => { cleanup(); m6Stops.splice(0).forEach(stop => stop()); vi.restoreAllMocks(); });

const NOT_ENOUGH = t('err.notEnough.main', { asset: 'PDEX' });
const INSUFFICIENT = t('swap.cta.insufficient', { asset: 'PDEX' });
const poor = { native: { free: 0n, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'Liquid' as const } };

/** The Swap controller alone, with `text` typed and checked at the current block. */
async function typed(text: string) {
  const m = await setupM6();
  m.pool.setActive(false);
  m.swap.setText(text); m.timers.runAll(); await flush();
  return { ...m, code: () => m.swap.getSnapshot().preflight.issues[0]?.code };
}

/** The full PDEX balance on the Swap card, then the next block's read held at its quote. */
async function fullBalanceDuringRead() {
  const m = await typed('1000');
  expect(m.code()).toBe('notEnough');
  render(<MemoryRouter><SwapPage /></MemoryRouter>);
  const live = document.querySelector('#swap-issue')!;
  const button = screen.getByRole('button', { name: INSUFFICIENT }) as HTMLButtonElement;
  expect(live.textContent).toContain(NOT_ENOUGH);
  expect(button.disabled).toBe(true);
  const release = m.f.holdQuotes();
  await act(async () => { m.f.emitHead(12); await flush(); });
  expect(m.swap.getSnapshot().quoteView).toBe('updating'); // the read is still running
  return { ...m, live, button, release };
}

test('Swap keeps "Not enough PDEX" on screen while the next block is read', async () => {
  const { live } = await fullBalanceDuringRead();
  expect(live.textContent).toContain(NOT_ENOUGH);
  expect(live.textContent).not.toContain(t('value.updating'));
});

test('the button stays a disabled "Not enough PDEX" and Review swap is not offered', async () => {
  const { button, swap } = await fullBalanceDuringRead();
  expect(button.disabled).toBe(true);
  expect(button.textContent).toBe(INSUFFICIENT);
  expect(swap.getSnapshot().reviewWait).toBeNull();
});

test('a click or Enter during the read queues nothing, and the read ends as it began', async () => {
  const { button, live, swap, f, release } = await fullBalanceDuringRead();
  fireEvent.click(button);
  fireEvent.submit(button.closest('form')!);
  act(() => { swap.openReview(); });
  expect(swap.getSnapshot().reviewWait).toBeNull();
  expect(live.textContent).not.toContain(t('review.checkingPrice'));
  await act(async () => { release(); await flush(); });
  expect(swap.getSnapshot().quoteView).toBe('fresh');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(swap.getSnapshot().review).toBeNull();
  expect(live.textContent).toContain(NOT_ENOUGH);
  expect(button.disabled).toBe(true);
  expect(button.textContent).toBe(INSUFFICIENT);
  expect(f.sent).toHaveLength(0);
});

test.each([
  // 1 PDEX must stay in the wallet: "Sell at most ...".
  { name: 'keepMin', code: 'keepMin', text: '999.5' },
  // No PDEX for the network fee on a tUSDT sale.
  { name: 'feeShort', code: 'feeShort', text: '1', fromUsdt: true },
  // Receiving exactly 300 tUSDT costs more PDEX than the wallet holds.
  { name: 'notEnough for an exact amount received', code: 'notEnough', text: '300', exactOut: true },
])('$name also stays through the read and queues nothing', async ({ code, text, fromUsdt, exactOut }) => {
  const m = await setupM6();
  if (fromUsdt) {
    m.f.setBalances({ ...poor, usdt: { balance: 50_000_000n, status: 'Liquid' } });
    m.f.emitHead(11); await flush(); m.swap.flip(); await flush();
  }
  if (exactOut) m.swap.setKind('exactOut');
  m.swap.setText(text); m.timers.runAll(); await flush();
  const first = () => m.swap.getSnapshot().preflight.issues[0]?.code;
  expect(first()).toBe(code);
  const release = m.f.holdQuotes(); m.f.emitHead(12); await flush();
  m.swap.openReview();
  expect(m.swap.getSnapshot()).toMatchObject({ quoteView: 'updating', reviewWait: null });
  expect(first()).toBe(code);
  release(); await flush();
  expect(m.swap.getSnapshot()).toMatchObject({ quoteView: 'fresh', reviewWait: null, review: null });
  expect(first()).toBe(code);
});

test('an open review keeps the balance error and Confirm off through the next read', async () => {
  const { swap, f } = await typed('10');
  swap.openReview();
  render(<MemoryRouter><SwapPage /></MemoryRouter>);
  const dialog = screen.getByRole('dialog');
  const confirm = within(dialog).getByRole('button', { name: t('swap.confirm') }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(false);
  f.setBalances(poor); // spent elsewhere while the review is open
  await act(async () => { f.emitHead(12); await flush(); });
  expect(swap.getSnapshot().preflight.issues[0]?.code).toBe('notEnough');
  expect(dialog.textContent).toContain(NOT_ENOUGH);
  expect(confirm.disabled).toBe(true);
  const release = f.holdQuotes();
  await act(async () => { f.emitHead(13); await flush(); });
  expect(swap.getSnapshot().quoteView).toBe('updating');
  expect(dialog.textContent).toContain(NOT_ENOUGH);
  expect(confirm.disabled).toBe(true);
  await act(async () => { release(); await flush(); });
  expect(dialog.textContent).toContain(NOT_ENOUGH);
  expect(confirm.disabled).toBe(true);
  expect(f.sent).toHaveLength(0);
});

test('after a balance block, a press waits for a full check that finds nothing blocking', async () => {
  const { swap, f, code } = await typed('10');
  const healthy = await f.session.balances(M6_ACCOUNT);
  const balances = vi.spyOn(f.session, 'balances').mockResolvedValueOnce(poor);
  f.emitHead(12); await flush();
  expect(code()).toBe('notEnough');
  let release!: () => void;
  balances.mockReturnValueOnce(new Promise(resolve => { release = () => resolve(healthy); }));
  const price = f.holdQuotes(); f.emitHead(13); await flush(); swap.openReview();
  expect(swap.getSnapshot()).toMatchObject({ reviewWait: null, review: null });
  expect(code()).toBe('notEnough');
  price(); await flush();
  expect(code()).toBe('notEnough'); // the balance is still being read
  release(); await flush();
  expect(swap.getSnapshot().preflight.issues).toEqual([]);
  expect(swap.getSnapshot().review).toBeNull(); // the early press was not kept
  const next = f.holdQuotes(); f.emitHead(14); await flush(); swap.openReview();
  expect(swap.getSnapshot().reviewWait).toBe('checking');
  next(); await flush();
  expect(swap.getSnapshot().review?.quote.at.number).toBe(14);
  expect(f.sent).toHaveLength(0);
});

test.each(['keep 1 PDEX', 'price protection', 'extension'])('a change of %s during the read drops the kept error', async change => {
  const { swap, f, code } = await typed('1000');
  f.holdQuotes(); f.emitHead(12); await flush();
  expect(code()).toBe('notEnough');
  if (change === 'keep 1 PDEX') swap.setKeepAlive(false);
  if (change === 'price protection') swap.setPreset(100);
  if (change === 'extension') swap.setAccount({ address: M6_ACCOUNT, source: 'other', signer: {} });
  await flush();
  expect(code()).toBe('updating');
  expect(swap.getSnapshot().reviewWait).toBe('available');
});

test('only "Updating" gives way: a lost connection during the read is still shown', async () => {
  const { swap, f, code } = await typed('1000');
  f.holdQuotes(); f.emitHead(12); await flush();
  expect(code()).toBe('notEnough');
  f.setState('offline');
  expect(code()).toBe('offline');
  expect(swap.getSnapshot().reviewWait).toBeNull();
  f.setState('connected');
  expect(code()).toBe('notEnough');
});

test('a price block keeps the queued review of #232', async () => {
  const m = await setupM6();
  m.pool.setActive(false);
  const quote = m.f.session.quote;
  vi.spyOn(m.f.session, 'quote').mockImplementation(async (req, at) => {
    const q = await quote(req, at);
    return typeof q === 'object' ? { ...q, consistency: 'mismatch' as const } : q;
  });
  m.swap.setText('11'); m.timers.runAll(); await flush();
  expect(m.swap.getSnapshot().preflight.issues[0]?.code).toBe('mismatch');
  m.f.holdQuotes(); m.f.emitHead(12); await flush();
  expect(m.swap.getSnapshot().preflight.issues[0]?.code).toBe('updating');
  expect(m.swap.getSnapshot().reviewWait).toBe('available');
});

test('Nova testnet warning is visible before Swap review and scoped to that wallet and network', async () => {
  const { wallet, svc } = await typed('1');
  const snapshot = wallet.getSnapshot();
  const nova = { ...snapshot, env: { ...snapshot.env, nova: true }, selected: { ...snapshot.selected!, source: 'polkadot-js' } };
  const read = vi.spyOn(wallet, 'getSnapshot').mockReturnValue(nova);
  const page = () => <MemoryRouter><SwapPage /></MemoryRouter>;
  const view = render(page());
  const warning = /Nova can.t approve on this test network/;
  expect(screen.getByText(warning).closest('form')).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
  read.mockReturnValue({ ...nova, selected: snapshot.selected });
  view.rerender(page());
  expect(screen.queryByText(warning)).toBeNull();
  read.mockReturnValue(nova);
  Object.assign(svc, { net: { ...svc.net, id: 'polkadex' } });
  view.rerender(page());
  expect(screen.queryByText(warning)).toBeNull();
});
