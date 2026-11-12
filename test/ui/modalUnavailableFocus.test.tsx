// @vitest-environment happy-dom
import { useRef } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useModalDialog } from '../../src/ui/useModalDialog.ts';

afterEach(cleanup);
function Review() {
  const box = useRef<HTMLDivElement>(null), heading = useRef<HTMLHeadingElement>(null);
  useModalDialog(box, heading, vi.fn());
  return <div ref={box} role="dialog"><h2 ref={heading} tabIndex={-1}>Review</h2>
    <fieldset data-testid="before"><button>Before</button></fieldset>
    <button>Available</button>
    <fieldset data-testid="after"><button>After</button></fieldset>
  </div>;
}

const states = ['hidden', 'hidden ancestor', 'inert ancestor', 'negative tabindex', 'disabled tabindex'] as const;
test.each(states)('review wrapping skips %s controls and restores them when available', (state) => {
  render(<Review />);
  const before = screen.getByRole('button', { name: 'Before' });
  const after = screen.getByRole('button', { name: 'After' });
  const containers = [screen.getByTestId('before'), screen.getByTestId('after')];
  for (const [index, button] of [before, after].entries()) {
    if (state === 'hidden') button.hidden = true;
    if (state === 'hidden ancestor') containers[index]!.hidden = true;
    if (state === 'inert ancestor') containers[index]!.setAttribute('inert', '');
    if (state === 'negative tabindex') button.tabIndex = -2;
    if (state === 'disabled tabindex') { button.tabIndex = 0; button.setAttribute('disabled', ''); }
  }
  for (const shiftKey of [false, true]) {
    screen.getByRole('heading').focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Available' }));
  }
  for (const element of [...containers, before, after]) {
    for (const attribute of ['hidden', 'inert', 'disabled', 'tabindex']) element.removeAttribute(attribute);
  }
  screen.getByRole('heading').focus(); fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
  expect(document.activeElement).toBe(before);
  fireEvent.keyDown(before, { key: 'Tab', shiftKey: true }); expect(document.activeElement).toBe(after);
});
