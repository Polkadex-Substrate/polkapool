// @vitest-environment happy-dom
// UI-17: copy feedback returns to idle; a repeat is announced again; a failure never times out.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CopyDetails } from '../../src/features/activity/CopyDetails.tsx';
import { AddressLine } from '../../src/features/bridge/AddressLine.tsx';
import { ReferenceCopy } from '../../src/ui/ReferenceCopy.tsx';
import { ReceivingAddress } from '../../src/ui/ReceivingAddress.tsx';
import { PageLinkCopy } from '../../src/ui/PageLinkCopy.tsx';
import * as services from '../../src/ui/AppServices.tsx';
import { ALICE, ETH } from '../helpers/moveSetup.ts';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const controls = [
  { name: 'page link', element: <PageLinkCopy />, action: 'Copy page link', hold: 20_000 },
  { name: 'Activity details', element: <CopyDetails value="Full saved details" />, action: 'Copy details', hold: 5_000 },
  { name: 'transaction reference', element: <ReferenceCopy identity="one" value={`0x${'ab'.repeat(32)}`} label="Reference from the wallet you used" />, action: 'Copy this text. Reference from the wallet you used', hold: 5_000 },
  { name: 'bridge address', element: <AddressLine address={ETH} explorer={null} />, action: `Copy address ${ETH}`, hold: 5_000 },
  { name: 'receiving address', element: <ReceivingAddress address={ALICE} />, action: 'Copy Polkadex address', hold: 5_000 },
];
const ok = () => vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.resolve() } });
const bad = () => vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new Error('denied')) } });
const press = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };
const region = (): HTMLElement => screen.getAllByRole('status').find((r) => r.querySelector('span[id$="-message"]') !== null)!;
const message = (): HTMLElement => region().querySelector('span[id$="-message"]') as HTMLElement;

test.each(controls)('$name: copied goes back to an empty region after its hold, and not before', async (c) => {
  ok(); render(c.element); await press(c.action);
  expect(message().textContent).not.toBe('');
  act(() => { vi.advanceTimersByTime(c.hold - 1); }); expect(message().textContent).not.toBe('');
  act(() => { vi.advanceTimersByTime(1); }); expect(message().textContent).toBe('');
});
test.each(controls)('$name: a failure stays until the person acts', async (c) => {
  bad(); render(c.element); await press(c.action);
  const text = message().textContent; expect(text).not.toBe('');
  act(() => { vi.advanceTimersByTime(10 * 60_000); });
  expect(message().textContent).toBe(text); expect(screen.getByRole('textbox')).toBeTruthy();
});
test.each(controls)('$name: a second identical result replaces the message node so it is announced again', async (c) => {
  ok(); render(c.element); await press(c.action);
  const first = message().firstElementChild ?? message();
  const holder = region();
  const before = Array.from(holder.querySelectorAll('span[id$="-message"]'));
  await press(c.action);
  const after = Array.from(holder.querySelectorAll('span[id$="-message"]'));
  expect(after[0]).not.toBe(before[0]); expect(first).toBeTruthy();
});
test('the clear is silent: focus stays on the button', async () => {
  ok(); render(<CopyDetails value="x" />); const button = screen.getByRole('button', { name: 'Copy details' }); button.focus();
  await press('Copy details'); act(() => { vi.advanceTimersByTime(5_000); });
  expect(document.activeElement).toBe(button); expect(message().textContent).toBe('');
});
test('pressing Copy again restarts the hold', async () => {
  ok(); render(<CopyDetails value="x" />); await press('Copy details');
  act(() => { vi.advanceTimersByTime(4_000); }); await press('Copy details');
  act(() => { vi.advanceTimersByTime(4_000); }); expect(message().textContent).not.toBe('');
  act(() => { vi.advanceTimersByTime(1_000); }); expect(message().textContent).toBe('');
});
test('a changed value clears at once and the timer does not fire after unmount', async () => {
  ok(); const view = render(<CopyDetails value="a" />); await press('Copy details');
  view.rerender(<CopyDetails value="b" />); expect(message().textContent).toBe('');
  await press('Copy details'); view.unmount();
  expect(vi.getTimerCount()).toBe(0);
});
test('the timer comes from the injected factories when there are some, and is cleared through them', async () => {
  ok();
  const set = vi.fn((fn: () => void, ms: number) => globalThis.setTimeout(fn, ms)), clear = vi.fn((h: unknown) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>));
  vi.spyOn(services, 'useAppServices').mockReturnValue({ factories: { setTimeout: set, clearTimeout: clear } } as unknown as services.AppServicesValue);
  const view = render(<CopyDetails value="a" />); await press('Copy details');
  expect(set).toHaveBeenCalledWith(expect.any(Function), 5_000);
  view.rerender(<CopyDetails value="b" />); expect(clear).toHaveBeenCalledTimes(1);
  act(() => { vi.advanceTimersByTime(60_000); }); expect(message().textContent).toBe('');
});
