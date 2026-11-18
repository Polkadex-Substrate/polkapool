// @vitest-environment happy-dom
// UI-15: Space while typing a name in a wallet list is a typed character.
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Listbox } from '../../src/ui/Listbox.tsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function setup() {
  let now = 1000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const select = vi.fn();
  render(<><Listbox label="Accounts">{['Alice', 'Main account', 'Main  wallet', 'Mainly'].map((name) =>
    <li key={name} role="presentation"><button role="option" aria-selected={name === 'Alice'} onClick={() => select(name)}>{name}</button></li>)}</Listbox></>);
  const option = (name: string) => screen.getByRole('option', { name });
  option('Alice').focus();
  const key = (value: string) => fireEvent.keyDown(document.activeElement!, { key: value });
  return { option, key, select, advance: (ms: number) => { now += ms; } };
}
test('typing "ma in" quickly keeps the menu open, selects nothing and focuses the match', async () => {
  const { option, select } = setup();
  const user = userEvent.setup({ delay: null });
  await user.keyboard('main');
  await user.keyboard(' ');
  expect(select).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(option('Main account'));
  await user.keyboard('a');
  expect(select).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(option('Main account'));
});
test('the key-up after a typed Space does not click', () => {
  const { key, select } = setup();
  key('m');
  const down = fireEvent.keyDown(document.activeElement!, { key: ' ' });
  const up = fireEvent.keyUp(document.activeElement!, { key: ' ' });
  expect(down).toBe(false); expect(up).toBe(false); expect(select).not.toHaveBeenCalled();
});
test('Space with an empty buffer selects (the key-up is left alone)', async () => {
  const { select, option } = setup();
  const user = userEvent.setup({ delay: null });
  option('Main account').focus();
  await user.keyboard(' ');
  expect(select).toHaveBeenCalledWith('Main account');
});
test('Space 700 ms after the last letter selects', async () => {
  const { select, key, advance, option } = setup();
  const user = userEvent.setup({ delay: null });
  key('m'); const focused = document.activeElement as HTMLElement; expect(focused).toBe(option('Main account'));
  advance(700);
  await user.keyboard(' ');
  expect(select).toHaveBeenCalledWith('Main account');
});
test('a Space that matches nothing keeps focus and the buffer', async () => {
  const { key, option, select } = setup();
  const user = userEvent.setup({ delay: null });
  key('m'); await user.keyboard(' '); key('z');
  expect(select).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(option('Main account'));
});
test('white space runs in a name are collapsed when matching', async () => {
  const { key, option } = setup();
  const user = userEvent.setup({ delay: null });
  for (const k of 'main') key(k);
  await user.keyboard(' ');
  key('w');
  expect(document.activeElement).toBe(option('Main  wallet'));
});
test('Enter always selects, even mid-typing', async () => {
  const { key, select } = setup();
  const user = userEvent.setup({ delay: null });
  key('m'); await user.keyboard('{Enter}');
  expect(select).toHaveBeenCalledTimes(1);
});
test('the swallow flag is cleared by blur so a later key-up is not eaten', () => {
  const { key, option } = setup();
  key('m'); fireEvent.keyDown(document.activeElement!, { key: ' ' });
  (document.activeElement as HTMLElement).blur();
  option('Alice').focus();
  expect(fireEvent.keyUp(option('Alice'), { key: ' ' })).toBe(true);
});
