// @vitest-environment happy-dom
// The real Pool screen, mounted with Testing Library against the fake session
// and a fake polkadot.js extension: the pool card, the position, a deposit
// typed on either side, the review (exact call, share after, pool risk), the
// tracker with the event's amounts and the share after, a withdrawal by
// percentage, the guard that keeps the pool from being emptied, and Activity.

import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { PoolController } from '../../src/features/pool/controller.ts';
import { appRoutes } from '../../src/App.tsx';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { figure } from '../helpers/nb.ts';
import { COPY, t } from '../../src/copy/en.ts';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import type { AppServiceFactories } from '../../src/ui/factories.ts';
import { LP_SUPPLY, R_PDEX, R_USDT, TX_HASH, fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';

const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const ALICE42 = encodeSs58(Uint8Array.from({ length: 32 }, () => 7), hash, 42);
const c = (v: unknown) => ({ toString: () => String(v) });
const ev = (section: string, method: string, data: unknown[] = []) => ({ event: { section, method, data } });
const POOL_ID = ['Native', { WithId: '777001' }];
const BLOCK = `0x${'11'.repeat(32)}`;

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function mount(o: { held?: bigint; extension?: boolean } = {}) {
  vi.spyOn(console, 'warn').mockImplementation(() => {}); // the dev-only status bypass says so once
  const f = fakeSession({ held: o.held ?? 0n });
  const timers = manualTimers();
  const storage = memoryStorage();
  const clock = { now: 1_000 };
  const enable = vi.fn(async () => ({ signer: { tag: 'ext-signer' }, accounts: { get: async () => [{ address: ALICE42, name: 'Alice' }] } }));
  const win = o.extension === false ? {} : {
    injectedWeb3: { 'polkadot-js': { enable } },
  };
  let n = 0;
  const factories: AppServiceFactories = {
    connect: async () => f.session, loadHash: async () => hash, win, storage,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout,
    now: () => clock.now, mono: () => 1_000, random: () => 0.5, randomId: () => `${(++n).toString(16).padStart(8, '0')}beef`,
  };
  const build = { version: '0.3.0', commit: 'abc1234', network: 'polkadex-testnet' };
  const router = createMemoryRouter(appRoutes({ net: TESTNET, build, pathGateway: false, configOk: true, factories }), { initialEntries: ['/pool'] });
  render(<RouterProvider router={router} />);
  return { f, timers, storage, router, enable, clock };
}

async function settle() { await act(async () => { await flush(); }); }

async function start(o: { held?: bigint } = {}) {
  const user = userEvent.setup();
  const m = mount(o);
  await settle();
  await act(async () => { m.f.emitHead(10); await flush(); });
  await screen.findByLabelText(/You add tUSDT/);
  const bar = within(screen.getByRole('banner'));
  await user.click(await bar.findByRole('button', { name: COPY['wallet.connectWallet'] }));
  await user.click(await screen.findByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }));
  await settle();
  return { user, m };
}

describe('Pool screen', () => {
  test('empty actions describe the next step and cannot submit, even when connected', async () => {
    const { user, m } = await start({ held: 1n });
    expect(await screen.findByText(t('pool.shareTiny'))).toBeTruthy();
    const check = (name: string, description: string) => {
      const button = screen.getByRole('button', { name, description });
      expect(document.querySelector('#pool-issue .sr-only')?.textContent).toBe(description);
      expect((button as HTMLButtonElement).disabled).toBe(true);
      expect(fireEvent.submit(document.querySelector('form')!)).toBe(false);
      expect(screen.queryByRole('dialog')).toBeNull();
    };
    check('Add liquidity', 'Type an amount.');
    await user.type(screen.getByLabelText(/You add tUSDT/), '1'); await user.clear(screen.getByLabelText(/You add tUSDT/));
    check('Add liquidity', 'Type an amount.');
    await user.click(screen.getByRole('radio', { name: t('pool.tab.remove') }));
    check('Withdraw', COPY['pool.cta.chooseAmount']);
    expect(m.f.sent).toHaveLength(0);
  });
  test('price protection supports presets, empty custom input, close button and outside clicks', async () => {
    const { user } = await start(); const gear = screen.getByRole('button', { name: t('swap.settings') });
    await user.click(gear); await user.click(screen.getByRole('radio', { name: t('swap.protection.custom') }));
    expect(screen.getAllByText(t('protection.invalid', { protectionMax: '5%' })).length).toBeGreaterThan(0);
    await user.type(screen.getByLabelText(t('swap.protection.customLabel')), '1');
    await user.click(screen.getByRole('radio', { name: '0.5%' }));
    await user.click(screen.getByRole('button', { name: t('wallet.close') })); expect(document.activeElement).toBe(gear);
    await user.click(gear); await user.click(screen.getByRole('heading', { name: t('nav.pool'), level: 1 }));
    expect(screen.queryByText(t('pool.settingsHelp', { protectionMax: '5%' }))).toBeNull();
  });
  test('a failed fee check shows a retry beside the sentence, once; the retry asks again and the block lifts', async () => {
    const { user, m } = await start({ held: 1n });
    const est = vi.spyOn(m.f.session, 'estimateFee').mockRejectedValue(new Error('offline'));
    await user.type(screen.getByLabelText(/You add tUSDT/), '1'); await settle();
    expect(screen.getAllByText(COPY['preflight.feeFailed'])).toHaveLength(1);
    const note = document.getElementById('pool-issue')!;
    // The Try again button is the region's next sibling, not inside it (live regions hold text only, UI-19 5.4).
    expect(within(note).queryByRole('button')).toBeNull();
    expect(screen.getAllByRole('button', { name: COPY['swap.feeRetry'] })).toHaveLength(1);
    est.mockResolvedValue(19_000_000_000n);
    await user.click(screen.getByRole('button', { name: COPY['swap.feeRetry'] })); await settle();
    expect(screen.queryByText(COPY['preflight.feeFailed'])).toBeNull();
    expect(screen.queryByRole('button', { name: COPY['swap.feeRetry'] })).toBeNull();
    expect(document.getElementById('pool-issue')).toBe(note);
  });
  test('missing pool data stays unknown; a missing pool is explained to a connected wallet', async () => {
    const { user, m } = await start(); m.f.setLpSupply(null);
    await act(async () => { m.f.emitHead(11); await flush(); });
    expect(document.querySelector('.pool-position p')?.textContent).toBe('There is no PDEX/USDT pool on this network yet.');
    expect(document.querySelector('#pool-issue p')?.textContent).toBe(COPY['pool.none.main']);
    await user.type(screen.getByLabelText(/You add PDEX/), '1');
    expect(screen.getAllByText(t('value.unknown')).length).toBeGreaterThan(0); expect(m.f.sent).toHaveLength(0);
  });
  test.each(['supply', 'reserve'])('empty %s agrees with the position on both tabs and clears on recovery', async cause => {
    const { user, m } = await start({ held: 1n });
    await user.type(screen.getByLabelText(/You add PDEX/), '1');
    if (cause === 'supply') m.f.setLpSupply(0n);
    else m.f.setReserves([0n, R_USDT]);
    await act(async () => { m.f.emitHead(11); await flush(); });
    for (const tab of ['pool.tab.add', 'pool.tab.remove'] as const) {
      await user.click(screen.getByRole('radio', { name: COPY[tab] }));
      expect(document.querySelector('.pool-position p')?.textContent).toBe('The PDEX/USDT pool is empty.');
      expect(document.querySelector('#pool-issue p')?.textContent).toBe(COPY['pool.empty.main']);
      expect(screen.queryByText(COPY['pool.none.main'])).toBeNull();
      expect(document.querySelector('form .btn-cta:disabled')).toBeTruthy();
      expect(fireEvent.submit(document.querySelector('form')!)).toBe(false);
      expect(screen.queryByRole('dialog')).toBeNull();
    }
    m.f.setLpSupply(LP_SUPPLY);
    m.f.setReserves([R_PDEX, R_USDT]);
    await act(async () => { m.f.emitHead(12); await flush(); });
    expect(screen.queryByText(COPY['pool.empty.main'])).toBeNull();
    expect(document.querySelector('.pool-position dl')).toBeTruthy();
    expect(m.f.sent).toHaveLength(0);
  });
  test.each([true, false])('enter an amount before connecting, extension %s', async extension => {
    const m = mount({ extension }), user = userEvent.setup(); await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    const main = within(screen.getByRole('main'));
    const field = await screen.findByLabelText(/You add PDEX/) as HTMLInputElement;
    expect(main.queryByText(COPY['wallet.get'])).toBeNull();
    expect(main.queryByText(COPY['pool.intro'])).toBeNull();
    expect(document.querySelector('.trade-support, .panel-bottom')).toBeNull();
    expect(field.getAttribute('aria-describedby')).toBe('pool-issue');
    expect(main.getByText(COPY['pool.position.connect']).closest('.pool-overview')).toBeTruthy();
    expect(main.getByText(COPY['quote.singleSource.main']).closest('.pool-overview')).toBeTruthy();
    expect(main.getByText(COPY['pool.risk.title']).closest('details')).toBeTruthy();
    // The label ends before the sentence starts (#536).
    expect(main.getByText(COPY['pool.risk.title']).closest('p')!.textContent).toMatch(/^Pool risk\. You add both tokens/);
    expect(main.getByRole('link', { name: 'Learn more' }).getAttribute('href')).toBe('/help?topic=pool-shares');
    expect(main.getByText(COPY['pool.totalShares']).closest('details')!.open).toBe(false);
    expect(document.querySelector('.pool-overview')!.lastElementChild).toBe(main.getByText(COPY['pool.totalShares']).closest('details'));
    await user.type(field, '0');
    expect(main.queryByRole('button', { name: COPY['wallet.connectWallet'] })).toBeNull();
    expect(main.getByText(COPY['err.zeroAmount.main'])).toBeTruthy();
    await user.type(field, '1');
    const connect = main.getByRole('button', { name: COPY['wallet.connectWallet'] });
    await user.click(connect);
    if (extension) expect(screen.getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) })).toBeTruthy();
    else expect(screen.getByText(COPY['wallet.get'])).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(field.value).toBe('01');
    expect(document.activeElement).toBe(connect);
    expect(m.f.sent).toHaveLength(0);
  });
  test.each(['', '0.5', '123', '10000', 'mismatch'])('recheck withdrawal entry at wallet access, next %s', async next => {
    const m = mount(), user = userEvent.setup(); await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    const main = within(screen.getByRole('main'));
    await user.click(await main.findByRole('radio', { name: COPY['pool.tab.remove'] }));
    const field = main.getByLabelText(COPY['pool.remove.exactLabel']);
    await user.type(field, '10000');
    const gate = vi.spyOn(PoolController.prototype, 'walletStepReady');
    await user.click(main.getByRole('button', { name: COPY['wallet.connectWallet'] }));
    expect(gate).toHaveBeenCalledTimes(1);
    const access = screen.getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) });
    if (next === 'mismatch') {
      m.f.setCrossCheck({ result: 'mismatch' });
      m.clock.now += 10_000;
      await act(async () => { m.f.emitHead(11); await flush(); });
    } else fireEvent.change(field, { target: { value: next } });
    await user.click(access);
    await settle();
    expect(m.enable).toHaveBeenCalledTimes(next === '10000' ? 1 : 0);
    expect(m.f.sent).toHaveLength(0);
  });
  test('known price disagreement explains why a valid deposit cannot ask for a wallet', async () => {
    const m = mount();
    m.f.setCrossCheck({ result: 'mismatch' });
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    fireEvent.change(await screen.findByLabelText(/You add PDEX/), { target: { value: '10' } });
    const main = within(screen.getByRole('main'));
    expect(main.queryByRole('button', { name: COPY['wallet.connectWallet'] })).toBeNull();
    expect(main.getByText(COPY['quote.mismatch.main'])).toBeTruthy();
    expect(main.getByText(COPY['quote.mismatch.second'])).toBeTruthy();
  });
  test('a status refusal at activation keeps the picker closed', async () => {
    const m = mount(), user = userEvent.setup(); await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await user.type(await screen.findByLabelText(/You add PDEX/), '10');
    const gate = vi.spyOn(PoolController.prototype, 'walletStepReady').mockReturnValue(false);
    await user.click(within(screen.getByRole('main')).getByRole('button', { name: COPY['wallet.connectWallet'] }));
    expect(gate).toHaveBeenCalledWith('add');
    expect(screen.queryByRole('button', { name: COPY['wallet.close'] })).toBeNull();
    expect(m.enable).not.toHaveBeenCalled();
  });
  test('invalid exact shares do not ask for a wallet, valid shares or a percentage do', async () => {
    const m = mount(), user = userEvent.setup(); await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await user.click(screen.getByRole('radio', { name: COPY['pool.tab.remove'] }));
    const main = within(screen.getByRole('main'));
    const field = main.getByLabelText(COPY['pool.remove.exactLabel']);
    for (const [value, description] of [['0', COPY['err.zeroAmount.main']], ['0.5', COPY['pool.sharesGrammar']], ['9'.repeat(40), COPY['pool.tooLarge']]] as const) {
      fireEvent.change(field, { target: { value } });
      expect((main.getByRole('button', { description }) as HTMLButtonElement).disabled).toBe(true);
      expect(main.queryByRole('button', { name: COPY['wallet.connectWallet'] })).toBeNull();
    }
    fireEvent.change(field, { target: { value: '10000' } });
    await user.click(main.getByRole('button', { name: COPY['wallet.connectWallet'] }));
    await user.keyboard('{Escape}');
    expect((field as HTMLInputElement).value).toBe('10000');
    await user.click(main.getByRole('radio', { name: t('pool.remove.percentOf', { x: '25' }) }));
    expect(main.getByRole('button', { name: COPY['wallet.connectWallet'] })).toBeTruthy();
    expect(m.f.sent).toHaveLength(0);
  });
  test('the card: reserves, price both ways, total pool shares, the fee note; position asks for a wallet first', async () => {
    const m = mount();
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    expect(screen.getByRole('heading', { level: 1, name: COPY['nav.pool'] })).toBeTruthy();
    expect(screen.getByText(COPY['pool.subtitle'])).toBeTruthy();
    expect(screen.getByText(figure(t('pool.both', { pdex: '2,227.222222 PDEX', usdt: '399.110075 tUSDT' })))).toBeTruthy();
    expect(screen.getByText(figure(t('swap.rate', { from: 'PDEX', rate: '0.179196 tUSDT' })))).toBeTruthy();
    expect(screen.getByText(figure(t('swap.rate', { from: 'tUSDT', rate: '5.580471 PDEX' })))).toBeTruthy();
    expect(screen.getByText('942,809,041,582')).toBeTruthy();
    expect(screen.getByText(t('pool.feeValue', { poolFee: '0.3%' }))).toBeTruthy();
    expect(screen.getByText(COPY['pool.position.connect'])).toBeTruthy();
    // Disclosures in plain words: pool risk and the fee that stays in the pool.
    expect(screen.getByText('You add both tokens at the current price. If the price moves, your share can hold more of one token and less of the other. Your share may be worth less than if you had kept both tokens. You may get back less value than you put in.')).toBeTruthy();
    expect(screen.getByText('Each swap pays a pool fee of 0.3%. The fee stays in the pool and adds to each share. The total depends on how much people swap. No one can promise a gain.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add liquidity', description: 'Type an amount.' })).toBeTruthy();
  });

  test('before the first connection: a skeleton that says it is connecting, never zeros', async () => {
    const f = fakeSession();
    let resolve!: (s: typeof f.session) => void;
    const factories: AppServiceFactories = {
      connect: () => new Promise((r) => { resolve = r; }), loadHash: async () => hash, win: {}, storage: memoryStorage(),
      setTimeout: () => 0, clearTimeout: () => {}, now: () => 1, random: () => 0.5, randomId: () => 'aaaaaaaa',
    };
    const router = createMemoryRouter(appRoutes({ net: TESTNET, build: { version: '1', commit: 'x', network: 'polkadex-testnet' }, pathGateway: false, configOk: true, factories }), { initialEntries: ['/pool'] });
    render(<RouterProvider router={router} />);
    expect(await screen.findByText(COPY['conn.connecting'])).toBeTruthy();
    expect(screen.queryByText('0 PDEX')).toBeNull();
    expect(screen.queryByText(figure('0 PDEX'))).toBeNull();
    await act(async () => { resolve(f.session); await flush(); });
  });

  test('the same deposit shows just the new share before connection and the total once holdings are known', async () => {
    const user = userEvent.setup();
    const m = mount({ held: LP_SUPPLY / 100n });
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await user.type(await screen.findByLabelText(/You add tUSDT/), '10');
    const estimate = () => document.querySelector('form .pool-line')?.textContent;
    expect(estimate()).toBe('You get about 23,622,779,938 pool shares. That is about 2.44% of the pool.');
    await user.click(within(screen.getByRole('banner')).getByRole('button', { name: COPY['wallet.connectWallet'] }));
    await user.click(await screen.findByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }));
    await settle();
    expect(estimate()).toBe('You get about 23,622,779,938 pool shares. You would hold about 3.41% of the pool.');
    expect(screen.getByRole('region', { name: 'What you hold' }).textContent).toContain('This is what your shares are worth at the pool price now. Some funds must stay in the pool.');
    await user.click(screen.getByRole('button', { name: COPY['pool.cta.reviewAdd'] }));
    expect(await within(await screen.findByRole('dialog')).findByText('about 3.41% of the pool')).toBeTruthy();
  });

  test('a positive share below one basis point never reads as zero on the card or review', async () => {
    const { user } = await start();
    await user.type(screen.getByLabelText(/You add tUSDT/), '0.01');
    await settle();
    expect(document.querySelector('form .pool-line')?.textContent).toContain('You would hold less than 0.01% of the pool.');
    await user.click(screen.getByRole('button', { name: COPY['pool.cta.reviewAdd'] }));
    expect(await within(await screen.findByRole('dialog')).findByText('less than 0.01% of the pool')).toBeTruthy();
  });

  test('deposit: type tUSDT, the PDEX side follows the pool price; review, approve, result and share after; Activity', async () => {
    const { user, m } = await start();
    expect(screen.getByText(COPY['pool.position.none'])).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add liquidity', description: 'Type an amount.' })).toBeTruthy();
    await user.type(screen.getByLabelText(/You add tUSDT/), '10');
    await settle();
    expect((screen.getByLabelText(/You add PDEX/) as HTMLInputElement).value).toBe('55.804711');
    expect(screen.getByText(COPY['pool.add.linked'])).toBeTruthy();
    expect(document.querySelector('form .pool-line')?.textContent).toBe('You get about 23,622,779,938 pool shares. You would hold about 2.44% of the pool.');
    expect(screen.getByText(COPY['quote.singleSource.main'])).toBeTruthy();

    await user.click(screen.getByRole('button', { name: COPY['pool.cta.reviewAdd'] }));
    const dialog = screen.getByRole('dialog', { name: COPY['pool.review.addTitle'] });
    const d = within(dialog);
    await waitFor(() => expect(document.activeElement?.id).toBe('pool-review-title'));
    expect(d.getByText(figure('55.804711 PDEX'))).toBeTruthy();
    expect(d.getByText(figure('9.999999 tUSDT'))).toBeTruthy();
    expect(d.getByText((_, el) => el?.classList.contains('hero-amount') === true && el.textContent === t('pool.shares', { shares: '23,622,779,938' }))).toBeTruthy();
    expect(d.getByText(t('pool.review.shareAfterValue', { x: '2.44' }))).toBeTruthy();
    expect(d.getByText(figure(t('pool.both', { pdex: '55.525687 PDEX', usdt: '9.95 tUSDT' })))).toBeTruthy(); // at least added
    expect(d.getByText(COPY['pool.review.risk'])).toBeTruthy();
    expect(d.getByText(/0x2e01/)).toBeTruthy();
    expect(d.getByText(t('swap.details.call', { call: 'assetConversion.addLiquidity' }))).toBeTruthy();

    await user.click(d.getByRole('button', { name: COPY['pool.confirmAdd'] }));
    await settle();
    expect(m.f.sent).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 2, name: 'Your deposit to the pool' })).toBeTruthy();
    // UI-11 5a: the same focus rule as the swap tracker.
    expect(document.activeElement).toBe(document.querySelector('.tracker-title'));
    expect(document.querySelector('.tracker-title')!.getAttribute('aria-describedby')).toBe(document.querySelector('.tracker-status')!.id);
    expect(screen.getByText(COPY['tx.waitingWallet'])).toBeTruthy();

    const cancellation = screen.getByText('If your wallet still needs your approval, you can cancel. Reject the request in your wallet. Nothing is sent until you approve.');
    expect(cancellation.previousElementSibling?.textContent).toBe(COPY['tx.waitingWallet']);
    expect(cancellation.closest('.tracker-status[aria-live="polite"]')).toBeTruthy();
    const h = m.f.sent[0]!.h;
    m.f.setHeld(23_622_779_938n);
    await act(async () => {
      h.onSentBlock?.(10);
      h.onTxHash?.(TX_HASH);
      h.onIncluded?.({ blockHash: BLOCK, finalized: false, events: [ev('assetConversion', 'LiquidityAdded', ['w', 'm', POOL_ID, c(55_804_710_573_197n), c(9_999_999n), c(256008), c(23_622_779_938n)])] });
      h.emit({ type: 'inBlock', blockHash: BLOCK, outcome: { ok: true } });
      await flush();
    });
    expect(cancellation.isConnected).toBe(false);
    expect(screen.getByText(figure(t('pool.result.added', { pdex: '55.804711 PDEX', usdt: '9.999999 tUSDT' })))).toBeTruthy();
    expect(screen.getByText(t('pool.result.sharesReceived', { shares: '23,622,779,938' })).classList.contains('positive-figure')).toBe(true);
    expect(document.querySelectorAll('.result .positive-figure')).toHaveLength(1);
    expect(screen.getByText(t('pool.result.shareNow', { x: '2.5' }))).toBeTruthy();
    // The position refreshed after the action.
    expect(screen.getByText('23,622,779,938')).toBeTruthy();

    await act(async () => { await m.router.navigate('/activity'); });
    expect(await screen.findByText(COPY['activity.poolAddLine'])).toBeTruthy();
    expect(screen.getByText(t('activity.poolAddActual', { pdex: '55.804711 PDEX', usdt: '9.999999 tUSDT', shares: '23,622,779,938' }))).toBeTruthy();

    await act(async () => { await m.router.navigate('/pool'); });
    await user.click(await screen.findByRole('button', { name: COPY['pool.again'] }));
    expect((screen.getByLabelText(/You add tUSDT/) as HTMLInputElement).value).toBe('');
  });

  test('settled by hash with no pool event: says it is done and where the amounts will show, instead of nothing', async () => {
    const { user, m } = await start();
    await user.type(screen.getByLabelText(/You add tUSDT/), '10');
    await settle();
    await user.click(screen.getByRole('button', { name: COPY['pool.cta.reviewAdd'] }));
    await user.click(within(screen.getByRole('dialog', { name: COPY['pool.review.addTitle'] })).getByRole('button', { name: COPY['pool.confirmAdd'] }));
    await settle();
    m.f.session.verify = async () => ({ found: true, blockHash: BLOCK, blockNumber: 12, finalized: true, outcome: { ok: true }, swap: null, liquidity: null, feePaid: null });
    const h = m.f.sent[0]!.h;
    await act(async () => {
      h.onSentBlock?.(10);
      h.onTxHash?.(TX_HASH);
      h.emit({ type: 'inBlock', blockHash: BLOCK, outcome: { ok: null, reason: 'noEvents' } });
      await flush();
    });
    expect(screen.getByText(COPY['pool.result.settled'])).toBeTruthy();
    expect(COPY['pool.result.settled']).toBe('Done. Amounts will show in your pool position.');
    expect(screen.queryByText(COPY['pool.result.unreadable'])).toBeNull();
  });

  test('not enough PDEX: "Not enough PDEX", disabled, with the most that fits beside it; Max fills it', async () => {
    const { user, m } = await start();
    m.f.setBalances({ native: { free: 3n * 10n ** 12n, reserved: 0n, frozen: 0n }, usdt: { balance: 50_000_000n, status: 'Liquid' } });
    await act(async () => { m.f.emitHead(11); await flush(); });
    await user.type(screen.getByLabelText(/You add tUSDT/), '10');
    await settle();
    const btn = screen.getByRole('button', { name: t('pool.cta.notEnough', { asset: 'PDEX' }) }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(screen.getByText('Not enough PDEX for this deposit.')).toBeTruthy();
    expect(document.querySelector('#pool-issue p:last-child')?.textContent?.replaceAll('\u00a0', ' ')).toBe(
      'Add at most 0.354219 tUSDT. Keep 1 PDEX in your wallet. You pay the network fee in PDEX. You cannot use staked or locked PDEX.',
    );
    const usdtMax = within(screen.getByLabelText(/You add tUSDT/).closest('.token-panel') as HTMLElement).getByRole('button', { name: COPY['swap.max'] });
    await user.click(usdtMax);
    await settle();
    expect((screen.getByRole('button', { name: COPY['pool.cta.reviewAdd'] }) as HTMLButtonElement).disabled).toBe(false);
  });

  test('withdrawal preview separates the shares returned, both estimates and both protected amounts', async () => {
    const { user, m } = await start({ held: LP_SUPPLY / 100n });
    await user.click(screen.getByRole('radio', { name: COPY['pool.tab.remove'] }));
    await user.click(screen.getByRole('radio', { name: '100% of your pool shares' }));
    await settle();
    expect(document.querySelector('form .pool-line')?.textContent).toBe('Your limit now is 9,428,090,415 pool shares.');
    expect(Array.from(document.querySelectorAll('.pool-out dt'), el => el.textContent)).toEqual([
      'Pool shares you give back', 'You get about', 'You get at least',
    ]);
    expect(Array.from(document.querySelectorAll('.pool-out .review-number'), el => el.textContent)).toEqual([
      '9,428,090,415', '22.272222', '3.9911', '22.160861', '3.971145',
    ]);
    const field = screen.getByLabelText('Or type the exact number of pool shares');
    for (const [value, count] of [['9428090416', '9,428,090,415'], ['1', '2,363']] as const) {
      fireEvent.change(field, { target: { value } });
      expect(document.querySelector('#pool-issue .review-number')?.textContent).toBe(count);
      expect(document.querySelector('.pool-out')).toBeNull();
      expect((screen.getByRole('button', { name: COPY['pool.cta.reviewRemove'] }) as HTMLButtonElement).disabled).toBe(true);
    }
    expect(m.f.sent).toHaveLength(0);
  });

  test('withdraw: choose 100%, see what comes back; review says a pool keeps a minimum; approve; result', async () => {
    const { user, m } = await start({ held: LP_SUPPLY / 100n });
    expect(screen.getByText('9,428,090,415')).toBeTruthy(); // your pool shares
    expect(screen.getByText(t('swap.percent', { x: '0.99' }))).toBeTruthy(); // your share
    expect(screen.getByText(figure(t('pool.both', { pdex: '22.272222 PDEX', usdt: '3.9911 tUSDT' })))).toBeTruthy(); // worth now
    await user.click(screen.getByRole('radio', { name: COPY['pool.tab.remove'] }));
    expect(screen.getByRole('button', { name: 'Withdraw', description: COPY['pool.cta.chooseAmount'] })).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: t('pool.remove.percentOf', { x: '100' }) }));
    await settle();
    expect(screen.getByText(figure(t('pool.both', { pdex: '22.160861 PDEX', usdt: '3.971145 tUSDT' })))).toBeTruthy(); // at least
    await user.click(screen.getByRole('button', { name: COPY['pool.cta.reviewRemove'] }));
    const d = within(screen.getByRole('dialog', { name: COPY['pool.review.removeTitle'] }));
    expect(d.getByText(COPY['pool.review.keepsMinimum'])).toBeTruthy();
    expect(d.getByText(/0x2e02/)).toBeTruthy();
    expect(d.getByText((_, el) => el?.classList.contains('hero-amount') === true && el.textContent === t('pool.shares', { shares: '9,428,090,415' }))).toBeTruthy();
    await user.click(d.getByRole('button', { name: COPY['pool.confirmRemove'] }));
    await settle();
    const h = m.f.sent[0]!.h;
    await act(async () => {
      h.onIncluded?.({ blockHash: BLOCK, finalized: false, events: [ev('assetConversion', 'LiquidityRemoved', ['w', 't', POOL_ID, c(22_272_222_220_285n), c(3_991_100n), c(256008), c(9_428_090_415n), c(0)])] });
      h.emit({ type: 'inBlock', blockHash: BLOCK, outcome: { ok: true } });
      await flush();
    });
    expect(screen.getByRole('heading', { level: 2, name: 'Your withdrawal from the pool' })).toBeTruthy();
    expect(screen.getByText(figure(t('pool.result.received', { pdex: '22.272222 PDEX', usdt: '3.9911 tUSDT' }))).classList.contains('positive-figure')).toBe(true);
    expect(document.querySelectorAll('.result .positive-figure')).toHaveLength(1);
    expect(screen.getByText(t('pool.result.sharesReturned', { shares: '9,428,090,415' }))).toBeTruthy();
  });

  test('the sole holder cannot empty the pool: told before the wallet, with the most that can leave', async () => {
    const { user } = await start({ held: LP_SUPPLY - 100n });
    await user.click(screen.getByRole('radio', { name: COPY['pool.tab.remove'] }));
    await user.click(screen.getByRole('radio', { name: t('pool.remove.percentOf', { x: '100' }) }));
    await settle();
    expect(screen.getByText(COPY['err.reserveLeft.main'])).toBeTruthy();
    expect(document.querySelector('#pool-issue p:last-child')?.textContent).toBe(t('pool.reserveLeft.second', { max: '942,385,729,964' }));
    expect(document.querySelector('#pool-issue .review-number')?.textContent).toBe('942,385,729,964');
    expect(document.querySelector('form .pool-line')?.textContent).toBe('Your limit now is 942,385,729,964 pool shares.');
    expect((screen.getByRole('button', { name: COPY['pool.cta.reviewRemove'] }) as HTMLButtonElement).disabled).toBe(true);
    await user.type(screen.getByLabelText(COPY['pool.remove.exactLabel']), '942385729964');
    await settle();
    expect((screen.getByRole('button', { name: COPY['pool.cta.reviewRemove'] }) as HTMLButtonElement).disabled).toBe(false);
  });

  test('no pool shares: the withdraw button says so; the gear opens price protection and Escape closes it', async () => {
    const { user } = await start();
    await user.click(screen.getByRole('radio', { name: COPY['pool.tab.remove'] }));
    expect((screen.getByRole('button', { name: COPY['pool.cta.noShares'] }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(COPY['pool.noShares'])).toBeTruthy();
    const gear = screen.getByRole('button', { name: COPY['swap.settings'] });
    await user.click(gear);
    expect(screen.getByText(t('pool.settingsHelp', { protectionMax: '5%' }))).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: COPY['swap.protection.custom'] }));
    await user.type(screen.getByLabelText(COPY['swap.protection.customLabel']), '9');
    expect(screen.getAllByText(t('protection.invalid', { protectionMax: '5%' })).length).toBe(1); // in the popover only while it is open (O3)
    await user.keyboard('{Escape}');
    expect(screen.queryByText(t('pool.settingsHelp', { protectionMax: '5%' }))).toBeNull();
    expect(document.activeElement).toBe(gear);
  });

  test('Escape closes the pool review and Tab stays inside it; nothing is sent', async () => {
    const { user, m } = await start();
    await user.type(screen.getByLabelText(/You add PDEX/), '10');
    await settle();
    expect((screen.getByLabelText(/You add tUSDT/) as HTMLInputElement).value).toBe('1.791963'); // floor(10 PDEX x R_usdt / R_pdex), the pallet's own quote
    await user.click(screen.getByRole('button', { name: COPY['pool.cta.reviewAdd'] }));
    for (let i = 0; i < 6; i++) {
      await user.tab();
      expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    }
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(m.f.sent).toHaveLength(0);
  });
});

describe('Pool settings keyboard dismissal', () => {
  test.each([
    ['add', '1.2'], ['add', '9'], ['remove', '1.2'], ['remove', '9'],
  ] as const)('%s retains form input and custom protection %s after Tab dismissal', async (tab, value) => {
    const { user, m } = await start({ held: LP_SUPPLY / 10n });
    if (tab === 'add') await user.type(screen.getByLabelText(/You add PDEX/), '10');
    else {
      await user.click(screen.getByRole('radio', { name: t('pool.tab.remove') }));
      await user.click(screen.getByRole('radio', { name: t('pool.remove.percentOf', { x: '25' }) }));
    }
    const gear = screen.getByRole('button', { name: t('swap.settings') }); await user.click(gear);
    const panel = screen.getByRole('group', { name: t('swap.settingsTitle') });
    await user.click(within(panel).getByRole('radio', { name: t('swap.protection.custom') }));
    const custom = within(panel).getByLabelText(t('swap.protection.customLabel'));
    await user.clear(custom); await user.type(custom, value); expect(document.activeElement).toBe(custom);
    await user.tab(); expect(document.activeElement).not.toBe(document.body); expect(panel.contains(document.activeElement)).toBe(false);
    expect(screen.queryByRole('group', { name: t('swap.settingsTitle') })).toBeNull();
    expect(gear.getAttribute('aria-expanded')).toBe('false');
    await user.click(gear); const reopened = within(screen.getByRole('group', { name: t('swap.settingsTitle') }));
    expect((reopened.getByLabelText(t('swap.protection.customLabel')) as HTMLInputElement).value).toBe(value);
    expect(reopened.queryByText(t('protection.invalid', { protectionMax: '5%' })) !== null).toBe(value === '9');
    await user.keyboard('{Escape}'); expect(document.activeElement).toBe(gear);
    if (tab === 'add') expect((screen.getByLabelText(/You add PDEX/) as HTMLInputElement).value).toBe('10');
    else expect((screen.getByRole('radio', { name: t('pool.remove.percentOf', { x: '25' }) }) as HTMLInputElement).checked).toBe(true);
    expect(m.f.sent).toHaveLength(0);
  });

  test('backward exit dismisses settings without pulling focus back to the trigger', async () => {
    const { user } = await start(); const gear = screen.getByRole('button', { name: t('swap.settings') }); await user.click(gear);
    const panel = screen.getByRole('group', { name: t('swap.settingsTitle') });
    act(() => { within(panel).getByRole('button', { name: t('wallet.close') }).focus(); });
    await user.tab({ shift: true }); expect(document.activeElement).toBe(gear);
    await user.tab({ shift: true }); expect(document.activeElement).not.toBe(gear); expect(document.activeElement).not.toBe(document.body);
    expect(screen.queryByRole('group', { name: t('swap.settingsTitle') })).toBeNull();
  });
});

test('composition Escape keeps Pool protection settings open', async () => {
  const { user } = await start(); const trigger = screen.getByRole('button', { name: t('swap.settings') }); await user.click(trigger);
  const panel = screen.getByRole('group', { name: t('swap.settingsTitle') });
  await user.click(within(panel).getByRole('radio', { name: t('swap.protection.custom') }));
  const field = within(panel).getByLabelText(t('swap.protection.customLabel')); await user.type(field, '1.2');
  fireEvent.keyDown(field, { key: 'Escape', isComposing: true });
  expect(screen.queryByRole('group', { name: t('swap.settingsTitle') })).toBe(panel); expect(document.activeElement).toBe(field);
  await user.keyboard('{Escape}'); expect(screen.queryByRole('group', { name: t('swap.settingsTitle') })).toBeNull(); expect(document.activeElement).toBe(trigger);
});
