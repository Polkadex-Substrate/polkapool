// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { MoveProgress } from '../../src/features/bridge/MoveRecords.tsx';
import type { MoveController, MoveRecord, MoveSnapshot } from '../../src/features/bridge/controller.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { hash } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { t } from '../../src/copy/en.ts';

afterEach(cleanup);
const HASH = `0x${'ab'.repeat(32)}`;
const unknown = () => savedMove({ hash: null, commitment: null, state: 'unknown' });
const input = () => screen.getByRole('textbox', { name: t('move.recoverHash') }) as HTMLInputElement;
function setup() {
  const snapshot = { record: unknown(), unchecked: [] } as unknown as MoveSnapshot;
  const recoverHash = vi.fn();
  const c = { getSnapshot: () => snapshot, subscribe: () => () => {}, recoverHash, poll: vi.fn() } as unknown as MoveController;
  const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
  const content = () => <MemoryRouter><MoveProgress svc={svc} c={c} /></MemoryRouter>;
  const view = render(content());
  return { recoverHash, update: (record: MoveRecord | null) => { snapshot.record = record; view.rerender(content()); } };
}
test.each(['id', 'network'] as const)('recovery input resets when transfer %s changes', (field) => {
  const p = setup(); fireEvent.change(input(), { target: { value: HASH } });
  const next = { ...unknown(), [field]: 'different' }; p.update(next);
  expect(input().value).toBe(''); expect(p.recoverHash).not.toHaveBeenCalled();
  const fresh = `0x${'cd'.repeat(32)}`; fireEvent.change(input(), { target: { value: fresh } });
  fireEvent.click(screen.getByRole('button', { name: t('move.recover') }));
  expect(p.recoverHash).toHaveBeenCalledExactlyOnceWith(fresh, next.id);
});
test.each(['absent', 'known'] as const)('recovery input resets after the transfer becomes %s', (state) => {
  const p = setup(); fireEvent.change(input(), { target: { value: HASH } });
  p.update(state === 'absent' ? null : { ...unknown(), hash: HASH, state: 'source' });
  expect(screen.queryByRole('textbox', { name: t('move.recoverHash') })).toBeNull();
  p.update(unknown()); expect(input().value).toBe(''); expect(p.recoverHash).not.toHaveBeenCalled();
});
test('same-transfer updates preserve the entered reference and focus', () => {
  const p = setup(); const field = input(); field.focus(); fireEvent.change(field, { target: { value: HASH } });
  p.update({ ...unknown(), received: '2' });
  expect(input()).toBe(field); expect(input().value).toBe(HASH); expect(document.activeElement).toBe(field);
  expect(p.recoverHash).not.toHaveBeenCalled();
});

test('Enter submits the current transfer reference without navigating', async () => {
  const p = setup(), user = userEvent.setup();
  p.update({ ...unknown(), id: 'current-transfer' });
  await user.type(input(), HASH); await user.keyboard('{Enter}');
  expect(p.recoverHash).toHaveBeenCalledExactlyOnceWith(HASH, 'current-transfer');
  expect(input().value).toBe(HASH);
  const form = input().closest('form'); expect(form).not.toBeNull();
  expect(fireEvent.submit(form!)).toBe(false);
  expect(p.recoverHash).toHaveBeenCalledTimes(2);
});

test.each(['', '0x123', `0x${'gg'.repeat(32)}`, 'ab'.repeat(32)])('invalid transfer reference %s has field-linked feedback and never reaches recovery', async (value) => {
  const p = setup(), user = userEvent.setup();
  fireEvent.change(input(), { target: { value } }); input().focus();
  await user.keyboard('{Enter}');
  expect(p.recoverHash).not.toHaveBeenCalled();
  const error = document.querySelector('p.issue-block') as HTMLElement;
  expect(error.textContent).toBe('Use the full reference. Start with 0x. Then add 64 more characters. Use only 0 to 9 or a to f.');
  expect(input().getAttribute('aria-invalid')).toBe('true');
  expect(input().getAttribute('aria-describedby')).toBe(error.id);
  fireEvent.change(input(), { target: { value: `  ${HASH}  ` } });
  expect(document.querySelector('p.issue-block')).toBeNull(); expect(input().getAttribute('aria-invalid')).not.toBe('true');
  await user.keyboard('{Enter}'); expect(p.recoverHash).toHaveBeenCalledExactlyOnceWith(HASH, unknown().id);
});

test('validation feedback belongs to the transfer that was edited', async () => {
  const p = setup(), user = userEvent.setup(); input().focus(); await user.keyboard('{Enter}');
  expect(document.querySelector('p.issue-block') as HTMLElement).toBeTruthy();
  p.update({ ...unknown(), id: 'another-transfer' });
  expect(document.querySelector('p.issue-block')).toBeNull(); expect(input().value).toBe('');
});

test.each(['click', 'keyboard'] as const)('invalid recovery activated by %s focuses the field on every attempt', async (activation) => {
  const p = setup(), user = userEvent.setup(), field = input();
  fireEvent.change(field, { target: { value: '0x123' } });
  const button = screen.getByRole('button', { name: t('move.recover') });
  for (let attempt = 0; attempt < 2; attempt++) {
    button.focus();
    if (activation === 'click') await user.click(button);
    else await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('0x123');
    expect(p.recoverHash).not.toHaveBeenCalled();
  }
});
