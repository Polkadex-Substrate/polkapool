// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Listbox } from '../../src/ui/Listbox.tsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function setup() {
  let now = 1000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const select = vi.fn();
  render(<><Listbox label="Accounts">{['Alice', 'Bob', 'Brandon', 'Brenda', 'Émile', 'Élodie'].map((name) =>
    <li key={name} role="presentation"><button role="option" aria-selected={name === 'Alice'} onClick={select}>{name}</button></li>)}</Listbox><button>Outside</button></>);
  const option = (name: string) => screen.getByRole('option', { name });
  option('Alice').focus();
  const key = (value: string) => fireEvent.keyDown(document.activeElement!, { key: value });
  return { option, key, select, advance: (ms: number) => { now += ms; } };
}
test('a typed prefix narrows to the account and preserves focus while the name is completed', () => {
  const { option, key, select } = setup();
  for (const [letter, name] of [['b', 'Bob'], ['r', 'Brandon'], ['e', 'Brenda'], ['n', 'Brenda']]) {
    key(letter!); expect(document.activeElement).toBe(option(name!));
    expect(screen.getAllByRole('option').filter((o) => o.tabIndex === 0)).toEqual([option(name!)]);
  }
  expect(select).not.toHaveBeenCalled(); expect(option('Alice').getAttribute('aria-selected')).toBe('true');
});
test('prefix matching is case insensitive and supports accented letters', () => {
  const { key, option } = setup(); key('É'); key('L');
  expect(document.activeElement).toBe(option('Élodie'));
});
test('repeated initials cycle, then a different letter extends the prefix', () => {
  const { key, option } = setup(); key('b'); key('b'); key('b'); key('r');
  expect(document.activeElement).toBe(option('Brenda'));
});
test('a pause of 700ms starts a new prefix', () => {
  const { key, option, advance } = setup(); key('b'); advance(699); key('r');
  expect(document.activeElement).toBe(option('Brandon'));
  advance(700); key('e'); expect(document.activeElement).toBe(option('Brandon'));
  key('b'); expect(document.activeElement).toBe(option('Brenda'));
});
test('navigation keys clear the prefix', () => {
  const { key, option } = setup(); key('b'); key('r'); key('Home'); key('e');
  expect(document.activeElement).toBe(option('Alice'));
});
test('leaving the list clears its prefix without interfering with external focus', () => {
  const { key, option } = setup(); key('b'); key('r');
  const outside = screen.getByRole('button', { name: 'Outside' }); outside.focus();
  expect(document.activeElement).toBe(outside); option('Alice').focus(); key('e');
  expect(document.activeElement).toBe(option('Alice'));
});
test('an unmatched prefix falls back to the newest initial', () => {
  const { key, option } = setup(); key('b'); key('é'); expect(document.activeElement).toBe(option('Émile'));
  key('l'); expect(document.activeElement).toBe(option('Élodie'));
});
