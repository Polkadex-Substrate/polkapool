// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CopyDetails } from '../../src/features/activity/CopyDetails.tsx';
import { AddressLine } from '../../src/features/bridge/AddressLine.tsx';
import { ReferenceCopy } from '../../src/ui/ReferenceCopy.tsx';
import { ReceivingAddress } from '../../src/ui/ReceivingAddress.tsx';
import { PageLinkCopy } from '../../src/ui/PageLinkCopy.tsx';
import { ALICE, ETH } from '../helpers/moveSetup.ts';

const controls = [
  { name: 'page link', element: <PageLinkCopy />, action: 'Copy page link', field: 'Page link',
    pending: 'Copying page link...', failed: 'Could not copy automatically. Select the page link and copy it into your wallet app browser.' },
  { name: 'Activity details', element: <CopyDetails value="Full saved details" />, action: 'Copy details', field: 'Activity details',
    pending: 'Copying details...', failed: 'Could not copy automatically. Select the details and copy them by hand.' },
  { name: 'transaction reference', element: <ReferenceCopy identity="one" value={`0x${'ab'.repeat(32)}`} label="Reference from the wallet you used" />, action: 'Copy this text. Reference from the wallet you used', field: 'Reference from the wallet you used',
    pending: 'Trying to copy this text...', failed: 'The app could not copy this text. Select all of it and copy it by hand.' },
  { name: 'bridge address', element: <AddressLine address={ETH} explorer={null} />, action: `Copy address ${ETH}`, field: `Address ${ETH}`,
    pending: 'The app is trying to copy this address...', failed: 'Could not copy. Select the address and copy it by hand.' },
  { name: 'receiving address', element: <ReceivingAddress address={ALICE} />, action: 'Copy Polkadex address', field: 'Your Polkadex receiving address',
    pending: 'Copying address...', failed: 'Could not copy automatically. Select the address and copy it by hand.' },
];
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

test.each(controls)('$name fallback exposes the copying instructions as its accessible description', async (c) => {
  render(c.element); vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new Error('denied')) } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: c.action })); });
  const field = screen.getByRole('textbox', { name: c.field, description: c.failed });
  expect(field).toBe(document.activeElement);
  // Chromium uses a referenced node's aria-label in the description. The DOM
  // accessibility shim does not, so also require an unlabelled message target.
  const description = document.getElementById(field.getAttribute('aria-describedby')!)!;
  expect(description.getAttribute('aria-label')).toBeNull(); expect(description.textContent).toBe(c.failed);
});

test.each(controls)('$name stays focusable while busy, blocks repeat requests and leaves deliberate focus movement alone', async (c) => {
  const user = userEvent.setup(); let finish!: () => void;
  const write = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
  render(<>{c.element}<button type="button">Next action</button></>); vi.stubGlobal('navigator', { clipboard: { writeText: write } });
  const copy = screen.getByRole('button', { name: c.action }) as HTMLButtonElement; copy.focus(); await user.keyboard('{Enter}');
  expect(copy.disabled).toBe(false); expect(copy.getAttribute('aria-disabled')).toBe('true'); expect(document.activeElement).toBe(copy);
  expect(screen.getByRole('button', { name: c.action, description: c.pending })).toBe(copy);
  await user.keyboard('{Enter}'); fireEvent.click(copy); expect(write).toHaveBeenCalledOnce();
  await user.keyboard('{Tab}'); const next = screen.getByRole('button', { name: 'Next action' }); expect(document.activeElement).toBe(next);
  await act(async () => { finish(); }); expect(document.activeElement).toBe(next); expect(copy.getAttribute('aria-disabled')).toBe('false');
});

test.each(controls)('$name late failure leaves focus on the next action and keeps manual copying available', async (c) => {
  const user = userEvent.setup(); let reject!: (reason: Error) => void;
  const write = vi.fn(() => new Promise<void>((_resolve, fail) => { reject = fail; }));
  render(<>{c.element}<button type="button">Next action</button></>);
  vi.stubGlobal('navigator', { clipboard: { writeText: write } });
  const copy = screen.getByRole('button', { name: c.action }); copy.focus(); await user.keyboard('{Enter}');
  await user.tab(); const next = screen.getByRole('button', { name: 'Next action' }); expect(document.activeElement).toBe(next);
  await act(async () => { reject(new Error('denied')); });
  expect(document.activeElement).toBe(next);
  const field = screen.getByRole('textbox', { name: c.field, description: c.failed }) as HTMLTextAreaElement;
  expect(field.readOnly).toBe(true); expect(field.value.length).toBeGreaterThan(0);
  expect(copy.getAttribute('aria-disabled')).toBe('false'); expect(write).toHaveBeenCalledOnce();
  // A deliberate retry can still select the complete fallback.
  vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new Error('denied')) } });
  copy.focus(); await user.keyboard('{Enter}');
  const retriedField = screen.getByRole('textbox', { name: c.field }) as HTMLTextAreaElement;
  expect(document.activeElement).toBe(retriedField); expect(retriedField.value.slice(retriedField.selectionStart, retriedField.selectionEnd)).toBe(field.value);
});
