// @vitest-environment happy-dom
import { StrictMode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TxProgress } from '../../src/ui/TxProgress.tsx';
import { MAINNET, TESTNET } from '../../src/config/networks.ts';
import type { TxState } from '../../src/core/lifecycle/txMachine.ts';

const HASH = `0x${'ab'.repeat(32)}`, NEXT = `0x${'cd'.repeat(32)}`;
const status = () => screen.getByRole('status', { name: 'Copy status for this text. Reference to check on the network' });
const button = () => screen.getByRole('button', { name: /^Copy/ }) as HTMLButtonElement;
const clipboard = (writeText: (text: string) => Promise<void>) => vi.stubGlobal('navigator', { clipboard: { writeText } });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function tracker() {
  const props = { net: TESTNET, title: 'Swap progress', state: { name: 'unconfirmed', note: 'sendUnknown' } as TxState,
    retracted: false, supportCode: 'first', txHash: HASH as string | null, vars: {}, result: null, againLabel: 'Swap again', onAgain: vi.fn() };
  const content = () => <StrictMode><TxProgress {...props} /></StrictMode>;
  const view = render(content());
  return { props, view, rerender: () => view.rerender(content()) };
}

test('an uncertain transaction reference is named, keyboard-copyable and never retries the transaction', async () => {
  const user = userEvent.setup(), p = tracker(), write = vi.fn().mockResolvedValue(undefined); clipboard(write);
  expect(screen.getByText(HASH)).toBeTruthy();
  expect(screen.getByText('Reference to check on the network')).toBeTruthy();
  const copy = screen.getByRole('button', { name: 'Copy this text. Reference to check on the network' });
  expect(copy.textContent).toBe('Copy this text');
  expect(status().textContent).toBe(''); expect(write).not.toHaveBeenCalled();
  copy.focus(); await user.keyboard('{Enter}');
  expect(write).toHaveBeenCalledExactlyOnceWith(HASH); expect(status().textContent).toBe('Copied.');
  expect(p.props.onAgain).not.toHaveBeenCalled();
});

test('copying waits for clipboard completion and prevents repeated requests', async () => {
  let finish!: () => void;
  const write = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
  tracker(); clipboard(write); fireEvent.click(button()); fireEvent.click(button());
  expect(write).toHaveBeenCalledOnce(); expect(button().getAttribute('aria-disabled')).toBe('true');
  expect(status().textContent).toBe('Trying to copy this text...');
  await act(async () => { finish(); });
  expect(status().textContent).toBe('Copied.'); expect(button().getAttribute('aria-disabled')).toBe('false');
});

test.each(['denied', 'missing', 'throws'] as const)('%s clipboard offers the full selected reference for manual copying and permits retry', async (kind) => {
  tracker();
  if (kind === 'missing') vi.stubGlobal('navigator', {});
  else clipboard(kind === 'throws' ? () => { throw new Error('unavailable'); } : () => Promise.reject(new Error('denied')));
  await act(async () => { fireEvent.click(button()); });
  const field = screen.getByRole('textbox', { name: 'Reference to check on the network' }) as HTMLTextAreaElement;
  expect(field.value).toBe(HASH); expect(field.readOnly).toBe(true);
  expect(document.activeElement).toBe(field); expect(field.selectionStart).toBe(0); expect(field.selectionEnd).toBe(HASH.length);
  expect(status().textContent).toBe('The app could not copy this text. Select all of it and copy it by hand.');
  expect(field.getAttribute('aria-describedby')).toBe(`${status().id}-message`);
  const write = vi.fn().mockResolvedValue(undefined); clipboard(write);
  await act(async () => { fireEvent.click(button()); });
  expect(write).toHaveBeenCalledExactlyOnceWith(HASH); expect(status().textContent).toBe('Copied.');
  expect(screen.queryByRole('textbox', { name: 'Reference to check on the network' })).toBeNull();
});

test.each(['resolve', 'reject'] as const)('a previous hash copy that later %ss cannot announce or focus the current reference', async (result) => {
  let finish!: () => void, fail!: () => void;
  const write = vi.fn().mockImplementationOnce(() => new Promise<void>((resolve, reject) => { finish = resolve; fail = () => reject(new Error('denied')); })).mockResolvedValue(undefined);
  const p = tracker(); clipboard(write); fireEvent.click(button());
  p.props.txHash = NEXT; p.rerender();
  expect(status().textContent).toBe(''); expect(button().getAttribute('aria-disabled')).toBe('false'); button().focus();
  await act(async () => { if (result === 'resolve') finish(); else fail(); });
  expect(status().textContent).toBe(''); expect(document.activeElement).toBe(button());
  expect(screen.queryByRole('textbox')).toBeNull();
  await act(async () => { fireEvent.click(button()); });
  expect(write.mock.calls.map((call) => call[0])).toEqual([HASH, NEXT]);
  expect(status().textContent).toBe('Copied.');
});

test.each(['hash', 'record', 'network'] as const)('changing the %s clears completed copy feedback', async (kind) => {
  const p = tracker(); clipboard(vi.fn().mockResolvedValue(undefined));
  await act(async () => { fireEvent.click(button()); });
  expect(screen.getByText('Copied.')).toBeTruthy();
  if (kind === 'hash') p.props.txHash = NEXT;
  else if (kind === 'record') p.props.supportCode = 'second';
  else p.props.net = { ...TESTNET, id: MAINNET.id };
  p.rerender(); expect(screen.queryByText('Copied.')).toBeNull(); expect(status().textContent).toBe('');
});

test('a configured explorer link also keeps the exact reference available to copy', async () => {
  const p = tracker(), write = vi.fn().mockResolvedValue(undefined); clipboard(write);
  p.props.net = { ...TESTNET, explorer: { ...TESTNET.explorer, extrinsicUrl: 'https://explorer.example/tx/{hash}' } }; p.rerender();
  expect(screen.getByRole('link', { name: 'Check this reference on the network (opens in a new tab)' }).getAttribute('href')).toBe(`https://explorer.example/tx/${HASH}`);
  await act(async () => { fireEvent.click(button()); });
  expect(write).toHaveBeenCalledExactlyOnceWith(HASH); expect(p.props.onAgain).not.toHaveBeenCalled();
});

// Characterization after the acceptance cases passed: removal must invalidate pending feedback.
test.each(['resolve', 'reject'] as const)('unmount ignores a clipboard request that later %ss', async (result) => {
  let finish!: () => void, fail!: () => void;
  const p = tracker(); clipboard(() => new Promise<void>((resolve, reject) => { finish = resolve; fail = () => reject(new Error('denied')); }));
  fireEvent.click(button()); p.view.unmount();
  const other = document.createElement('button'); document.body.append(other); other.focus();
  await act(async () => { if (result === 'resolve') finish(); else fail(); });
  expect(document.activeElement).toBe(other); expect(screen.queryByRole('status', { name: 'Copy status for this text. Reference to check on the network' })).toBeNull(); other.remove();
});

test('a missing transaction reference removes copying and invalidates a late failure', async () => {
  let fail!: () => void;
  const p = tracker(); clipboard(() => new Promise<void>((_, reject) => { fail = () => reject(new Error('denied')); }));
  fireEvent.click(button()); p.props.txHash = null; p.props.state = { name: 'unconfirmed', note: 'noHash' }; p.rerender();
  const again = screen.getByRole('button', { name: 'Swap again' }); again.focus();
  await act(async () => { fail(); });
  expect(screen.queryByRole('button', { name: /^Copy/ })).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull(); expect(document.activeElement).toBe(again);
});

test.each(['missing', 'throws'] as const)('retrying a still-%s clipboard selects the full reference again', async (kind) => {
  tracker();
  if (kind === 'missing') vi.stubGlobal('navigator', {});
  else clipboard(() => { throw new Error('unavailable'); });
  await act(async () => { fireEvent.click(button()); });
  const field = screen.getByRole('textbox', { name: 'Reference to check on the network' }) as HTMLTextAreaElement;
  field.setSelectionRange(3, 8); button().focus();
  await act(async () => { fireEvent.click(button()); });
  expect(document.activeElement).toBe(field);
  expect(field.selectionStart).toBe(0); expect(field.selectionEnd).toBe(HASH.length);
  expect(button().getAttribute('aria-disabled')).toBe('false');
});
