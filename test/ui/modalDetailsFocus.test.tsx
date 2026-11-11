// @vitest-environment happy-dom
import { useRef } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useModalDialog } from '../../src/ui/useModalDialog.ts';

afterEach(cleanup);
function Review({ nested = false, noSummary = false }: { nested?: boolean; noSummary?: boolean }) {
  const box = useRef<HTMLDivElement>(null), heading = useRef<HTMLHeadingElement>(null);
  useModalDialog(box, heading, vi.fn());
  return <div ref={box} role="dialog"><h2 ref={heading} tabIndex={-1}>Review</h2><button>Close</button>
    <details data-testid="outer">{!noSummary && <summary>Details</summary>}
      {nested ? <details open><summary>Inner</summary><button>Copy address</button></details> : <button>Copy address</button>}
    </details><button disabled>Confirm</button></div>;
}
const tab = (shiftKey = false) => fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey });

test.each([false, true])('Shift+Tab from the review heading wraps to the visible summary (nested: %s)', (nested) => {
  render(<Review nested={nested} />); tab(true);
  expect(document.activeElement?.textContent).toBe('Details');
});

test('Tab from the last visible summary wraps to Close while Details is collapsed', () => {
  render(<Review />); screen.getByText('Details').focus(); tab();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
});

test('closing Details immediately removes its Copy button from the backward wrap target', () => {
  render(<Review />); const details = screen.getByTestId('outer'); details.setAttribute('open', '');
  tab(true); expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Copy address' }));
  details.removeAttribute('open'); screen.getByRole('heading').focus(); tab(true);
  expect(document.activeElement?.textContent).toBe('Details');
});

test('a closed section without a summary does not expose hidden controls as wrap targets', () => {
  render(<Review noSummary />); tab(true);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
});
