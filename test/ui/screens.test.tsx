// @vitest-environment happy-dom
// The real screens, mounted with Testing Library against the fake session
// and a fake polkadot.js extension: connect, type, review (decoded call),
// approve, the live tracker, the result from the event, and Activity.

import { pageReload } from '../../src/ui/reload.tsx';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { appRoutes } from '../../src/App.tsx';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { figure } from '../helpers/nb.ts';
import { COPY, t } from '../../src/copy/en.ts';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import type { AppServiceFactories } from '../../src/ui/factories.ts';
import { P, TX_HASH, fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';
import { WALLET_KEYS } from '../../src/wallets/session.ts';
import { pageLoaders } from '../../src/ui/pageLoaders.ts';

const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const ALICE42 = encodeSs58(Uint8Array.from({ length: 32 }, () => 7), hash, 42);
const ALICE = encodeSs58(Uint8Array.from({ length: 32 }, () => 7), hash, 88);
const c = (v: unknown) => ({ toString: () => String(v) });
const ev = (section: string, method: string, data: unknown[] = []) => ({ event: { section, method, data } });

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
// Pool, Activity, Status and Help are fetched when first opened. Fetched here once, before any
// test, so no test depends on an earlier one having opened the page first (vitest --sequence.shuffle).
beforeAll(async () => { await Promise.all(Object.values(pageLoaders).map((load) => load())); });

function mount(o: { extension?: boolean; path?: string; storage?: ReturnType<typeof memoryStorage>; now?: number; pathGateway?: boolean } = {}) {
  vi.spyOn(console, 'warn').mockImplementation(() => {}); // the dev-only status bypass says so once
  const f = fakeSession();
  const timers = manualTimers();
  const storage = o.storage ?? memoryStorage();
  const win = o.extension === false ? {} : {
    injectedWeb3: {
      'polkadot-js': { enable: async () => ({ signer: { tag: 'ext-signer' }, accounts: { get: async () => [{ address: ALICE42, name: 'Alice' }] } }) },
    },
  };
  let n = 0;
  const factories: AppServiceFactories = {
    connect: async () => f.session,
    loadHash: async () => hash,
    win, storage,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout,
    now: () => o.now ?? 1_000, mono: () => o.now ?? 1_000, random: () => 0.5, randomId: () => `${(++n).toString(16).padStart(8, '0')}beef`,
  };
  const build = { version: '0.2.0', commit: 'abc1234', network: 'polkadex-testnet' };
  const router = createMemoryRouter(appRoutes({ net: TESTNET, build, pathGateway: o.pathGateway ?? false, configOk: true, factories }), { initialEntries: [o.path ?? '/'] });
  const view = render(<RouterProvider router={router} />);
  return { f, timers, storage, router, view };
}

async function settle(timers?: ReturnType<typeof manualTimers>) {
  await act(async () => { timers?.runAll(); await flush(); });
}

/** The wallet lives in the top bar: open its menu, then pick the extension. */
async function connectFromTopBar(user: ReturnType<typeof userEvent.setup>) {
  const bar = within(screen.getByRole('banner'));
  await user.click(await bar.findByRole('button', { name: COPY['wallet.connectWallet'] }));
  await user.click(await screen.findByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }));
  await settle();
}

const short = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`;

describe('Explorer access', () => {
  test.each(['/', '/pool', '/activity', '/status', '/help', '/missing-page'])('the footer links to the mainnet explorer from %s without a wallet', async (path) => {
    const m = mount({ path, extension: false });
    await settle();
    const footer = within(screen.getByRole('contentinfo'));
    const link = footer.getByRole('link', { name: 'Polkadex explorer (mainnet) (opens in a new tab)' });
    expect(link.getAttribute('href')).toBe('https://explorer.polkadex.ee/');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')?.split(/\s+/)).toEqual(expect.arrayContaining(['noopener', 'noreferrer']));
    expect(link.tabIndex).toBe(0);
    expect(footer.getByText('Version 0.2.0 (abc1234)')).toBeTruthy();
    expect(m.f.sent).toHaveLength(0);
    // The public explorer is mainnet; testnet records must keep their copy fallback.
    expect(TESTNET.explorer.extrinsicUrl).toBeNull();
    expect(TESTNET.explorer.accountUrl).toBeNull();
  });
});

describe('Swap screen', () => {
  test('stale quote details show Updating instead of old amounts and rates', async () => {
    const user = userEvent.setup();
    const m = mount();
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await connectFromTopBar(user);
    await user.type(screen.getByLabelText(/You pay/), '100');
    await settle(m.timers);
    expect(screen.getByText(figure('17.014887 tUSDT'))).toBeTruthy();
    const release = m.f.holdQuotes();
    await act(async () => { m.f.emitHead(20); await flush(); });
    expect(screen.queryByText(figure('17.014887 tUSDT'))).toBeNull();
    expect(screen.queryByText(t('swap.rate', { from: 'PDEX', rate: '0.171003 tUSDT' }))).toBeNull();
    expect(screen.getAllByText(COPY['value.updating']).length).toBeGreaterThan(0);
    await act(async () => { release(); await flush(); });
  });
  test('connect, type, review, approve, result: the whole swap with the keyboard-reachable controls', async () => {
    const user = userEvent.setup();
    const m = mount();
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });

    // Wallet: the top bar menu offers one button per installed extension (not offered when absent).
    await connectFromTopBar(user);
    const chip = within(screen.getByRole('banner')).getByRole('button', { name: short(ALICE) });
    await user.click(chip);
    const account = screen.getByRole('option', { selected: true, name: /Alice/ });
    expect(account.textContent).toContain(ALICE); // re-encoded to a Polkadex address
    expect(account.textContent).toContain('Alice');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('option', { selected: true, name: /Alice/ })).toBeNull();
    expect(document.activeElement).toBe(chip); // focus returns to the chip

    // Amount, debounced quote, estimate in the other field.
    const input = screen.getByLabelText(/You pay/);
    await user.type(input, '100');
    await settle(m.timers);
    expect((screen.getByLabelText(/You receive/) as HTMLInputElement).value).toBe('17.100388');
    expect(screen.getByText(COPY['quote.singleSource.main'])).toBeTruthy(); // testnet has one connection: said plainly

    // Review sheet: a modal dialog with the numbers and the decoded call.
    await user.click(screen.getByRole('button', { name: COPY['swap.review'] }));
    const dialog = screen.getByRole('dialog', { name: COPY['swap.reviewTitle'] });
    const d = within(dialog);
    expect(d.getByText(COPY['swap.minimumReceived'])).toBeTruthy();
    expect(d.getByText(figure('17.014887 tUSDT'))).toBeTruthy();
    expect(d.getByText(figure('100 PDEX'))).toBeTruthy();
    expect(d.getByText(t('swap.percent', { x: '4.29' }))).toBeTruthy(); // price change from your trade (E1)
    expect(d.getByText(t('swap.recipientSelf', { name: 'Alice', address: `${ALICE.slice(0, 6)}...${ALICE.slice(-4)}` }))).toBeTruthy();
    expect(d.getByText(/0x2e03/)).toBeTruthy(); // exact call data under Details
    await waitFor(() => expect(document.activeElement?.id).toBe('review-title')); // focus moved into the dialog

    await user.click(d.getByRole('button', { name: COPY['swap.confirm'] }));
    await settle();
    expect(m.f.sent).toHaveLength(1);
    // UI-11 5a: the tracker replaced the sheet and the form, so its heading takes focus and describes itself with the first status line.
    const trackerTitle = document.querySelector('.tracker-title') as HTMLElement;
    expect(document.activeElement).toBe(trackerTitle);
    expect(trackerTitle.getAttribute('aria-describedby')).toBe(document.querySelector('.tracker-status')!.id); expect(document.querySelector('.tracker-status')!.id).not.toBe('');
    const status = screen.getByText(COPY['tx.waitingWallet']);
    expect(status.closest('[aria-live="polite"]')).toBeTruthy(); // announced through the live region

    expect(m.f.sent[0]!.account).toMatchObject({ source: 'polkadot-js', signer: { tag: 'ext-signer' } }); // the app passes the extension source on
    const cancellation = screen.getByText('If your wallet still needs your approval, you can cancel. Reject the request in your wallet. Nothing is sent until you approve.');
    expect(cancellation.previousElementSibling?.textContent).toBe(COPY['tx.waitingWallet']);
    expect(cancellation.closest('.tracker-status[aria-live="polite"]')).toBeTruthy();
    const h = m.f.sent[0]!.h;
    await act(async () => {
      h.onSentBlock?.(10);
      h.onTxHash?.(TX_HASH);
      h.emit({ type: 'pool', status: 'Ready' });
      h.onIncluded?.({ blockHash: `0x${'11'.repeat(32)}`, finalized: false, events: [ev('assetConversion', 'SwapExecuted', [{ toU8a: () => new Uint8Array(32).fill(7) }, { toU8a: () => new Uint8Array(32).fill(7) }, c(100n * P), c(17_100_390n), [['Native', 1], [{ WithId: '777001' }, 2]]])] });
      h.emit({ type: 'inBlock', blockHash: `0x${'11'.repeat(32)}`, outcome: { ok: true } });
    });
    expect(cancellation.isConnected).toBe(false);
    expect(screen.getByText(COPY['tx.confirmed'])).toBeTruthy();
    expect(screen.getByText(figure(t('swap.result.received', { amount: '17.10039 tUSDT' }))).classList.contains('positive-figure')).toBe(true);
    expect(document.querySelectorAll('.result .positive-figure')).toHaveLength(1);
    expect(screen.getByText(t('activity.supportCode', { code: TX_HASH.slice(0, 10) }))).toBeTruthy();
    await act(async () => { h.emit({ type: 'finalized', blockHash: `0x${'11'.repeat(32)}`, outcome: { ok: true } }); });
    expect(screen.getByText(COPY['tx.done'])).toBeTruthy();

    // Activity shows it, from this browser, with its support code.
    await act(async () => { await m.router.navigate('/activity'); });
    expect(await screen.findByText(COPY['activity.localOnly'])).toBeTruthy();
    expect(screen.getByText(t('activity.swapLine', { from: 'PDEX', to: 'tUSDT' }), { exact: false })).toBeTruthy();
    expect(screen.getByText(t('activity.actual', { paid: '100 PDEX', received: '17.10039 tUSDT' }))).toBeTruthy();

    // Back to Swap: the tracker survived the page change; "Swap again" clears it.
    await act(async () => { await m.router.navigate('/'); });
    expect(screen.getByText(COPY['tx.done'])).toBeTruthy();
    await user.click(screen.getByRole('button', { name: COPY['swap.again'] }));
    expect((screen.getByLabelText(/You pay/) as HTMLInputElement).value).toBe('');
  });

  test('no extension installed: say what to install, no dead buttons', async () => {
    const user = userEvent.setup();
    mount({ extension: false });
    await settle();
    expect(screen.queryByText(COPY['wallet.none'])).toBeNull();
    expect(screen.queryByText(COPY['wallet.get'])).toBeNull();
    expect(screen.queryAllByRole('button', { name: COPY['wallet.connectWallet'] })).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: COPY['wallet.connectWallet'] }));
    const menu = screen.getByRole('group', { name: 'No Polkadex wallet detected' });
    expect(within(menu).getByText(COPY['wallet.get'])).toBeTruthy();
    const reload = vi.spyOn(pageReload, 'run').mockImplementation(() => {});
    try {
      await user.click(within(menu).getByRole('button', { name: 'Refresh page' }));
      expect(reload).toHaveBeenCalledOnce();
    } finally { reload.mockRestore(); }
  });

  test('Escape closes the review; a binding constraint is named with the number that works', async () => {
    const user = userEvent.setup();
    const m = mount();
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await connectFromTopBar(user);
    const input = screen.getByLabelText(/You pay/);
    await user.type(input, '999');
    await settle(m.timers);
    expect(screen.getByText(t('err.keepMin.main', { max: '998.97671 PDEX' }))).toBeTruthy();
    expect(screen.getByText(t('err.keepMin.second', { min: '1 PDEX' }))).toBeTruthy();
    expect((screen.getByRole('button', { name: COPY['swap.review'] }) as HTMLButtonElement).disabled).toBe(true);
    await user.clear(input);
    await user.type(input, '10');
    await settle(m.timers);
    await user.click(screen.getByRole('button', { name: COPY['swap.review'] }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    // Tab cycles inside the modal dialog and never reaches the form behind it.
    for (let i = 0; i < 8; i++) {
      await user.tab();
      expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    }
    await user.tab({ shift: true });
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(m.f.sent).toHaveLength(0);
  });

  test('review dialog: Shift+Tab from the first tabbable element wraps to the last, and the heading is not a tab stop', async () => {
    const user = userEvent.setup();
    const m = mount();
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await connectFromTopBar(user);
    await user.type(screen.getByLabelText(/You pay/), '10');
    await settle(m.timers);
    await user.click(screen.getByRole('button', { name: COPY['swap.review'] }));
    const dialog = screen.getByRole('dialog');
    const tabbable = Array.from(dialog.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
    ));
    const first = tabbable[0]!;
    const last = tabbable[tabbable.length - 1]!;
    expect(first.getAttribute('aria-label')).toBe(COPY['wallet.close']); // not the tabindex=-1 heading
    first.focus();
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(last);
    await user.tab();
    expect(document.activeElement).toBe(first);
    // From the heading that holds initial focus, Shift+Tab also stays inside.
    (document.getElementById('review-title') as HTMLElement).focus();
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(last);
  });

  test('Max fills the amount with every digit; flip switches the direction', async () => {
    const user = userEvent.setup();
    const m = mount();
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await connectFromTopBar(user);
    await user.type(screen.getByLabelText(/You pay/), '1');
    await settle(m.timers);
    await user.click(screen.getByRole('button', { name: COPY['swap.max'] }));
    await settle(m.timers);
    expect((screen.getByLabelText(/You pay/) as HTMLInputElement).value).toBe('998.9767104');
    await user.click(screen.getByRole('button', { name: COPY['swap.flip'] }));
    expect((screen.getByLabelText(/You pay/) as HTMLInputElement).value).toBe('');
    expect(screen.getByLabelText(/You pay tUSDT/)).toBeTruthy();
  });

  test('a network fee still being estimated has a pending label', async () => {
    const user = userEvent.setup();
    const m = mount();
    vi.spyOn(m.f.session, 'estimateFee').mockImplementation(() => new Promise(() => {}));
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await connectFromTopBar(user);
    await settle(m.timers);
    expect(screen.getByText(COPY['swap.feeWorking']).classList.contains('text-warning')).toBe(true);
  });

  test('Max is enabled on an empty field once connected, and while the fee is unknown the card says why, with a retry', async () => {
    const user = userEvent.setup();
    const m = mount();
    const est = vi.spyOn(m.f.session, 'estimateFee').mockRejectedValue(new Error('offline'));
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await connectFromTopBar(user);
    await settle(m.timers);
    const max = screen.getByRole('button', { name: COPY['swap.max'] }) as HTMLButtonElement;
    expect(max.disabled).toBe(true);
    const note = document.getElementById('swap-fee-note')!;
    expect(note.getAttribute('role')).toBe('status'); expect(note.getAttribute('aria-live')).toBe('polite');
    expect(within(note).getByText(COPY['preflight.feeFailed']).classList.contains('text-danger')).toBe(true);
    expect(screen.getAllByText(/Try again/i)).toHaveLength(1); // the button only: the sentence does not say it too
    est.mockResolvedValue(19_000_000_000n);
    await user.click(screen.getByRole('button', { name: COPY['swap.feeRetry'] }));
    await settle(m.timers);
    expect((screen.getByRole('button', { name: COPY['swap.max'] }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(COPY['preflight.feeFailed'])).toBeNull();
    expect(screen.queryByText(COPY['swap.feeWorking'])).toBeNull();
    expect(document.getElementById('swap-fee-note')).toBe(note); // the same live region stays in place, so the change is announced
  });
});

describe('Swap card: fee note beside the issue line', () => {
  test('with an amount typed and the fee unknown, the sentence appears once (the issue line) and the note keeps only the retry', async () => {
    const user = userEvent.setup();
    const m = mount();
    vi.spyOn(m.f.session, 'estimateFee').mockRejectedValue(new Error('offline'));
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await connectFromTopBar(user);
    await user.type(screen.getByLabelText(/You pay/), '1');
    await settle(m.timers);
    expect(screen.getAllByText(COPY['preflight.feeFailed'])).toHaveLength(1);
    expect(within(document.getElementById('swap-fee-note')!).queryByText(COPY['preflight.feeFailed'])).toBeNull();
    expect(screen.getAllByRole('button', { name: COPY['swap.feeRetry'] })).toHaveLength(1);
  });
});

describe('Swap card: primary button, field-driven mode, settings, tracker', () => {
  const main = () => within(screen.getByRole('main'));
  const cta = (name: string) => main().getByRole('button', { name });

  test('the primary button walks through each prior step, and each state performs it', async () => {
    const user = userEvent.setup();
    const m = mount();
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    expect((cta(COPY['nav.swap']) as HTMLButtonElement).disabled).toBe(true);
    await user.type(screen.getByLabelText(/You pay/), '10');
    await settle(m.timers);
    await user.click(cta(COPY['swap.cta.connect']));
    const menu = screen.getByRole('group', { name: COPY['wallet.chooseWallet'] });
    expect(within(menu).queryByRole('button', { name: 'Refresh page' })).toBeNull();
    await user.click(within(menu).getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }));
    await settle();
    expect(screen.queryByRole('group', { name: COPY['wallet.chooseWallet'] })).toBeNull(); // closes once connected
    expect((screen.getByLabelText(/You pay/) as HTMLInputElement).value).toBe('10');
    await settle(m.timers);
    await user.click(cta(COPY['swap.review']));
    expect(screen.getByRole('dialog', { name: COPY['swap.reviewTitle'] })).toBeTruthy();
  });

  test('short of the token: "Insufficient tUSDT", disabled, with the number that works beside it', async () => {
    const user = userEvent.setup();
    const m = mount();
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await connectFromTopBar(user);
    await user.click(screen.getByRole('button', { name: COPY['swap.flip'] }));
    await user.type(screen.getByLabelText(/You pay tUSDT/), '60');
    await settle(m.timers);
    const b = cta(t('swap.cta.insufficient', { asset: 'tUSDT' })) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    expect(screen.getByText(t('err.notEnough.main', { asset: 'tUSDT' }))).toBeTruthy();
  });

  test('typing in "You receive" switches to receive exactly; typing in "You pay" switches back', async () => {
    const user = userEvent.setup();
    const m = mount();
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await connectFromTopBar(user);
    const pay = screen.getByLabelText(/You pay PDEX/) as HTMLInputElement;
    const receive = screen.getByLabelText(/You receive tUSDT/) as HTMLInputElement;
    // The only radios are the two guided choices. Exact input and
    // exact output still switch by typing, without a mode radio group.
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(2);
    for (const radio of radios) expect(radio.closest('details')).toBe(screen.getByText(COPY['route.group']).closest('details'));
    await user.type(receive, '5');
    await settle(m.timers);
    expect(receive.value).toBe('5');
    expect(pay.value).toMatch(/^\d+(\.\d{1,6})?$/); // the computed amount to pay
    expect(Number(pay.value)).toBeGreaterThan(0);
    // The spending cap stays visible before opening either details or review.
    expect(screen.getByText(COPY['swap.maximumSold']).closest('details')).toBeNull();
    expect(screen.getByLabelText(/You pay PDEX/).getAttribute('aria-describedby')).toContain('swap-pay-tag');
    expect(screen.queryByRole('button', { name: COPY['swap.max'] })).toBeNull(); // Max spends exactly, so it belongs to exact-in
    await user.click(cta(COPY['swap.review']));
    const d = within(screen.getByRole('dialog', { name: COPY['swap.reviewTitle'] }));
    expect(d.getByText(COPY['swap.youReceive'])).toBeTruthy(); // exact
    expect(d.getByText(COPY['swap.youPayAbout'])).toBeTruthy();
    expect(d.getByText(COPY['swap.maximumSold'])).toBeTruthy();
    expect(d.getByText(figure('5 tUSDT'))).toBeTruthy();
    await user.keyboard('{Escape}');
    // Back to spend exactly by typing in "You pay".
    await user.clear(pay);
    await user.type(pay, '10');
    await settle(m.timers);
    expect(pay.value).toBe('10');
    expect(receive.value).toBe('1.778625'); // 10 PDEX at the fake pool's reserves, rounded down
    expect(screen.getByRole('button', { name: COPY['swap.max'] })).toBeTruthy();
    await user.click(cta(COPY['swap.review']));
    const d2 = within(screen.getByRole('dialog', { name: COPY['swap.reviewTitle'] }));
    expect(d2.getByText(COPY['swap.youPay'])).toBeTruthy();
    expect(d2.getByText(COPY['swap.minimumReceived'])).toBeTruthy();
    expect(d2.getByText(figure('10 PDEX'))).toBeTruthy();
  });

  test('a price change at the confirm line: the button says so, and the review asks for the amount again', async () => {
    const user = userEvent.setup();
    const m = mount();
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await connectFromTopBar(user);
    await user.type(screen.getByLabelText(/You pay/), '450');
    await settle(m.timers);
    const b = cta(COPY['swap.cta.impactHigh']) as HTMLButtonElement;
    expect(b.disabled).toBe(false);
    expect(screen.getByText(COPY['swap.cta.impactHighHint'])).toBeTruthy();
    await user.click(b);
    const d = within(screen.getByRole('dialog', { name: COPY['swap.reviewTitle'] }));
    expect((d.getByRole('button', { name: COPY['swap.impactConfirm'] }) as HTMLButtonElement).disabled).toBe(true);
  });

  const priceWarning = () => document.querySelector<HTMLElement>('.swap-form .impact');
  test.each([
    ['small', '10', null], ['noticeable', '130', 'impact'], ['very high', '450', 'impact'], // amber at every level (docs/DESIGN.md)
  ])('a %s price change is said in a box above the button, before any wallet is connected', async (_name, amount, look) => {
    const user = userEvent.setup();
    const m = mount();
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await user.type(screen.getByLabelText(/You pay/), amount);
    await settle(m.timers);
    const box = priceWarning();
    if (look === null) { expect(box).toBeNull(); return; }
    expect(box!.className).toBe(look);
    expect(box!.textContent).toMatch(/^This trade changes the price by \d+\.\d+%\. Check the amount\.$/);
    expect(box!.closest('details')).toBeNull();
    const button = cta(COPY['swap.cta.connect']);
    expect(box!.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(button.getAttribute('aria-describedby')).toContain(box!.id);
    // A new amount takes the old warning away until its own price is known.
    await user.clear(screen.getByLabelText(/You pay/));
    expect(priceWarning()).toBeNull();
  });
  test('the box stays with a connected wallet, and the review still asks for the amount again', async () => {
    const user = userEvent.setup();
    const m = mount();
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await connectFromTopBar(user);
    await user.type(screen.getByLabelText(/You pay/), '450');
    await settle(m.timers);
    expect(priceWarning()!.className).toBe('impact');
    expect(cta(COPY['swap.cta.impactHigh']).getAttribute('aria-describedby')).toContain(priceWarning()!.id);
    // A new block asks for the price again: the box stays until the new figure is there, as the button does.
    const release = m.f.holdQuotes();
    await act(async () => { m.f.emitHead(11); await flush(); });
    expect(screen.getAllByText(COPY['value.updating']).length).toBeGreaterThan(0);
    expect(priceWarning()!.className).toBe('impact');
    expect(cta(COPY['swap.cta.impactHigh']).getAttribute('aria-describedby')).toContain(priceWarning()!.id);
    await act(async () => { release(); await flush(); });
    await settle(m.timers);
    await user.click(cta(COPY['swap.cta.impactHigh']));
    expect((within(screen.getByRole('dialog', { name: COPY['swap.reviewTitle'] })).getByRole('button', { name: COPY['swap.impactConfirm'] }) as HTMLButtonElement).disabled).toBe(true);
  });

  test('details row: rate, least received, price change, protection, fees; the gear opens price protection by keyboard', async () => {
    const user = userEvent.setup();
    const m = mount();
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await connectFromTopBar(user);
    await user.type(screen.getByLabelText(/You pay/), '100');
    await settle(m.timers);
    expect(screen.getByText(t('swap.rate', { from: 'PDEX', rate: '0.171003 tUSDT' }))).toBeTruthy();
    // Minimum received and network fee must be outside collapsed details.
    expect(screen.getByText(figure('17.014887 tUSDT')).closest('details')).toBeNull();
    expect(screen.getByText(figure(t('swap.networkFee', { fee: '0.019408 PDEX' }))).closest('details')).toBeNull();
    // Settings: reachable by keyboard, Escape closes and returns focus.
    const gear = screen.getByRole('button', { name: COPY['swap.settings'] });
    gear.focus();
    await user.keyboard('{Enter}');
    expect(gear.getAttribute('aria-expanded')).toBe('true');
    const panel = within(screen.getByRole('group', { name: COPY['swap.settingsTitle'] }));
    expect(document.activeElement).toBe(panel.getByRole('radio', { name: t('swap.percent', { x: '0.5' }) }));
    await user.click(panel.getByRole('radio', { name: t('swap.percent', { x: '1' }) }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: COPY['swap.settingsTitle'] })).toBeNull();
    expect(document.activeElement).toBe(gear);
    expect(screen.getByText(figure('16.929385 tUSDT'))).toBeTruthy(); // least received now at 1% (core/amm/protection)
    expect(screen.getByRole('button', { name: t('swap.percent', { x: '1' }) })).toBeTruthy();
    // A custom value above the 5% cap is refused in words.
    await user.click(gear);
    const p2 = within(screen.getByRole('group', { name: COPY['swap.settingsTitle'] }));
    await user.click(p2.getByRole('radio', { name: COPY['swap.protection.custom'] }));
    await user.type(p2.getByLabelText(COPY['swap.protection.customLabel']), '6');
    expect(p2.getByText(t('protection.invalid', { protectionMax: '5%' }))).toBeTruthy();
    expect((cta(COPY['swap.review']) as HTMLButtonElement).disabled).toBe(true);
  });

  test('settings: typing several characters into the custom field keeps focus and value', async () => {
    const user = userEvent.setup();
    const m = mount();
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await connectFromTopBar(user);
    await user.type(screen.getByLabelText(/You pay/), '100');
    await settle(m.timers);
    await user.click(screen.getByRole('button', { name: COPY['swap.settings'] }));
    const panel = within(screen.getByRole('group', { name: COPY['swap.settingsTitle'] }));
    await user.click(panel.getByRole('radio', { name: COPY['swap.protection.custom'] }));
    const custom = panel.getByLabelText(COPY['swap.protection.customLabel']) as HTMLInputElement;
    await user.click(custom);
    await user.keyboard('2.5');
    expect(document.activeElement).toBe(custom);
    expect(custom.value).toBe('2.5');
  });

  test('settings: a quote refresh while the popover is open does not move focus', async () => {
    const user = userEvent.setup();
    const m = mount();
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await connectFromTopBar(user);
    await user.type(screen.getByLabelText(/You pay/), '100');
    await settle(m.timers);
    await user.click(screen.getByRole('button', { name: COPY['swap.settings'] }));
    const panel = within(screen.getByRole('group', { name: COPY['swap.settingsTitle'] }));
    await user.click(panel.getByRole('radio', { name: COPY['swap.protection.custom'] }));
    const custom = panel.getByLabelText(COPY['swap.protection.customLabel']) as HTMLInputElement;
    await user.click(custom);
    expect(document.activeElement).toBe(custom);
    // New blocks arrive and the quote is read again; the controller emits.
    for (const n of [11, 12]) {
      await act(async () => { m.f.emitHead(n); await flush(); });
      await settle(m.timers);
    }
    expect(screen.getByRole('group', { name: COPY['swap.settingsTitle'] })).toBeTruthy();
    expect(document.activeElement).toBe(custom);
  });

  test('approvals off (shared path gateway): the button never offers "Connect your Polkadex wallet"', async () => {
    const user = userEvent.setup();
    mount({ pathGateway: true });
    await settle();
    expect(within(screen.getByRole('main')).queryByRole('button', { name: COPY['swap.cta.connect'] })).toBeNull();
    expect(within(screen.getByRole('main')).queryByRole('button', { name: 'Get a wallet' })).toBeNull();
    const b = within(screen.getByRole('main')).getByRole('button', { name: COPY['swap.review'] }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    await user.click(b);
    expect(screen.queryByRole('group', { name: COPY['wallet.chooseWallet'] })).toBeNull();
  });

  test('tracker: four steps with the current one marked, and on testnet the network record with a copy button', async () => {
    const user = userEvent.setup();
    const m = mount();
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await connectFromTopBar(user);
    await user.type(screen.getByLabelText(/You pay/), '10');
    await settle(m.timers);
    await user.click(cta(COPY['swap.review']));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: COPY['swap.confirm'] }));
    await settle();
    const steps = within(screen.getByRole('list', { name: COPY['tx.steps'] }));
    expect(steps.getByText(COPY['tx.step.wallet']).closest('li')?.getAttribute('aria-current')).toBe('step');
    const h = m.f.sent[0]!.h;
    await act(async () => { h.onSentBlock?.(10); h.onTxHash?.(TX_HASH); h.emit({ type: 'pool', status: 'Ready' }); });
    expect(steps.getByText(COPY['tx.step.sent']).closest('li')?.getAttribute('aria-current')).toBe('step');
    expect(steps.getByText(COPY['tx.step.wallet']).closest('li')?.className).toContain('step-done');
    expect(TESTNET.explorer.extrinsicUrl).toBeNull();
    expect(screen.getByText(TX_HASH)).toBeTruthy();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(screen.getByRole('button', { name: t('reference.copy', { reference: COPY['details.txHash'] }) }));
    expect(writeText).toHaveBeenCalledWith(TX_HASH);
    expect(screen.getByText(COPY['activity.copied'])).toBeTruthy();
    expect(screen.queryByRole('link', { name: COPY['swap.viewRecord'] })).toBeNull();
  });

  test('the header follows the live network connection without a connected wallet and opens Status', async () => {
    const user = userEvent.setup();
    const m = mount();
    const header = within(screen.getByRole('banner'));
    expect(header.getByRole('status').textContent).toBe('Connecting');
    await settle();
    expect(header.getByRole('status').textContent).toBe('Connected');
    expect(header.getByRole('button', { name: COPY['wallet.connectWallet'] })).toBeTruthy();
    for (const [state, label] of [
      ['reconnecting', 'Reconnecting'], ['offline', 'Offline'],
      ['wrong-network', 'Wrong network'], ['connected', 'Connected'],
    ] as const) {
      await act(async () => { m.f.setState(state); await flush(); });
      expect(header.getByRole('status').textContent).toBe(label);
    }
    expect(header.getByRole('status').getAttribute('aria-live')).toBe('polite');
    await user.click(header.getByRole('link', { name: /View connection details/ }));
    expect(await screen.findByRole('heading', { name: COPY['nav.status'] })).toBeTruthy();
    expect(header.getByRole('status').textContent).toBe('Connected');
    await user.click(header.getByRole('link', { name: COPY['nav.pool'] }));
    expect(await screen.findByRole('heading', { name: COPY['nav.pool'] })).toBeTruthy();
    expect(header.getByRole('status').textContent).toBe('Connected');
  });

  test('the network indicator accessible name contains its visible text and keeps the spoken detail (WCAG 2.5.3, axe label-content-name-mismatch)', async () => {
    const m = mount();
    await settle();
    const user = userEvent.setup();
    const header = within(screen.getByRole('banner'));
    const squash = (x: string) => x.replace(/\s+/g, ' ').trim().toLowerCase();
    // With the notice on the page the label is left out; once it is closed the label is there (#541).
    for (const notice of [true, false]) for (const [state, word] of [['connected', 'Connected'], ['offline', 'Offline'], ['wrong-network', 'Wrong network']] as const) {
      if (!notice && state === 'connected') await user.click(screen.getByRole('button', { name: COPY['shell.dismissNotice'] }));
      await act(async () => { m.f.setState(state); await flush(); });
      const link = header.getByRole('link', { name: /View connection details/ });
      const visible = squash(link.textContent ?? '');
      expect(visible).toBe(squash(notice ? word : `${t('network.testnet.badge')} ${word}`));
      const name = squash(link.getAttribute('aria-label') ?? '');
      expect(name.startsWith(visible)).toBe(true);
      expect(name).toContain(squash(TESTNET.label));
      expect(name).toContain('view connection details');
    }
  });

  test('one test network sign is on the page at a time: the notice, then the label beside the state', async () => {
    const user = userEvent.setup();
    mount();
    await settle();
    expect(screen.getByText(COPY['network.testnet.banner'])).toBeTruthy();
    const header = within(screen.getByRole('banner'));
    expect(header.queryByText(COPY['network.testnet.badge'])).toBeNull();
    const state = header.getByRole('status').textContent;
    await user.click(screen.getByRole('button', { name: COPY['shell.dismissNotice'] }));
    expect(screen.queryByText(COPY['network.testnet.banner'])).toBeNull();
    expect(header.getByText(COPY['network.testnet.badge'])).toBeTruthy();
    expect(header.getByRole('status').textContent).toBe(state);
    // The close button is gone, so focus goes to the sign that replaced it.
    expect(document.activeElement).toBe(header.getByRole('link', { name: /^Test network .*View connection details/ }));
  });
});

describe('Activity page', () => {
  /** Storage that remembers Alice as the connected account, so the page shows her records. */
  const withAlice = (): ReturnType<typeof memoryStorage> => {
    const st = memoryStorage();
    st.setItem(WALLET_KEYS.address, ALICE);
    st.setItem(WALLET_KEYS.source, 'polkadot-js');
    return st;
  };
  const record = (state: string) => ({
    v: 1, id: '0000000abeef', network: 'polkadex-testnet', account: ALICE, kind: 'swap', createdMs: 5, updatedMs: 5, state,
    legs: [{ chain: 'polkadex', kind: 'swap', state, txHash: TX_HASH, sentBlock: 40 }],
    amounts: { in: String(10n * P), out: '1786584', outMin: '1777652' }, pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' },
    appCommit: 'abc1234', supportCode: TX_HASH.slice(0, 10),
  });
  test('unreadable saved entries are reported; incomplete recovery data does not trigger RPC', async () => {
    const storage = withAlice(), user = userEvent.setup();
    storage.setItem('polkapool:v1:polkadex-testnet:activity', JSON.stringify([null, { ...record('broadcast'), amounts: { custom: '1' }, legs: [{ chain: 'polkadex', kind: 'swap', state: 'broadcast', txHash: TX_HASH }] }]));
    const m = mount({ path: '/activity', storage }), verify = vi.spyOn(m.f.session, 'verify'); await settle(); await settle(m.timers);
    expect(screen.getByText(t('activity.someUnreadable', { n: '1' }))).toBeTruthy(); expect(verify).not.toHaveBeenCalled();
    expect(screen.getByText(t('activity.plannedIn', { pay: t('value.unknown'), min: t('value.unknown') }))).toBeTruthy();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied')); await user.click(screen.getByRole('button', { name: t('activity.copy') }));
    expect((screen.getByRole('textbox', { name: t('activity.details') }) as HTMLTextAreaElement).value).toContain('details.amount.custom: 1');
  });
  test.each(['found', 'pending', 'error', 'failed'] as const)('manual history check explains %s and copy details has a visible fallback', async (result) => {
    const user = userEvent.setup(), storage = withAlice();
    storage.setItem('polkapool:v1:polkadex-testnet:activity', JSON.stringify([record('signing')]));
    const m = mount({ path: '/activity', storage });
    m.f.session.verify = async () => {
      if (result === 'error') throw new Error('offline');
      return result === 'pending' ? { found: false, eraExpired: false, scannedTo: 41 } : { found: true, finalized: true, blockHash: TX_HASH, blockNumber: 42, outcome: result === 'failed' ? { ok: false, failure: { code: 'assetConversion.AmountOutTooHigh' } } : { ok: true }, swap: null, liquidity: null, feePaid: null };
    };
    await settle(); await settle(m.timers); await user.click(screen.getByRole('button', { name: t('activity.verify') })); await settle();
    expect(screen.getByText(t(result === 'pending' ? 'activity.notFound' : result === 'error' ? 'activity.checkFailed' : 'activity.found'))).toBeTruthy();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'));
    await user.click(screen.getByRole('button', { name: t('activity.copy') })); expect((screen.getByRole('textbox', { name: t('activity.details') }) as HTMLTextAreaElement).value).toContain(TX_HASH);
    await user.click(screen.getByRole('button', { name: t('activity.copy') })); expect(screen.getByText(t('activity.copied'))).toBeTruthy();
  });
  test.each(['poolAdd', 'poolRemove'] as const)('rechecking %s uses its pool event and displays its actual amounts', async (kind) => {
    const storage = withAlice(), { pair: _pair, ...base } = record('broadcast');
    storage.setItem('polkapool:v1:polkadex-testnet:activity', JSON.stringify([{ ...base, kind, amounts: {}, legs: [{ ...base.legs[0], kind }] }]));
    const m = mount({ path: '/activity', storage });
    m.f.session.verify = async () => ({ found: true, finalized: true, blockHash: TX_HASH, blockNumber: 42, outcome: { ok: true }, swap: null, feePaid: null,
      liquidity: { kind: kind === 'poolAdd' ? 'added' : 'removed', amount1: P, amount2: 1000000n, shares: 10n, pool: ['Native', { WithId: '777001' }], lpToken: '256008' } });
    await settle(); await settle(m.timers);
    expect(screen.getByText(t(kind === 'poolAdd' ? 'activity.poolAddActual' : 'activity.poolRemoveActual', { pdex: '1 PDEX', usdt: '1 tUSDT', shares: '10' }))).toBeTruthy();
  });
  test('planned operations with missing estimates stay unknown and unstamped records have no check button', async () => {
    const storage = withAlice(), { pair: _pair, ...base } = record('finalized');
    const rows = [
      { ...record('finalized'), id: '00000001', amounts: {}, pair: { from: 'USDT', to: 'PDEX', kind: 'exactOut' }, legs: [{ chain: 'polkadex', kind: 'swap', state: 'finalized' }] },
      ...(['poolAdd', 'poolRemove'] as const).map((kind, i) => ({ ...base, id: `0000000${i + 2}`, kind, state: 'unconfirmed', amounts: {}, legs: [{ chain: 'polkadex', kind, state: 'unconfirmed', note: 'noHash' }] })),
    ];
    storage.setItem('polkapool:v1:polkadex-testnet:activity', JSON.stringify(rows)); const m = mount({ path: '/activity', storage }); await settle(); await settle(m.timers);
    expect(screen.getByText(t('activity.plannedOut', { receive: t('value.unknown'), max: t('value.unknown') }))).toBeTruthy();
    expect(screen.getByText(t('activity.poolRemovePlanned', { shares: t('value.unknown'), pdex: t('value.unknown'), usdt: t('value.unknown') }))).toBeTruthy();
    expect(screen.queryByRole('button', { name: t('activity.verify') })).toBeNull(); expect(screen.getAllByText(t('pool.tx.checkWallet'))).toHaveLength(2);
  });
  test('Activity import supports legacy files and rejects invalid bundles, oversized and unreadable files', async () => {
    const storage = withAlice(), user = userEvent.setup(), m = mount({ path: '/activity', storage }); await settle(); await settle(m.timers);
    const input = screen.getByLabelText(t('activity.import'));
    fireEvent.change(input, { target: { files: [] } });
    await user.upload(input, new File([JSON.stringify([record('finalized')])], 'old.json', { type: 'application/json' })); await settle();
    expect(screen.getByText(t('activity.imported', { added: '1', skipped: '0' }))).toBeTruthy();
    const reasons: [string, string][] = [['bad JSON', t('activity.import.unreadable')], [JSON.stringify({ v: 1 }), t('activity.import.wrongVersion')],
      [JSON.stringify({ v: 2, network: TESTNET.id, activity: [], moves: [null] }), t('activity.imported', { added: '0', skipped: '1' })],
      ['x'.repeat(2000001), t('activity.import.tooLarge', { size: '2 MB' })]];
    for (const [contents, line] of reasons) {
      await user.upload(input, new File([contents], 'bad.json', { type: 'application/json' })); await settle(); expect(screen.getByText(line)).toBeTruthy();
    }
    const file = new File(['[]'], 'unreadable.json', { type: 'application/json' }); vi.spyOn(file, 'text').mockRejectedValue(new Error('denied'));
    await user.upload(input, file); await settle(); expect(screen.getByText(t('activity.import.unreadable'))).toBeTruthy();
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => { throw new Error('denied'); });
    await user.click(screen.getByRole('button', { name: t('activity.export') })); expect(screen.getByText(t('activity.exportFailed'))).toBeTruthy();
  });
  test('an in-progress record is re-checked on the network by hash when the page opens', async () => {
    const storage = withAlice();
    storage.setItem('polkapool:v1:polkadex-testnet:activity', JSON.stringify([record('broadcast')]));
    const m = mount({ path: '/activity', storage });
    m.f.session.verify = async () => ({ found: true, blockHash: `0x${'22'.repeat(32)}`, blockNumber: 42, finalized: true, outcome: { ok: true }, swap: { amountIn: 10n * P, amountOut: 1_786_600n, pathFirst: 'Native', pathLast: { WithId: '777001' } }, liquidity: null, feePaid: 19_000_000_000n });
    await settle();
    await settle(m.timers);
    await settle();
    const saved = JSON.parse(storage.getItem('polkapool:v1:polkadex-testnet:activity')!) as Array<{ state: string; amounts: Record<string, string> }>;
    expect(saved[0]).toMatchObject({ state: 'finalized', amounts: { outActual: '1786600', feePaid: '19000000000' } });
    expect(screen.getByText(t('activity.actual', { paid: '10 PDEX', received: '1.7866 tUSDT' }))).toBeTruthy();
    expect(screen.getByText(COPY['tx.done'])).toBeTruthy();
  });
  test('an empty network check preserves a finalized record without claiming nothing happened', async () => {
    const user = userEvent.setup();
    const storage = withAlice();
    storage.setItem('polkapool:v1:polkadex-testnet:activity', JSON.stringify([record('finalized')]));
    const m = mount({ path: '/activity', storage });
    m.f.session.verify = async () => ({ found: false, eraExpired: true, scannedTo: 105 });
    await settle();
    await settle(m.timers);
    await user.click(screen.getByRole('button', { name: COPY['activity.verify'] }));
    await settle();
    expect(screen.getByText(COPY['activity.checkUnchanged'])).toBeTruthy();
    expect(JSON.parse(storage.getItem('polkapool:v1:polkadex-testnet:activity')!)[0].state).toBe('finalized');
    expect(screen.getByRole('button', { name: COPY['activity.copy'] })).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY['activity.export'] })).toBeTruthy();
  });
  test('a swap-only session cannot establish that saved move history is empty', async () => {
    const m = mount({ path: '/activity', storage: withAlice() });
    await settle();
    await settle(m.timers);
    // This fixture has no bridge adapter. The fully loaded empty case lives in activityHistory.test.tsx.
    expect(await screen.findByText(COPY['activity.movesLoading'])).toBeTruthy();
    expect(screen.queryByText(COPY['activity.empty'])).toBeNull();
  });
  test('no account connected: a prompt to connect, not every account\'s records', async () => {
    const storage = memoryStorage();
    storage.setItem('polkapool:v1:polkadex-testnet:activity', JSON.stringify([record('finalized')]));
    const m = mount({ path: '/activity', storage });
    await settle();
    await settle(m.timers);
    expect(screen.getByText(COPY['activity.connectPrompt'])).toBeTruthy();
    expect(screen.queryByText(t('activity.swapLine', { from: 'PDEX', to: 'tUSDT' }), { exact: false })).toBeNull();
    expect(screen.queryByText(COPY['activity.empty'])).toBeNull();
    expect(screen.getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) })).toBeTruthy();
  });
  test('a record stuck before the wallet answered: "check your wallet", and Dismiss, then Remove record, removes it', async () => {
    const user = userEvent.setup();
    const storage = withAlice();
    const stuck = { ...record('signing'), legs: [{ chain: 'polkadex', kind: 'swap', state: 'signing', sentBlock: 40 }] };
    storage.setItem('polkapool:v1:polkadex-testnet:activity', JSON.stringify([stuck]));
    const m = mount({ path: '/activity', storage, now: 20 * 60_000 });
    await settle();
    await settle(m.timers);
    await settle();
    expect(screen.getByText(COPY['tx.checkWallet'])).toBeTruthy();
    const saved = JSON.parse(storage.getItem('polkapool:v1:polkadex-testnet:activity')!) as Array<{ state: string; legs: Array<{ note?: string }> }>;
    expect(saved[0]).toMatchObject({ state: 'unconfirmed', legs: [{ note: 'noHash' }] });
    await user.click(screen.getByRole('button', { name: COPY['activity.dismiss'] }));
    await user.click(screen.getByRole('button', { name: COPY['activity.dismissYes'] }));
    await settle();
    expect(screen.queryByText(COPY['tx.checkWallet'])).toBeNull();
    expect(JSON.parse(storage.getItem('polkapool:v1:polkadex-testnet:activity')!)).toEqual([]);
  });
  test('a record whose outcome could not be read says "checking on chain", never that it went through', async () => {
    const storage = withAlice();
    const unknown = { ...record('unconfirmed'), legs: [{ chain: 'polkadex', kind: 'swap', state: 'unconfirmed', note: 'outcomeUnknown', txHash: TX_HASH, sentBlock: 40 }] };
    storage.setItem('polkapool:v1:polkadex-testnet:activity', JSON.stringify([unknown]));
    const m = mount({ path: '/activity', storage });
    await settle();
    await settle(m.timers);
    await settle();
    expect(screen.getByText(COPY['tx.checkingChain'])).toBeTruthy();
    expect(screen.queryByText(COPY['tx.unconfirmed'])).toBeNull();
    expect(screen.queryByRole('button', { name: COPY['activity.dismiss'] })).toBeNull();
  });
});

describe('Settings keyboard dismissal', () => {
  test.each(['1.2', '9'])('Tab beyond settings dismisses without losing custom protection %s', async (value) => {
    const user = userEvent.setup(); const m = mount(); await settle(m.timers);
    const gear = screen.getByRole('button', { name: COPY['swap.settings'] });
    await user.click(gear);
    const panel = screen.getByRole('group', { name: COPY['swap.settingsTitle'] });
    await user.click(within(panel).getByRole('radio', { name: COPY['swap.protection.custom'] }));
    const field = within(panel).getByLabelText(COPY['swap.protection.customLabel']);
    await user.clear(field); await user.type(field, value);
    expect(document.activeElement).toBe(field);
    // The minimum-balance checkbox is the final tab stop in these settings.
    act(() => { within(panel).getByRole('checkbox').focus(); }); await user.tab();
    const destination = document.activeElement;
    expect(destination).not.toBe(document.body); expect(panel.contains(destination)).toBe(false);
    expect(screen.queryByRole('group', { name: COPY['swap.settingsTitle'] })).toBeNull();
    expect(gear.getAttribute('aria-expanded')).toBe('false');
    await user.click(gear);
    const reopened = within(screen.getByRole('group', { name: COPY['swap.settingsTitle'] }));
    expect((reopened.getByLabelText(COPY['swap.protection.customLabel']) as HTMLInputElement).value).toBe(value);
    expect(reopened.queryByText(t('protection.invalid', { protectionMax: '5%' })) !== null).toBe(value === '9');
  });

  test('Shift+Tab beyond the settings trigger closes the panel without redirecting focus', async () => {
    const user = userEvent.setup(); const m = mount(); await settle(m.timers);
    const gear = screen.getByRole('button', { name: COPY['swap.settings'] }); await user.click(gear);
    const panel = screen.getByRole('group', { name: COPY['swap.settingsTitle'] });
    act(() => { within(panel).getByRole('button', { name: COPY['wallet.close'] }).focus(); });
    await user.tab({ shift: true }); expect(document.activeElement).toBe(gear);
    await user.tab({ shift: true }); expect(document.activeElement).not.toBe(gear);
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.queryByRole('group', { name: COPY['swap.settingsTitle'] })).toBeNull();
  });
});

test('cancelling a real swap review returns to Review and preserves the entered amount', async () => {
  const user = userEvent.setup(); const m = mount(); await settle();
  await act(async () => { m.f.emitHead(10); await flush(); }); await connectFromTopBar(user);
  const pay = screen.getByLabelText(/You pay/); await user.type(pay, '10'); await settle(m.timers);
  const review = screen.getByRole('button', { name: COPY['swap.review'] }); await user.click(review);
  await screen.findByRole('dialog'); await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull(); expect(document.activeElement).toBe(review);
  expect((pay as HTMLInputElement).value).toBe('10');
});

test('composition Escape preserves custom Swap protection and the open settings panel', async () => {
  const user = userEvent.setup(); const m = mount(); await settle(m.timers);
  const trigger = screen.getByRole('button', { name: COPY['swap.settings'] }); await user.click(trigger);
  const panel = screen.getByRole('group', { name: COPY['swap.settingsTitle'] });
  await user.click(within(panel).getByRole('radio', { name: COPY['swap.protection.custom'] }));
  const field = within(panel).getByLabelText(COPY['swap.protection.customLabel']); await user.type(field, '1.2');
  fireEvent.keyDown(field, { key: 'Escape', isComposing: true });
  expect(screen.queryByRole('group', { name: COPY['swap.settingsTitle'] })).toBe(panel); expect(document.activeElement).toBe(field);
  expect((field as HTMLInputElement).value).toBe('1.2');
  await user.keyboard('{Escape}'); expect(screen.queryByRole('group', { name: COPY['swap.settingsTitle'] })).toBeNull(); expect(document.activeElement).toBe(trigger);
});
