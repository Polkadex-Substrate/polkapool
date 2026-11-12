// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Listbox, focusListbox } from '../../src/ui/Listbox.tsx';

afterEach(cleanup);
test.each(['ArrowDown', 'ArrowUp', 'Home', 'End'])('empty lists leave %s untouched and recover when choices return', (key) => {
  const select = vi.fn();
  const choices = (present: boolean) => <><Listbox label="Wallets">{present && ['Alpha', 'Beta'].map((name) =>
    <li role="presentation" key={name}><button role="option" aria-selected={false} onClick={select}>{name}</button></li>)}</Listbox><button>Outside</button></>;
  const view = render(choices(true));
  screen.getByRole('option', { name: 'Beta' }).focus();
  view.rerender(choices(false));
  const outside = screen.getByRole('button', { name: 'Outside' }); outside.focus();
  expect(focusListbox(view.container)).toBe(false);
  const errors: unknown[] = [];
  const onError = (event: ErrorEvent) => { errors.push(event.error); event.preventDefault(); };
  window.addEventListener('error', onError);
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  try { fireEvent(screen.getByRole('listbox'), event); }
  finally { window.removeEventListener('error', onError); }
  expect(errors).toEqual([]); expect(event.defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(outside); expect(select).not.toHaveBeenCalled();
  view.rerender(choices(true)); expect(document.activeElement).toBe(outside);
  expect(focusListbox(view.container)).toBe(true);
  const alpha = screen.getByRole('option', { name: 'Alpha' }); expect(document.activeElement).toBe(alpha);
  fireEvent.keyDown(alpha, { key: 'End' }); expect(document.activeElement).toBe(screen.getByRole('option', { name: 'Beta' }));
  expect(screen.getAllByRole('option').filter((option) => option.tabIndex === 0)).toEqual([document.activeElement]);
  expect(select).not.toHaveBeenCalled();
});
