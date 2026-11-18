// @vitest-environment happy-dom
// Audit UI-4: Activity lists every saved move of this network, whichever
// wallet is connected or none, including moves sent to a pasted Polkadex
// address, and says which Polkadex address each belongs to.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { movesKey } from '../../src/features/bridge/shared.ts';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { ALICE, BOB, ETH, hash } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const PASTED = encodeSs58(new Uint8Array(32).fill(9), hash);
const pastedIn = savedMove({ id: 'pasted', form: { direction: 'in', asset: 'USDT', text: '1', recipient: '' }, sender: ETH, recipient: PASTED,
  evmTx: { from: ETH, to: savedMove().route.contract, data: '0x4800', value: '0x0' }, hash: `0x${'5a'.repeat(32)}`, state: 'source', commitment: null, created: 3000 });
const bobOut = savedMove({ id: 'bob', sender: BOB, hash: `0x${'6b'.repeat(32)}`, state: 'source', commitment: null, created: 2000 });
const aliceOut = savedMove({ id: 'alice', hash: `0x${'7c'.repeat(32)}`, state: 'source', commitment: null, created: 1000 });
function seeded() { const s = memoryStorage(); s.setItem(movesKey(TESTNET.id), encodeMoves([aliceOut, bobOut, pastedIn])); return s; }
// A move out names its sending Polkadex account; a move in names it as the receiving wallet.
const polkadexRow = (item: HTMLElement) => (within(item).queryByText(t('move.polkadexAccount')) ?? within(item).getByText(t('move.receivingWallet'))).parentElement!;

test('with no wallet connected, every saved move is listed with its Polkadex address, and the connect prompt stays for swaps', async () => {
  const m = mountApp({ storage: seeded() }); await settle(m);
  await act(async () => { await m.router.navigate('/activity'); await flush(); });
  const history = await screen.findByRole('region', { name: t('move.historyTitle') });
  for (const r of [pastedIn, bobOut, aliceOut]) expect(within(history).getByText(r.hash!)).toBeTruthy();
  const items = within(history).getAllByRole('listitem');
  expect(items).toHaveLength(3);
  expect(polkadexRow(items[0]!).textContent).toContain(PASTED);
  expect(polkadexRow(items[1]!).textContent).toContain(BOB);
  expect(polkadexRow(items[2]!).textContent).toContain(ALICE);
  expect(screen.getByRole('heading', { name: t('activity.connectTitle') })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: t('activity.emptyTitle') })).toBeNull();
});

test('with one account connected, moves of other accounts are counted and shown on request, and the page is never "no activity"', async () => {
  const s = memoryStorage(); s.setItem(movesKey(TESTNET.id), encodeMoves([bobOut]));
  const m = mountApp({ storage: s }); await settle(m);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await m.router.navigate('/activity'); await flush(); });
  await screen.findByText(t('activity.otherMoves', { n: '1' }));
  expect(screen.queryByText(bobOut.hash!)).toBeNull();
  const show = screen.getByRole('button', { name: t('activity.showOtherMoves') });
  expect(show.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(show);
  const history = await screen.findByRole('region', { name: t('move.historyTitle') });
  expect(within(history).getByText(bobOut.hash!)).toBeTruthy();
  expect(screen.getByRole('button', { name: t('activity.hideOtherMoves') }).getAttribute('aria-expanded')).toBe('true');
  expect(polkadexRow(within(history).getByRole('listitem')).textContent).toContain(BOB);
  expect(screen.queryByRole('heading', { name: t('activity.emptyTitle') })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: t('activity.hideOtherMoves') }));
  expect(screen.queryByText(bobOut.hash!)).toBeNull();
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

test('the filters and search reach the moves of every address', async () => {
  const m = mountApp({ storage: seeded() }); await settle(m);
  await act(async () => { await m.router.navigate('/activity'); await flush(); });
  await screen.findByRole('region', { name: t('move.historyTitle') });
  const count = () => screen.getByRole('status', { name: t('activity.results') }).textContent;
  expect(count()).toBe(t('activity.resultCount', { n: '3' }));
  fireEvent.change(screen.getByRole('searchbox', { name: t('activity.search') }), { target: { value: PASTED } });
  await waitFor(() => expect(count()).toBe(t('activity.resultCount', { n: '1' })));
  expect(screen.getByText(pastedIn.hash!)).toBeTruthy();
});
