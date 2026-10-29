// @vitest-environment happy-dom
// The real screens, mounted with Testing Library against the fake session
// and a fake polkadot.js extension: connect, type, review (decoded call),
// approve, the live tracker, the result from the event, and Activity.

import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { appRoutes } from '../../src/App.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { COPY, t } from '../../src/copy/en.ts';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import type { AppServiceFactories } from '../../src/ui/factories.ts';
import { P, TX_HASH, fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';
import { WALLET_KEYS } from '../../src/wallets/session.ts';

const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const ALICE42 = encodeSs58(Uint8Array.from({ length: 32 }, () => 7), hash, 42);
const ALICE = encodeSs58(Uint8Array.from({ length: 32 }, () => 7), hash, 88);
const c = (v: unknown) => ({ toString: () => String(v) });
const ev = (section: string, method: string, data: unknown[] = []) => ({ event: { section, method, data } });

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function mount(o: { extension?: boolean; path?: string; storage?: ReturnType<typeof memoryStorage>; now?: number } = {}) {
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
    now: () => o.now ?? 1_000, random: () => 0.5, randomId: () => `${(++n).toString(16).padStart(8, '0')}beef`,
  };
  const build = { version: '0.2.0', commit: 'abc1234', network: 'polkadex-testnet' };
  const router = createMemoryRouter(appRoutes({ net: TESTNET, build, pathGateway: false, configOk: true, factories }), { initialEntries: [o.path ?? '/'] });
  const view = render(<RouterProvider router={router} />);
  return { f, timers, storage, router, view };
}

async function settle(timers?: ReturnType<typeof manualTimers>) {
  await act(async () => { timers?.runAll(); await flush(); });
}

describe('Swap screen', () => {
  test('connect, type, review, approve, result: the whole swap with the keyboard-reachable controls', async () => {
    const user = userEvent.setup();
    const m = mount();
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });

    // Wallet: one button per installed extension (not offered when absent).
    const connect = await screen.findByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) });
    await user.click(connect);
    await settle();
    const account = screen.getByLabelText(COPY['wallet.account']) as HTMLSelectElement;
    expect(account.value).toBe(ALICE); // re-encoded to a Polkadex address

    // Amount, debounced quote, estimate in the other field.
    const input = screen.getByLabelText(/You pay/);
    await user.type(input, '100');
    await settle(m.timers);
    expect(screen.getByText('17.100388 tUSDT')).toBeTruthy();
    expect(screen.getByText(COPY['quote.singleSource.main'])).toBeTruthy(); // testnet has one connection: said plainly

    // Review sheet: a modal dialog with the numbers and the decoded call.
    await user.click(screen.getByRole('button', { name: COPY['swap.review'] }));
    const dialog = screen.getByRole('dialog', { name: COPY['swap.reviewTitle'] });
    const d = within(dialog);
    expect(d.getByText(COPY['swap.minimumReceived'])).toBeTruthy();
    expect(d.getByText('17.014887 tUSDT')).toBeTruthy();
    expect(d.getByText('100 PDEX')).toBeTruthy();
    expect(d.getByText(t('swap.percent', { x: '4.29' }))).toBeTruthy(); // price change from your trade (E1)
    expect(d.getByText(t('swap.recipientSelf', { name: 'Alice', address: `${ALICE.slice(0, 6)}...${ALICE.slice(-4)}` }))).toBeTruthy();
    expect(d.getByText(/0x2e03/)).toBeTruthy(); // exact call data under Details
    expect(document.activeElement?.id).toBe('review-title'); // focus moved into the dialog

    await user.click(d.getByRole('button', { name: COPY['swap.confirm'] }));
    await settle();
    expect(m.f.sent).toHaveLength(1);
    const status = screen.getByText(COPY['tx.waitingWallet']);
    expect(status.closest('[aria-live="polite"]')).toBeTruthy(); // announced through the live region

    const h = m.f.sent[0]!.h;
    await act(async () => {
      h.onSentBlock?.(10);
      h.onTxHash?.(TX_HASH);
      h.emit({ type: 'pool', status: 'Ready' });
      h.onIncluded?.({ blockHash: `0x${'11'.repeat(32)}`, finalized: false, events: [ev('assetConversion', 'SwapExecuted', ['w', 't', c(100n * P), c(17_100_390n), [['Native', 1], [{ WithId: '777001' }, 2]]])] });
      h.emit({ type: 'inBlock', blockHash: `0x${'11'.repeat(32)}`, outcome: { ok: true } });
    });
    expect(screen.getByText(COPY['tx.confirmed'])).toBeTruthy();
    expect(screen.getByText(t('swap.result.received', { amount: '17.10039 tUSDT' }))).toBeTruthy();
    expect(screen.getByText(t('activity.supportCode', { code: TX_HASH.slice(0, 10) }))).toBeTruthy();
    await act(async () => { h.emit({ type: 'finalized', blockHash: `0x${'11'.repeat(32)}`, outcome: { ok: true } }); });
    expect(screen.getByText(COPY['tx.done'])).toBeTruthy();

    // Activity shows it, from this browser, with its support code.
    await act(async () => { await m.router.navigate('/activity'); });
    expect(screen.getByText(COPY['activity.localOnly'])).toBeTruthy();
    expect(screen.getByText(t('activity.swapLine', { from: 'PDEX', to: 'tUSDT' }), { exact: false })).toBeTruthy();
    expect(screen.getByText(t('activity.actual', { paid: '100 PDEX', received: '17.10039 tUSDT' }))).toBeTruthy();

    // Back to Swap: the tracker survived the page change; "Swap again" clears it.
    await act(async () => { await m.router.navigate('/'); });
    expect(screen.getByText(COPY['tx.done'])).toBeTruthy();
    await user.click(screen.getByRole('button', { name: COPY['swap.again'] }));
    expect((screen.getByLabelText(/You pay/) as HTMLInputElement).value).toBe('');
  });

  test('no extension installed: say what to install, no dead buttons', async () => {
    mount({ extension: false });
    await settle();
    expect(await screen.findByText(COPY['wallet.none'])).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Connect/ })).toBeNull();
  });

  test('Escape closes the review; a binding constraint is named with the number that works', async () => {
    const user = userEvent.setup();
    const m = mount();
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await user.click(await screen.findByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }));
    await settle();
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

  test('Max fills the amount with every digit; flip switches the direction', async () => {
    const user = userEvent.setup();
    const m = mount();
    await settle();
    await act(async () => { m.f.emitHead(10); await flush(); });
    await user.click(await screen.findByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }));
    await settle();
    await user.type(screen.getByLabelText(/You pay/), '1');
    await settle(m.timers);
    await user.click(screen.getByRole('button', { name: COPY['swap.max'] }));
    await settle(m.timers);
    expect((screen.getByLabelText(/You pay/) as HTMLInputElement).value).toBe('998.9767104');
    await user.click(screen.getByRole('button', { name: COPY['swap.flip'] }));
    expect((screen.getByLabelText(/You pay/) as HTMLInputElement).value).toBe('');
    expect(screen.getByLabelText(/You pay tUSDT/)).toBeTruthy();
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
  test('an in-progress record is re-checked on the network by hash when the page opens', async () => {
    const storage = withAlice();
    storage.setItem('polkapool:v1:polkadex-testnet:activity', JSON.stringify([record('broadcast')]));
    const m = mount({ path: '/activity', storage });
    m.f.session.verify = async () => ({ found: true, blockHash: `0x${'22'.repeat(32)}`, blockNumber: 42, finalized: true, outcome: { ok: true }, swap: { amountIn: 10n * P, amountOut: 1_786_600n, pathFirst: 'Native', pathLast: { WithId: '777001' } }, feePaid: 19_000_000_000n });
    await settle();
    await settle(m.timers);
    await settle();
    const saved = JSON.parse(storage.getItem('polkapool:v1:polkadex-testnet:activity')!) as Array<{ state: string; amounts: Record<string, string> }>;
    expect(saved[0]).toMatchObject({ state: 'finalized', amounts: { outActual: '1786600', feePaid: '19000000000' } });
    expect(screen.getByText(t('activity.actual', { paid: '10 PDEX', received: '1.7866 tUSDT' }))).toBeTruthy();
    expect(screen.getByText(COPY['tx.done'])).toBeTruthy();
  });
  test('"Check on the network" says when nothing was found and the record can no longer land', async () => {
    const user = userEvent.setup();
    const storage = withAlice();
    storage.setItem('polkapool:v1:polkadex-testnet:activity', JSON.stringify([record('finalized')]));
    const m = mount({ path: '/activity', storage });
    m.f.session.verify = async () => ({ found: false, eraExpired: true, scannedTo: 105 });
    await settle();
    await settle(m.timers);
    await user.click(screen.getByRole('button', { name: COPY['activity.verify'] }));
    await settle();
    expect(screen.getByText(COPY['activity.notFoundExpired'])).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY['activity.copy'] })).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY['activity.export'] })).toBeTruthy();
  });
  test('nothing yet: the empty state says where activity comes from', async () => {
    const m = mount({ path: '/activity', storage: withAlice() });
    await settle();
    await settle(m.timers);
    expect(screen.getByText(COPY['activity.empty'])).toBeTruthy();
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
  test('a record stuck before the wallet answered: "check your wallet", and Dismiss removes it', async () => {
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
