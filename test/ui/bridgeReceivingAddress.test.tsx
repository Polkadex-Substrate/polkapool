// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { flush } from '../helpers/fakeSession.ts';
import { ALICE, BOB } from '../helpers/moveSetup.ts';
import { t } from '../../src/copy/en.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
test('incoming moves can copy the connected Polkadex destination without requesting a transfer', async () => {
  const m = mountApp(); await settle(m);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); });
  fireEvent.click(screen.getByRole('button', { name: t('move.across') }));
  const copy = await screen.findByRole('button', { name: 'Copy Polkadex address' });
  const write = vi.fn().mockResolvedValue(undefined); vi.stubGlobal('navigator', { clipboard: { writeText: write } });
  const field = screen.getByRole('textbox', { name: 'Your Polkadex receiving address' }) as HTMLTextAreaElement;
  expect(field.value).toBe(ALICE); expect(field.readOnly).toBe(true);
  await act(async () => { fireEvent.click(copy); });
  expect(write).toHaveBeenCalledExactlyOnceWith(ALICE);
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(t('move.direction')), { target: { value: 'out' } });
  expect(screen.queryByRole('button', { name: 'Copy Polkadex address' })).toBeNull();
  fireEvent.change(screen.getByLabelText(t('move.direction')), { target: { value: 'in' } });
  await act(async () => { m.services().wallet!.disconnect(); await flush(); });
  expect(screen.queryByRole('button', { name: 'Copy Polkadex address' })).toBeNull();
  expect(screen.getByLabelText(t('move.pasteRecipient'))).toBeTruthy();
});

test.each(['resolve', 'reject'] as const)('an incoming destination change ignores the old copy when it later %ss', async (result) => {
  const m = mountApp(); await settle(m);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); });
  fireEvent.click(screen.getByRole('button', { name: t('move.across') }));
  const copy = await screen.findByRole('button', { name: 'Copy Polkadex address' });
  let finish!: () => void, fail!: () => void;
  const write = vi.fn().mockImplementationOnce(() => new Promise<void>((resolve, reject) => { finish = resolve; fail = () => reject(new Error('denied')); })).mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText: write } });
  fireEvent.click(copy);
  act(() => { m.services().move!.setAccount({ address: BOB, signer: {} }); });
  const field = screen.getByRole('textbox', { name: 'Your Polkadex receiving address' }) as HTMLTextAreaElement;
  expect(field.value).toBe(BOB);
  await act(async () => { if (result === 'resolve') finish(); else fail(); });
  expect(screen.getByRole('status', { name: 'Address copy status' }).textContent).toBe('');
  expect(document.activeElement).not.toBe(field);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy Polkadex address' })); });
  expect(write.mock.calls.map((call) => call[0])).toEqual([ALICE, BOB]);
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});
