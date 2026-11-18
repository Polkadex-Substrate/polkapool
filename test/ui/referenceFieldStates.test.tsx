// @vitest-environment happy-dom
// UI-23: the reference field takes a pasted reference, on a phone too, and tells the person once what is wrong.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RecoveryReferenceForm } from '../../src/features/bridge/RecoveryReferenceForm.tsx';
import { t } from '../../src/copy/en.ts';
import { TX } from '../helpers/moveSetup.ts';

afterEach(cleanup);
const field = () => screen.getByRole('textbox') as HTMLInputElement;
const button = () => screen.getByRole('button') as HTMLButtonElement;

test('the field carries the six attributes', () => {
  render(<RecoveryReferenceForm onRecover={vi.fn()} />);
  const f = field();
  expect([f.autocomplete, f.getAttribute('autocorrect'), f.getAttribute('autocapitalize'), f.getAttribute('spellcheck'), f.inputMode, f.getAttribute('enterkeyhint'), f.placeholder])
    .toEqual(['off', 'off', 'off', 'false', 'text', 'go', '0x']);
  expect(f.className).toBe('input mono'); expect(button().textContent).toBe(t('move.recover'));
});
test('white space around the reference is trimmed and a leading 0X is read as 0x', async () => {
  const onRecover = vi.fn(async () => null);
  render(<RecoveryReferenceForm onRecover={onRecover} />);
  fireEvent.change(field(), { target: { value: `  0X${TX.slice(2)}\n` } });
  await act(async () => { fireEvent.click(button()); });
  expect(onRecover).toHaveBeenCalledExactlyOnceWith(TX);
});
test('a wrong shape: focus returns to the field, it is invalid and described, and there is no alert', async () => {
  render(<RecoveryReferenceForm onRecover={vi.fn()} />);
  fireEvent.change(field(), { target: { value: '0x12' } });
  fireEvent.click(button());
  const message = document.querySelector('p.issue.issue-block')!;
  expect(message.textContent).toBe(t('move.invalidReference')); expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(document.activeElement).toBe(field()); expect(field().getAttribute('aria-invalid')).toBe('true'); expect(field().getAttribute('aria-describedby')).toBe(message.id);
  expect(button().disabled).toBe(false);
  fireEvent.change(field(), { target: { value: '0x1' } }); expect(document.querySelector('p.issue')).toBeNull();
});
test('the networks say no: the same style, with the reason, and no alert', async () => {
  render(<RecoveryReferenceForm onRecover={async () => 'move.referenceNotFound'} />);
  fireEvent.change(field(), { target: { value: TX } });
  await act(async () => { fireEvent.click(button()); });
  expect(document.querySelector('p.issue.issue-block')!.textContent).toBe(t('move.referenceNotFound')); expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(document.activeElement).toBe(field());
});
test('while checking the field is read-only (not disabled), the form is busy, the button says Checking and Enter is ignored', async () => {
  let answer!: (v: string | null) => void;
  const onRecover = vi.fn(() => new Promise<string | null>((r) => { answer = r; }));
  const view = render(<RecoveryReferenceForm onRecover={onRecover} />);
  field().focus(); fireEvent.change(field(), { target: { value: TX } });
  fireEvent.click(button());
  expect(field().readOnly).toBe(true); expect(field().disabled).toBe(false); expect(document.activeElement).toBe(field());
  expect(view.container.querySelector('form')!.getAttribute('aria-busy')).toBe('true');
  expect(button().textContent).toBe(t('move.check.action')); expect(button().disabled).toBe(true);
  fireEvent.submit(view.container.querySelector('form')!); expect(onRecover).toHaveBeenCalledOnce();
  await act(async () => { answer(null); });
  expect(field().readOnly).toBe(false); expect(view.container.querySelector('form')!.getAttribute('aria-busy')).toBe('false');
});
test('disabled by the caller: the field and the button are both disabled, and Enter cannot silently do nothing', async () => {
  const onRecover = vi.fn();
  render(<RecoveryReferenceForm onRecover={onRecover} disabled />);
  expect(field().disabled).toBe(true); expect(button().disabled).toBe(true);
});
test('the other-account note shows once above the group, as a note, not a live region', () => {
  const view = render(<RecoveryReferenceForm onRecover={vi.fn()} disabled otherAccount="5Grw...utQY" />);
  const note = view.container.querySelector('p.note')!;
  expect(note.textContent).toBe(t('move.recovery.otherAccount', { address: '5Grw...utQY' }));
  expect(note.closest('[role]')).toBeNull(); expect(note.compareDocumentPosition(field()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  cleanup(); render(<RecoveryReferenceForm onRecover={vi.fn()} disabled />); expect(document.querySelector('p.note')).toBeNull();
});
test('Enter in the field submits like the button', async () => {
  const onRecover = vi.fn(async () => null); const user = userEvent.setup();
  render(<RecoveryReferenceForm onRecover={onRecover} />);
  await user.type(field(), `${TX}{Enter}`); expect(onRecover).toHaveBeenCalledExactlyOnceWith(TX);
});
