// @vitest-environment happy-dom
import { StrictMode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AddressLine } from '../../src/features/bridge/AddressLine.tsx';
import { MoveHistory, MoveProgress } from '../../src/features/bridge/MoveRecords.tsx';
import type { MoveController, MoveSnapshot } from '../../src/features/bridge/controller.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { ALICE, BOB, ETH, hash } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { movesKey } from '../../src/features/bridge/shared.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';

const MIXED = `0x${'aB'.repeat(20)}`;
const copy = (address = MIXED) => screen.getByRole('button', { name: `Copy address ${address}` }) as HTMLButtonElement;
const status = (address = MIXED) => screen.getByRole('status', { name: `Copy status for this full address: ${address}` });
const field = (address = MIXED) => screen.getByRole('textbox', { name: `Address ${address}` }) as HTMLTextAreaElement;
const clipboard = (writeText: (text: string) => Promise<void>) => vi.stubGlobal('navigator', { clipboard: { writeText } });
function deferred() {
  let resolve!: () => void, reject!: (reason: Error) => void;
  const write = vi.fn((_text: string) => new Promise<void>((ok, fail) => { resolve = ok; reject = fail; }));
  return { write, finish: async (outcome: 'resolve' | 'reject') => {
    await act(async () => { if (outcome === 'resolve') resolve(); else reject(new Error('denied')); });
  } };
}
function addressLine(address = MIXED) {
  const props = { address, explorer: { url: 'https://sepolia.etherscan.io', name: 'Sepolia Etherscan' } };
  const content = () => <StrictMode><AddressLine {...props} /></StrictMode>;
  const view = render(content()); return { props, view, rerender: () => view.rerender(content()) };
}
function progress(history = false) {
  const snapshot = { account: ALICE, record: savedMove(), history: [], unchecked: [] } as unknown as MoveSnapshot;
  const c = { getSnapshot: () => snapshot, subscribe: () => () => {}, poll: vi.fn(), recoverHash: vi.fn() } as unknown as MoveController;
  const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
  const content = () => <MemoryRouter>{history ? <MoveHistory svc={svc} c={c} records={snapshot.history} /> : <MoveProgress svc={svc} c={c} />}</MemoryRouter>;
  const view = render(content()); return { snapshot, c, view, rerender: () => view.rerender(content()) };
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

test('keyboard copying announces progress, blocks duplicate requests and preserves the complete address and its letter case', async () => {
  const user = userEvent.setup(), d = deferred(); addressLine(); clipboard(d.write);
  expect(status().textContent).toBe(''); copy().focus(); await user.keyboard('{Enter}'); fireEvent.click(copy());
  expect(d.write).toHaveBeenCalledExactlyOnceWith(MIXED); expect(copy().getAttribute('aria-disabled')).toBe('true');
  expect(status().textContent).toBe('The app is trying to copy this address...');
  await d.finish('resolve'); expect(status().textContent).toBe('Copied.'); expect(copy().getAttribute('aria-disabled')).toBe('false');
});

test.each(['denied', 'missing', 'throws'] as const)('%s clipboard selects the full address in a read-only field and supports a successful retry', async (kind) => {
  addressLine();
  if (kind === 'missing') vi.stubGlobal('navigator', {});
  else clipboard(kind === 'throws' ? () => { throw new Error('unavailable'); } : () => Promise.reject(new Error('denied')));
  await act(async () => { fireEvent.click(copy()); });
  expect(field().value).toBe(MIXED); expect(field().readOnly).toBe(true); expect(document.activeElement).toBe(field());
  expect(field().selectionStart).toBe(0); expect(field().selectionEnd).toBe(MIXED.length);
  expect(status().textContent).toBe('Could not copy. Select the address and copy it by hand.');
  expect(field().getAttribute('aria-describedby')).toBe(`${status().id}-message`); expect(copy().getAttribute('aria-describedby')).toBe(`${status().id}-message`);
  const write = vi.fn().mockResolvedValue(undefined); clipboard(write);
  await act(async () => { fireEvent.click(copy()); });
  expect(write).toHaveBeenCalledExactlyOnceWith(MIXED); expect(status().textContent).toBe('Copied.');
  expect(screen.queryByRole('textbox')).toBeNull(); expect(screen.getByText(MIXED)).toBeTruthy();
});

test.each(['resolve', 'reject'] as const)('a superseded address copy cannot replace a newer pending request when it %ss', async (outcome) => {
  const p = addressLine(), old = deferred(); clipboard(old.write); fireEvent.click(copy());
  p.props.address = ALICE; p.rerender(); expect(status(ALICE).textContent).toBe(''); expect(copy(ALICE).getAttribute('aria-disabled')).toBe('false');
  const next = deferred(); clipboard(next.write); fireEvent.click(copy(ALICE));
  await old.finish(outcome); expect(status(ALICE).textContent).toBe('The app is trying to copy this address...'); expect(copy(ALICE).getAttribute('aria-disabled')).toBe('true');
  expect(screen.queryByRole('textbox')).toBeNull();
  await next.finish('resolve'); expect(next.write).toHaveBeenCalledExactlyOnceWith(ALICE); expect(status(ALICE).textContent).toBe('Copied.');
});

test.each(['success', 'fallback'] as const)('a different address clears previous %s feedback without stealing focus', async (outcome) => {
  const p = addressLine(); clipboard(() => outcome === 'success' ? Promise.resolve() : Promise.reject(new Error('denied')));
  await act(async () => { fireEvent.click(copy()); });
  const other = document.createElement('button'); document.body.append(other); other.focus();
  p.props.address = ALICE; p.rerender(); expect(status(ALICE).textContent).toBe(''); expect(document.activeElement).toBe(other);
  expect(screen.queryByRole('textbox')).toBeNull(); other.remove();
});

for (const changed of ['transfer', 'network'] as const) {
  test.each(['resolve', 'reject'] as const)(`a new ${changed} ignores late %s even when the recipient address is identical`, async (outcome) => {
    const p = progress(), d = deferred(); clipboard(d.write); fireEvent.click(copy(ETH));
    p.snapshot.record = savedMove(changed === 'transfer' ? { id: 'different' } : { network: `0x${'ff'.repeat(32)}` }); p.rerender();
    expect(copy(ETH).getAttribute('aria-disabled')).toBe('false'); copy(ETH).focus();
    await d.finish(outcome);
    expect(screen.queryByText('Copied.')).toBeNull(); expect(screen.queryByText('Could not copy. Select the address and copy it by hand.')).toBeNull();
    expect(document.activeElement).toBe(copy(ETH)); expect(status(ETH).textContent).toBe(''); expect(screen.queryByRole('textbox')).toBeNull();
    expect(p.c.poll).not.toHaveBeenCalled(); expect(p.c.recoverHash).not.toHaveBeenCalled();
  });
}

// Passing characterizations after the acceptance cases: independent rows and lifecycle boundaries.
test('identical recipients in separate history rows own independent feedback and descriptions', async () => {
  const p = progress(true); p.snapshot.history = [savedMove({ id: 'first' }), savedMove({ id: 'second' })]; p.rerender();
  const rows = screen.getAllByRole('listitem').map((row) => within(row)), d = deferred(); clipboard(d.write);
  fireEvent.click(rows[0]!.getByRole('button', { name: `Copy address ${ETH}` }));
  clipboard(() => Promise.reject(new Error('denied')));
  await act(async () => { fireEvent.click(rows[1]!.getByRole('button', { name: `Copy address ${ETH}` })); });
  const statuses = rows.map((row) => row.getByRole('status', { name: `Copy status for this full address: ${ETH}` }));
  expect(statuses[0]!.id).not.toBe(statuses[1]!.id); expect(statuses[0]!.textContent).toBe('The app is trying to copy this address...');
  const manual = rows[1]!.getByRole('textbox', { name: `Address ${ETH}` });
  expect(manual.getAttribute('aria-describedby')).toBe(`${statuses[1]!.id}-message`);
  await d.finish('resolve'); expect(statuses[0]!.textContent).toBe('Copied.'); expect(document.activeElement).toBe(manual);
  expect(statuses[1]!.textContent).toBe('Could not copy. Select the address and copy it by hand.');
  expect(p.c.poll).not.toHaveBeenCalled(); expect(p.c.recoverHash).not.toHaveBeenCalled();
});

test.each(['missing', 'throws'] as const)('retrying still-%s clipboard access reselects the complete address', async (kind) => {
  addressLine();
  if (kind === 'missing') vi.stubGlobal('navigator', {});
  else clipboard(() => { throw new Error('unavailable'); });
  await act(async () => { fireEvent.click(copy()); }); field().setSelectionRange(3, 8); copy().focus();
  await act(async () => { fireEvent.click(copy()); });
  expect(document.activeElement).toBe(field()); expect(field().selectionStart).toBe(0); expect(field().selectionEnd).toBe(MIXED.length);
  expect(copy().getAttribute('aria-disabled')).toBe('false');
});

test('a failed copy keeps its configured explorer link and field, button and link follow the visual keyboard order', async () => {
  const user = userEvent.setup(); addressLine(); clipboard(() => Promise.reject(new Error('denied')));
  await act(async () => { fireEvent.click(copy()); });
  const link = screen.getByRole('link', { name: `View ${MIXED} on Sepolia Etherscan` });
  expect(link.getAttribute('href')).toBe(`https://sepolia.etherscan.io/address/${MIXED}`);
  expect(link.getAttribute('target')).toBe('_blank'); expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  expect(document.activeElement).toBe(field()); await user.keyboard('{Tab}'); expect(document.activeElement).toBe(copy());
  await user.keyboard('{Tab}'); expect(document.activeElement).toBe(link);
});

test('a Polkadex address fallback is fully selectable and never gets an Ethereum explorer link', async () => {
  addressLine(ALICE); clipboard(() => Promise.reject(new Error('denied')));
  await act(async () => { fireEvent.click(copy(ALICE)); });
  expect(field(ALICE).value.slice(field(ALICE).selectionStart, field(ALICE).selectionEnd)).toBe(ALICE);
  expect(screen.queryByRole('link')).toBeNull();
});

test('an unchanged recipient during a transfer status update keeps its current clipboard attempt', async () => {
  const p = progress(), d = deferred(); clipboard(d.write); fireEvent.click(copy(ETH));
  p.snapshot.record = savedMove({ state: 'delivered' }); p.rerender();
  expect(status(ETH).textContent).toBe('The app is trying to copy this address...'); expect(copy(ETH).getAttribute('aria-disabled')).toBe('true');
  await d.finish('resolve'); expect(status(ETH).textContent).toBe('Copied.');
  expect(p.c.poll).not.toHaveBeenCalled(); expect(p.c.recoverHash).not.toHaveBeenCalled();
});

test.each(['resolve', 'reject'] as const)('account changes, disconnects, filtering and navigation discard late %s without changing saved moves or sending', async (outcome) => {
  const storage = memoryStorage(); storage.setItem(movesKey(TESTNET.id), encodeMoves([savedMove(), savedMove({ id: 'bob', sender: BOB })]));
  const m = mountApp({ storage }); await settle(m);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await m.router.navigate('/activity'); await flush(); });
  await screen.findByRole('button', { name: `Copy address ${ETH}` });
  const wallet = m.services().wallet!, win = m.services().factories.win as any, saved = storage.getItem(movesKey(TESTNET.id));
  win.injectedWeb3['polkadot-js'].enable = async () => ({ signer: {}, accounts: { get: async () => [{ address: ALICE }, { address: BOB }] } });
  for (const change of ['account', 'disconnect', 'filter', 'navigate'] as const) {
    const d = deferred(); clipboard(d.write); fireEvent.click(copy(ETH));
    await act(async () => {
      if (change === 'account') { await wallet.connect('polkadot-js'); wallet.select(BOB, 'polkadot-js'); }
      else if (change === 'disconnect') wallet.disconnect();
      else if (change === 'filter') fireEvent.change(screen.getByRole('searchbox', { name: 'Search activity' }), { target: { value: 'no-match' } });
      else { await m.router.navigate('/'); await flush(); }
    });
    const other = screen.getByRole('link', { name: 'Activity' }); other.focus(); await d.finish(outcome);
    expect(document.activeElement).toBe(other); expect(screen.queryByRole('textbox', { name: `Address ${ETH}` })).toBeNull();
    if (change === 'account') expect(status(ETH).textContent).toBe('');
    await act(async () => {
      if (change === 'account' || change === 'disconnect') { await wallet.connect('polkadot-js'); wallet.select(ALICE, 'polkadot-js'); }
      else if (change === 'filter') fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
      else { await m.router.navigate('/activity'); await flush(); }
    });
    expect(status(ETH).textContent).toBe(''); expect(copy(ETH).getAttribute('aria-disabled')).toBe('false');
  }
  expect(storage.getItem(movesKey(TESTNET.id))).toBe(saved);
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});
