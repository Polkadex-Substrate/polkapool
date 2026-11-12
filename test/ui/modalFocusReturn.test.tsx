// @vitest-environment happy-dom
import { StrictMode, useRef, useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useModalDialog } from '../../src/ui/useModalDialog.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function Dialog({ close }: { close: () => void }) {
  const box = useRef<HTMLDivElement>(null), first = useRef<HTMLHeadingElement>(null);
  useModalDialog(box, first, close);
  return <div ref={box} role="dialog"><h2 ref={first} tabIndex={-1}>Review</h2><button onClick={close}>Close</button><button onClick={close}>Cancel</button></div>;
}
function App() {
  const [open, setOpen] = useState(false);
  return <><button onClick={() => setOpen(true)}>Review swap</button>{open && <Dialog close={() => setOpen(false)} />}<button>Other action</button></>;
}
test.each(['Escape', 'Close', 'Cancel'])('%s returns focus to the review opener', async (action) => {
  const user = userEvent.setup(); render(<App />);
  const opener = screen.getByRole('button', { name: 'Review swap' }); await user.click(opener);
  expect(document.activeElement).toBe(screen.getByRole('heading'));
  if (action === 'Escape') await user.keyboard('{Escape}');
  else await user.click(screen.getByRole('button', { name: action }));
  expect(screen.queryByRole('dialog')).toBeNull(); expect(document.activeElement).toBe(opener);
});
test('StrictMode restores the opener after repeated review cancellation', async () => {
  const user = userEvent.setup(); render(<StrictMode><App /></StrictMode>);
  const opener = screen.getByRole('button', { name: 'Review swap' });
  for (let n = 0; n < 2; n++) {
    await user.click(opener); expect(document.activeElement).toBe(screen.getByRole('heading'));
    await user.keyboard('{Escape}'); expect(document.activeElement).toBe(opener);
  }
});

// Passing characterizations of focus ownership when the review disappears.
test.each(['removed', 'disabled', 'moved'])('does not restore focus when the opener is %s', (kind) => {
  const opener = document.createElement('button'); opener.textContent = 'External opener'; document.body.append(opener); opener.focus();
  const view = render(<Dialog close={() => {}} />);
  const other = document.createElement('button'); document.body.append(other);
  if (kind === 'removed') opener.remove();
  else if (kind === 'disabled') opener.disabled = true;
  else other.focus();
  view.unmount();
  expect(document.activeElement).not.toBe(opener);
  if (kind === 'moved') expect(document.activeElement).toBe(other);
  opener.remove(); other.remove();
});

test('unmount tolerates an absent opener', () => {
  const active = vi.spyOn(document, 'activeElement', 'get').mockReturnValue(null);
  const view = render(<Dialog close={() => {}} />); active.mockRestore();
  expect(() => view.unmount()).not.toThrow();
});

test('an unrendered review tolerates missing refs without disturbing another focused action', () => {
  function Empty() {
    const box = useRef<HTMLDivElement>(null), first = useRef<HTMLHeadingElement>(null);
    useModalDialog(box, first, () => {}); return null;
  }
  const opener = document.createElement('button'), other = document.createElement('button');
  document.body.append(opener, other); opener.focus(); const view = render(<Empty />);
  other.focus(); view.unmount(); expect(document.activeElement).toBe(other);
  opener.remove(); other.remove();
});

test.each(['Escape', 'Tab'])('a composing %s does not close the review or move focus', async (key) => {
  const user = userEvent.setup(); render(<App />); await user.click(screen.getByRole('button', { name: 'Review swap' }));
  const heading = screen.getByRole('heading');
  const event = new KeyboardEvent('keydown', { key, isComposing: true, bubbles: true, cancelable: true });
  fireEvent(heading, event); expect(event.defaultPrevented).toBe(false);
  expect(screen.getByRole('dialog')).toBeTruthy(); expect(document.activeElement).toBe(heading);
  await user.keyboard('{Escape}'); expect(screen.queryByRole('dialog')).toBeNull();
});
