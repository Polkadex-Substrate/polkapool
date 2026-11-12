// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Listbox } from '../../src/ui/Listbox.tsx';

afterEach(cleanup);
function setup() {
  const select = vi.fn();
  render(<Listbox label="Wallets">{['Alpha', 'Beta', 'Bravo', 'Éclair', '2nd account'].map((name) =>
    <li key={name} role="presentation"><button role="option" aria-selected={name === 'Alpha'} onClick={() => select(name)}>{name}</button></li>)}</Listbox>);
  screen.getByRole('option', { name: 'Alpha' }).focus(); return select;
}
test('initial letters cycle through matching names and wrap without selecting', async () => {
  const user = userEvent.setup(), select = setup();
  for (const name of ['Beta', 'Bravo', 'Beta']) {
    await user.keyboard('b'); const target = screen.getByRole('option', { name });
    expect(document.activeElement).toBe(target); expect(target.tabIndex).toBe(0);
    expect(screen.getAllByRole('option').filter((o) => o.tabIndex === 0)).toEqual([target]);
  }
  expect(select).not.toHaveBeenCalled(); expect(screen.getByRole('option', { name: 'Alpha' }).getAttribute('aria-selected')).toBe('true');
});
test.each([['B', 'Beta'], ['é', 'Éclair'], ['2', '2nd account']])('initial %s focuses %s', async (key, name) => {
  const user = userEvent.setup(); const select = setup(); await user.keyboard(key);
  expect(document.activeElement).toBe(screen.getByRole('option', { name })); expect(select).not.toHaveBeenCalled();
});

// Passing compatibility checks after the initial-letter acceptance tests.
test.each(['altKey', 'ctrlKey', 'metaKey', 'isComposing'])('%s keystrokes do not navigate or select', (modifier) => {
  const select = setup(), alpha = screen.getByRole('option', { name: 'Alpha' });
  expect(fireEvent.keyDown(alpha, { key: 'b', [modifier]: true })).toBe(true);
  expect(document.activeElement).toBe(alpha); expect(select).not.toHaveBeenCalled();
});
test('unmatched letters leave focus alone; Enter and Space remain explicit selection actions', async () => {
  const user = userEvent.setup(), select = setup();
  await user.keyboard('z'); expect(document.activeElement).toBe(screen.getByRole('option', { name: 'Alpha' }));
  await user.keyboard('b'); expect(select).not.toHaveBeenCalled();
  await user.keyboard('{Enter}'); expect(select).toHaveBeenLastCalledWith('Beta');
  await user.keyboard(' '); expect(select).toHaveBeenCalledTimes(2);
});

for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'isComposing']) {
  test.each(['ArrowDown', 'ArrowUp', 'Home', 'End'])(`${modifier} + %s belongs to the browser or input method`, (key) => {
    const select = setup(); const beta = screen.getByRole('option', { name: 'Beta' }); beta.focus();
    const event = new KeyboardEvent('keydown', { key, [modifier]: true, bubbles: true, cancelable: true });
    fireEvent(beta, event);
    expect(event.defaultPrevented).toBe(false); expect(document.activeElement).toBe(beta);
    expect(beta.tabIndex).toBe(0); expect(select).not.toHaveBeenCalled();
  });
}
