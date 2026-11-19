// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { activityKey, type ActivityRecord } from '../../src/core/activity/activity.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { ALICE, BOB } from '../helpers/moveSetup.ts';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';

const HASH = `0x${'ab'.repeat(32)}`, NEXT = `0x${'cd'.repeat(32)}`;
const record = (id = 'aaaa1111'): ActivityRecord => ({
  v: 1, id, network: TESTNET.id, account: ALICE, kind: 'poolAdd', state: 'finalized', createdMs: 1000, updatedMs: 1000,
  legs: [{ chain: 'polkadex', kind: 'poolAdd', state: 'finalized', txHash: HASH, sentBlock: 10 }],
  amounts: { pdex: '1000000000000', usdt: '1000000', shares: '10' }, appCommit: 'test', supportCode: `0x${id}`,
});
const copy = () => screen.getByRole('button', { name: 'Copy details' }) as HTMLButtonElement;
const status = () => screen.getByRole('status', { name: 'Activity details copy status' });
const field = () => screen.getByRole('textbox', { name: 'Activity details' }) as HTMLTextAreaElement;
const clipboard = (writeText: (text: string) => Promise<void>) => vi.stubGlobal('navigator', { clipboard: { writeText } });
function deferred() {
  let resolve!: () => void, reject!: (reason: Error) => void;
  const write = vi.fn((_text: string) => new Promise<void>((ok, fail) => { resolve = ok; reject = fail; }));
  return { write, finish: async (outcome: 'resolve' | 'reject') => {
    await act(async () => { if (outcome === 'resolve') resolve(); else reject(new Error('denied')); });
  } };
}
async function open(records = [record()]) {
  const storage = memoryStorage(); storage.setItem(activityKey(TESTNET.id), JSON.stringify(records));
  const m = mountApp({ storage }); await settle(m);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await m.router.navigate('/activity'); await flush(); });
  await screen.findByRole('heading', { name: 'Activity' }); await screen.findAllByRole('button', { name: 'Copy details' });
  return m;
}
function update(m: Awaited<ReturnType<typeof open>>) {
  act(() => { m.services().activity.upsert({ ...record(), updatedMs: 2000, legs: [{ ...record().legs[0]!, txHash: NEXT }] }); });
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

test('keyboard copying announces progress, blocks repeated clicks and reports success only after the full details reach the clipboard', async () => {
  const user = userEvent.setup(), m = await open(), d = deferred(); clipboard(d.write);
  expect(status().textContent).toBe(''); copy().focus(); await user.keyboard('{Enter}'); fireEvent.click(copy());
  expect(d.write).toHaveBeenCalledOnce(); expect(copy().getAttribute('aria-disabled')).toBe('true'); expect(status().textContent).toBe('Copying details...');
  const value = d.write.mock.calls[0]![0];
  for (const full of [ALICE, HASH, '0xaaaa1111', '1000000000000', '1000000']) expect(value).toContain(full);
  await d.finish('resolve'); expect(status().textContent).toBe('Copied.'); expect(copy().getAttribute('aria-disabled')).toBe('false');
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

test.each(['denied', 'missing', 'throws'] as const)('%s clipboard offers selected, read-only details with instructions and a successful retry', async (kind) => {
  await open();
  if (kind === 'missing') vi.stubGlobal('navigator', {});
  else clipboard(kind === 'throws' ? () => { throw new Error('unavailable'); } : () => Promise.reject(new Error('denied')));
  await act(async () => { fireEvent.click(copy()); });
  const text = field(), value = text.value;
  expect(text.readOnly).toBe(true); expect(document.activeElement).toBe(text);
  expect(text.selectionStart).toBe(0); expect(text.selectionEnd).toBe(value.length);
  for (const full of [ALICE, HASH, '0xaaaa1111', '1000000000000']) expect(value).toContain(full);
  expect(status().textContent).toBe('Could not copy automatically. Select the details and copy them by hand.');
  expect(text.getAttribute('aria-describedby')).toBe(`${status().id}-message`);
  const write = vi.fn().mockResolvedValue(undefined); clipboard(write);
  await act(async () => { fireEvent.click(copy()); });
  expect(write).toHaveBeenCalledExactlyOnceWith(value); expect(status().textContent).toBe('Copied.');
  expect(screen.queryByRole('textbox', { name: 'Activity details' })).toBeNull();
});

test.each(['resolve', 'reject'] as const)('a copy that later %ss cannot report or select the updated record; a new attempt copies the current details', async (outcome) => {
  const m = await open(), d = deferred(); clipboard(d.write); fireEvent.click(copy()); update(m);
  expect(status().textContent).toBe(''); expect(copy().getAttribute('aria-disabled')).toBe('false'); copy().focus();
  const write = vi.fn().mockResolvedValue(undefined); clipboard(write);
  await act(async () => { fireEvent.click(copy()); }); expect(status().textContent).toBe('Copied.');
  expect(write.mock.calls[0]![0]).toContain(NEXT); expect(write.mock.calls[0]![0]).not.toContain(HASH);
  await d.finish(outcome); expect(status().textContent).toBe('Copied.'); expect(document.activeElement).toBe(copy());
  expect(screen.queryByRole('textbox', { name: 'Activity details' })).toBeNull();
});

test.each(['success', 'fallback'] as const)('updating the record clears previous %s feedback without moving focus', async (outcome) => {
  const m = await open(); clipboard(() => outcome === 'success' ? Promise.resolve() : Promise.reject(new Error('denied')));
  await act(async () => { fireEvent.click(copy()); });
  const search = screen.getByRole('searchbox', { name: 'Search activity' }); search.focus(); update(m);
  expect(status().textContent).toBe(''); expect(screen.queryByRole('textbox', { name: 'Activity details' })).toBeNull();
  expect(document.activeElement).toBe(search);
});

test('two records own their copy progress, fallback, descriptions and success independently', async () => {
  await open([record(), record('bbbb2222')]); const rows = screen.getAllByRole('listitem').map((row) => within(row));
  const d = deferred(); clipboard(d.write); fireEvent.click(rows[0]!.getByRole('button', { name: 'Copy details' }));
  clipboard(() => Promise.reject(new Error('denied')));
  await act(async () => { fireEvent.click(rows[1]!.getByRole('button', { name: 'Copy details' })); });
  const statuses = rows.map((row) => row.getByRole('status', { name: 'Activity details copy status' }));
  expect(statuses[0]!.textContent).toBe('Copying details...'); expect(statuses[1]!.textContent).toContain('Could not copy automatically.');
  expect(statuses[0]!.id).not.toBe(statuses[1]!.id);
  const fallback = rows[1]!.getByRole('textbox', { name: 'Activity details' }) as HTMLTextAreaElement;
  expect(fallback.value).toContain('0xbbbb2222'); expect(fallback.value).not.toContain('0xaaaa1111');
  await d.finish('resolve'); expect(statuses[0]!.textContent).toBe('Copied.'); expect(document.activeElement).toBe(fallback);
});

test('keyboard focus follows the action row before entering the manual details below it', async () => {
  const user = userEvent.setup(); await open(); clipboard(() => Promise.reject(new Error('denied')));
  await act(async () => { fireEvent.click(copy()); });
  screen.getByRole('button', { name: 'Check on the network' }).focus();
  await user.keyboard('{Tab}'); expect(document.activeElement).toBe(copy());
  await user.keyboard('{Tab}'); expect(document.activeElement).toBe(field());
});

// Passing characterizations after the acceptance cases: lifecycle, retries and persistence.
test.each(['resolve', 'reject'] as const)('a removed row ignores late %s after filtering, dismissal or navigation and starts fresh when restored', async (outcome) => {
  const m = await open(), saved = m.services().activity.exportText();
  for (const change of ['filter', 'remove', 'navigate'] as const) {
    const d = deferred(); clipboard(d.write); fireEvent.click(copy());
    if (change === 'filter') fireEvent.change(screen.getByRole('searchbox', { name: 'Search activity' }), { target: { value: 'no-match' } });
    else if (change === 'remove') act(() => { m.services().activity.remove(record().id); });
    else await act(async () => { await m.router.navigate('/'); await flush(); });
    expect(screen.queryByRole('button', { name: 'Copy details' })).toBeNull();
    const other = screen.getByRole('link', { name: 'Activity' }); other.focus();
    await d.finish(outcome); expect(document.activeElement).toBe(other);
    expect(screen.queryByRole('textbox', { name: 'Activity details' })).toBeNull();
    if (change === 'filter') fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    else if (change === 'remove') act(() => { m.services().activity.upsert(record()); });
    else await act(async () => { await m.router.navigate('/activity'); await flush(); });
    expect(status().textContent).toBe(''); expect(copy().getAttribute('aria-disabled')).toBe('false');
  }
  expect(JSON.parse(m.services().activity.exportText())).toEqual(JSON.parse(saved)); expect(m.f.sent).toHaveLength(0);
});

test.each(['resolve', 'reject'] as const)('an account change or disconnect cannot inherit late %s feedback from the previous account', async (outcome) => {
  const m = await open([record(), { ...record('bbbb2222'), account: BOB }]);
  const wallet = m.services().wallet!, win = m.services().factories.win as any;
  win.injectedWeb3['polkadot-js'].enable = async () => ({ signer: {}, accounts: { get: async () => [{ address: ALICE }, { address: BOB }] } });
  for (const disconnect of [false, true]) {
    const d = deferred(); clipboard(d.write); fireEvent.click(copy());
    await act(async () => { if (disconnect) wallet.disconnect(); else { await wallet.connect('polkadot-js'); wallet.select(BOB, 'polkadot-js'); } });
    const other = screen.getByRole('link', { name: 'Activity' }); other.focus();
    await d.finish(outcome); expect(document.activeElement).toBe(other);
    expect(screen.queryByRole('textbox', { name: 'Activity details' })).toBeNull();
    if (!disconnect) {
      expect(status().textContent).toBe(''); const write = vi.fn().mockResolvedValue(undefined); clipboard(write);
      await act(async () => { fireEvent.click(copy()); });
      expect(write.mock.calls[0]![0]).toContain(BOB); expect(write.mock.calls[0]![0]).not.toContain(ALICE);
    }
    await act(async () => { await wallet.connect('polkadot-js'); wallet.select(ALICE, 'polkadot-js'); });
    expect(status().textContent).toBe(''); expect(copy().getAttribute('aria-disabled')).toBe('false');
  }
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

test.each(['missing', 'throws'] as const)('retrying a still-%s clipboard restores the complete selection', async (kind) => {
  await open();
  if (kind === 'missing') vi.stubGlobal('navigator', {});
  else clipboard(() => { throw new Error('unavailable'); });
  await act(async () => { fireEvent.click(copy()); }); field().setSelectionRange(3, 8); copy().focus();
  await act(async () => { fireEvent.click(copy()); });
  expect(document.activeElement).toBe(field()); expect(field().selectionStart).toBe(0); expect(field().selectionEnd).toBe(field().value.length);
  expect(copy().getAttribute('aria-disabled')).toBe('false');
});

test('an unchanged record refresh preserves its pending copy and never writes clipboard feedback into the saved history', async () => {
  const m = await open(), saved = m.services().activity.exportText(), d = deferred(); clipboard(d.write); fireEvent.click(copy());
  act(() => { m.services().activity.upsert({ ...record() }); });
  expect(status().textContent).toBe('Copying details...'); expect(copy().getAttribute('aria-disabled')).toBe('true');
  await d.finish('resolve'); expect(status().textContent).toBe('Copied.');
  expect(JSON.parse(m.services().activity.exportText())).toEqual(JSON.parse(saved)); expect(JSON.parse(m.storage.getItem(activityKey(TESTNET.id))!)).toEqual(JSON.parse(saved));
  expect(m.f.sent).toHaveLength(0);
});
