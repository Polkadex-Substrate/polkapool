// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { render as legacyRender, unmountComponentAtNode } from 'react-dom';
import { SwapRecoverySaveStatus } from '../../src/features/bridge/SwapRecoverySaveStatus.tsx';
import { MoveController } from '../../src/features/bridge/controller.ts';
import { journeyKey, movesKey } from '../../src/features/bridge/shared.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { waitForActivityPage } from '../helpers/activityPage.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { memoryStorage, flush } from '../helpers/fakeSession.ts';
import { ALICE, BOB, TX, moveSetup } from '../helpers/moveSetup.ts';
import { savedJourney, observeCheckpoint } from '../helpers/swapRecovery.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const KEY = journeyKey(TESTNET.id);
const warning = 'This browser could not save a change to the swap details. You may need them to resume a swap. If you have a swap reference, keep it before you leave. The file you export from Activity leaves these details out.';
const failed = 'Saving still failed. Stay on this page. If you have a swap reference, keep it.';
const blocked = 'Some saved swap or move details could not be read safely. The app did not change them. Keep any new transaction references. Let this site use browser storage or free up space. Do not clear data for this site. Then reload the page. Check your wallet before you start a new swap.';
const retry = () => screen.getByRole('button', { name: 'Try to save swap details again' });
const status = () => screen.getByRole('status', { name: 'Save status for the swap details' });
async function open(page: 'activity' | 'swap', readFailure = false) {
  const storage = memoryStorage(); storage.setItem(KEY, JSON.stringify(savedJourney()));
  const get = storage.getItem.bind(storage), read = vi.spyOn(storage, 'getItem').mockImplementation((key) => { if (readFailure && key === KEY) throw new Error('denied'); return get(key); });
  const m = mountApp({ storage }); await settle(m); act(() => { m.services().loadMove(); });
  await waitFor(() => expect(m.services().move).not.toBeNull()); read.mockRestore();
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); m.services().wallet!.select(ALICE, 'polkadot-js'); await flush(); });
  if (page === 'activity') { await act(async () => { await m.router.navigate('/activity'); }); await waitForActivityPage(); }
  else fireEvent.click(screen.getByRole('button', { name: t('move.across') }));
  const write = vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  return { ...m, write, c: m.services().move! };
}

test.each(['activity', 'swap'] as const)('%s exposes independent recovery retries and the exact swap reference, then confirms the save without a signature', async (page) => {
  const m = await open(page); act(() => { m.c.setForm({ text: '2' }); });
  expect((await screen.findByText(warning)).getAttribute('role')).toBe('alert');
  fireEvent.click(retry()); expect(status().textContent).toBe(failed);
  expect(screen.getByRole('button', { name: 'Copy this text. Reference for this swap' })).toBeTruthy();
  m.write.mockRestore(); fireEvent.click(retry());
  expect(status().textContent).toBe('This browser saved the change to the swap details.'); expect(screen.queryByText(warning)).toBeNull();
  expect(JSON.parse(m.storage.getItem(KEY)!).checkpoint.hash).toBe(TX);
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

test.each(['activity', 'swap'] as const)('%s explains a failed initial recovery read without offering an ineffective retry', async (page) => {
  const m = await open(page, true); expect((await screen.findByText(blocked)).getAttribute('role')).toBe('alert');
  expect(screen.queryByRole('button', { name: 'Try to save swap details again' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Copy this text. Reference for this swap' })).toBeNull();
  expect(m.storage.getItem(KEY)).toBe(JSON.stringify(savedJourney()));
});

test('account changes hide another account’s swap reference and reset temporary retry feedback', async () => {
  const m = await open('activity'); act(() => { m.c.setForm({ text: '2' }); });
  fireEvent.click(retry()); expect(status().textContent).toBe(failed);
  act(() => { m.c.setAccount({ address: BOB, signer: {} }); });
  expect(screen.queryByRole('button', { name: 'Copy this text. Reference for this swap' })).toBeNull(); expect(status().textContent).toBe('');
  expect(screen.getByRole('alert').textContent).not.toContain('your swap');
  expect(screen.getByText(warning)).toBeTruthy();
  fireEvent.click(retry()); expect(status().textContent).toBe(failed);
  expect(document.body.textContent).not.toContain(TX);
  act(() => { m.c.setAccount(null); }); expect(screen.getByText(warning)).toBeTruthy();
});

test('a late reference replaces the missing one and resets retry feedback, with manual copying if clipboard access fails', async () => {
  const m = await open('activity');
  act(() => { observeCheckpoint(m.c, null); }); fireEvent.click(retry());
  expect(screen.queryByRole('button', { name: 'Copy this text. Reference for this swap' })).toBeNull();
  expect(screen.getByText(warning).getAttribute('role')).toBe('alert');
  expect(status().textContent).toBe(failed);
  act(() => { observeCheckpoint(m.c, TX); }); expect(status().textContent).toBe('');
  const write = vi.fn().mockRejectedValue(new Error('denied')); vi.stubGlobal('navigator', { clipboard: { writeText: write } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy this text. Reference for this swap' })); await flush(); });
  expect(write).toHaveBeenCalledWith(TX);
  const field = screen.getByRole('textbox', { name: 'Reference for this swap' }) as HTMLTextAreaElement;
  expect(field.value).toBe(TX); expect(field.selectionEnd - field.selectionStart).toBe(TX.length);
  expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

test('replacing the controller resets saving feedback and successful persistence survives a fresh mount', async () => {
  const m = await open('activity'); act(() => { m.c.setForm({ text: '2' }); }); fireEvent.click(retry());
  m.write.mockRestore(); fireEvent.click(retry()); expect(status().textContent).toBe('This browser saved the change to the swap details.');
  cleanup(); const next = moveSetup({ storage: m.storage });
  const view = render(<SwapRecoverySaveStatus c={next.c} />);
  expect(screen.queryByRole('status', { name: 'Save status for the swap details' })).toBeNull();
  const write = vi.spyOn(m.storage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  act(() => { next.c.setForm({ text: '3' }); }); fireEvent.click(retry()); write.mockRestore();
  const replacement = moveSetup({ storage: m.storage }); view.rerender(<SwapRecoverySaveStatus c={replacement.c} />);
  expect(screen.queryByRole('status', { name: 'Save status for the swap details' })).toBeNull(); next.c.stop(); replacement.c.stop();
});

test('unpreserved data shows blocked recovery guidance and preserves the available reference for its owner', () => {
  const storage = memoryStorage(); storage.setItem(KEY, JSON.stringify(savedJourney()));
  storage.setItem(movesKey(TESTNET.id), '[{"future":"move"}]');
  vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  const f = moveSetup({ storage }), c = new MoveController(f.deps); c.setAccount({ address: ALICE, signer: {} });
  expect(c.getSnapshot().journeySaved).toBe(true); render(<SwapRecoverySaveStatus c={c} />);
  expect(screen.getByText(blocked)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Copy this text. Reference for this swap' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Try to save swap details again' })).toBeNull(); f.c.stop();
});

test('a retry clicked before the screen has run its effects still shows its result', () => {
  // CI race: a slow machine commits the lazily loaded Move screen and the click
  // lands before React runs that commit's effects. A legacy root always defers
  // effects to the scheduler, so here the click reliably comes first.
  const storage = memoryStorage(); storage.setItem(KEY, JSON.stringify(savedJourney()));
  const f = moveSetup({ storage }); f.c.setAccount({ address: ALICE, signer: {} });
  vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  f.c.setForm({ text: '2' }); expect(f.c.getSnapshot().journeySaved).toBe(false);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const host = document.body.appendChild(document.createElement('div'));
  legacyRender(<SwapRecoverySaveStatus c={f.c} />, host);
  retry().click();
  expect(status().textContent).toBe(failed);
  unmountComponentAtNode(host); host.remove(); f.c.stop();
});

test('retry after discarding an unsent swap confirms the change without promising a resumable swap', () => {
  const storage = memoryStorage();
  storage.setItem(KEY, JSON.stringify(savedJourney(null)));
  const f = moveSetup({ storage });
  const previous = storage.getItem(KEY);
  expect(JSON.parse(previous!).checkpoint).toEqual(savedJourney(null).checkpoint);
  const write = vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  f.c.discardUnsentSwap();
  expect(f.c.getSnapshot()).toMatchObject({ checkpoint: null, journeySaved: false });
  expect(storage.getItem(KEY)).toBe(previous);
  const view = render(<SwapRecoverySaveStatus c={f.c} />);
  expect(within(view.container).getByRole('alert').textContent).toBe(warning);
  expect(within(view.container).queryByRole('button', { name: /Copy/ })).toBeNull();
  fireEvent.click(retry());
  expect(status().textContent).toBe(failed);
  expect(storage.getItem(KEY)).toBe(previous);
  write.mockRestore();
  fireEvent.click(within(view.container).getByRole('button', { name: 'Try to save swap details again' }));
  expect(storage.getItem(KEY)).toBe('');
  expect(within(view.container).getByRole('status').textContent).toBe('This browser saved the change to the swap details.');
  const next = new MoveController(f.deps);
  expect(next.getSnapshot().checkpoint).toBeNull();
  expect(f.chain.send).not.toHaveBeenCalled();
  next.stop(); f.c.stop();
});
