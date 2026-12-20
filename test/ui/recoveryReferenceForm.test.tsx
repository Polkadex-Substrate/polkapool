// @vitest-environment happy-dom
// Audit UI-2: a reference that the networks do not confirm keeps the field,
// the typed text and a message tied to it; a typed-in reference offers a
// "Use a new reference" action until the sending network confirms the move.
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { RecoveryReferenceForm } from '../../src/features/bridge/RecoveryReferenceForm.tsx';
import { MoveProgress } from '../../src/features/bridge/MoveRecords.tsx';
import type { MoveController, MoveRecord, MoveSnapshot } from '../../src/features/bridge/controller.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { ALICE, ETH, hash, TX } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { t } from '../../src/copy/en.ts';

afterEach(cleanup);
const OTHER = `0x${'66'.repeat(32)}`;
const field = () => screen.getByRole('textbox', { name: t('move.recoverHash') }) as HTMLInputElement;
const submit = () => screen.getByRole('button', { name: new RegExp(`${t('move.recover')}|${t('move.check.action')}`) }) as HTMLButtonElement;

test.each(['move.referenceNotFound', 'move.referenceOther', 'move.referenceUnchecked'] as const)('%s keeps the field and the typed text, with the message tied to it', async (key) => {
  const user = userEvent.setup(); let answer!: (v: string | null) => void;
  const onRecover = vi.fn(() => new Promise<string | null>((r) => { answer = r; }));
  render(<RecoveryReferenceForm onRecover={onRecover} />);
  await user.type(field(), ` ${OTHER}`); await user.click(submit());
  expect(onRecover).toHaveBeenCalledExactlyOnceWith(OTHER); expect(submit().disabled).toBe(true);
  await user.keyboard('{Enter}'); expect(onRecover).toHaveBeenCalledOnce();
  answer(key);
  const alert = await waitFor(() => { const m = document.querySelector('p.issue-block') as HTMLElement; expect(m).toBeTruthy(); return m; }); expect(alert.textContent).toBe(t(key));
  expect(field().value).toBe(` ${OTHER}`); expect(field().getAttribute('aria-invalid')).toBe('true');
  expect(field().getAttribute('aria-describedby')).toBe(alert.id); expect(document.activeElement).toBe(field()); expect(submit().disabled).toBe(false);
  await user.type(field(), 'a'); expect(document.querySelector('p.issue-block')).toBeNull(); expect(field().getAttribute('aria-invalid')).toBe('false');
});
test('a saved reference leaves no message, and an answer after the form is gone changes nothing', async () => {
  const user = userEvent.setup(); let answer!: (v: string | null) => void;
  const view = render(<RecoveryReferenceForm onRecover={() => new Promise<string | null>((r) => { answer = r; })} />);
  await user.type(field(), TX); await user.click(submit()); answer(null);
  await waitFor(() => expect(submit().disabled).toBe(false)); expect(document.querySelector('p.issue-block')).toBeNull();
  await user.click(submit()); view.unmount(); answer('move.referenceNotFound'); await Promise.resolve();
});
test('a form whose caller returns nothing settles as saved', async () => {
  const user = userEvent.setup(); const onRecover = vi.fn();
  render(<RecoveryReferenceForm onRecover={onRecover} />);
  await user.type(field(), TX); await user.click(submit());
  await waitFor(() => expect(submit().disabled).toBe(false)); expect(document.querySelector('p.issue-block')).toBeNull();
});

function progress(record: MoveRecord) {
  const snapshot = { record, unchecked: [] } as unknown as MoveSnapshot;
  const recoverHash = vi.fn(async () => 'move.referenceNotFound');
  const c = { getSnapshot: () => snapshot, subscribe: () => () => {}, recoverHash, poll: vi.fn() } as unknown as MoveController;
  const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
  const content = () => <MemoryRouter><MoveProgress svc={svc} c={c} /></MemoryRouter>;
  const view = render(content());
  return { recoverHash, update: (next: MoveRecord) => { snapshot.record = next; view.rerender(content()); } };
}
const change = () => screen.queryByRole('button', { name: t('move.changeReference') });
test.each([
  ['move.referenceNotFound', 'No match on the network for this step. Copy the reference from the wallet you used. If you just took this step, wait a minute and try this reference again.'],
  ['move.referenceOther', 'The app could not match this reference to your transaction. Check it in the wallet you used for this step.'],
] as const)('%s on a token permission explains how to check without implying funds were sent', async (key, guidance) => {
  const user = userEvent.setup();
  const p = progress(savedMove({
    form: { direction: 'in', asset: 'USDT', text: '1', recipient: '' }, sender: ETH, recipient: ALICE,
    evmTx: { from: ETH, to: `0x${'55'.repeat(20)}`, data: '0x4800', value: '0x0' },
    approval: true, state: 'unknown', hash: null, commitment: null, timeoutSeconds: null,
  }));
  p.recoverHash.mockResolvedValueOnce(key);
  await user.type(field(), OTHER);
  await user.keyboard('{Enter}');
  const error = await screen.findByText(t(key));
  expect(error.textContent).toBe(guidance);
  expect(field().getAttribute('aria-describedby')).toBe(error.id);
  expect(document.activeElement).toBe(field());
  expect(field().value).toBe(OTHER);
  expect(p.recoverHash).toHaveBeenCalledExactlyOnceWith(OTHER, 'savedmove');
  expect(submit().disabled).toBe(false);
});

test('a typed-in reference not yet confirmed can be changed, or kept', async () => {
  const user = userEvent.setup(), p = progress(savedMove({ hash: TX, commitment: null, state: 'source', entered: true }));
  expect(screen.queryByRole('textbox', { name: t('move.recoverHash') })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Use a new reference' })); expect(document.activeElement).toBe(field());
  await user.type(field(), OTHER);
  expect(submit().textContent).toBe('Track this by its reference');
  await user.click(screen.getByRole('button', { name: 'Keep the old reference' }));
  expect(p.recoverHash).not.toHaveBeenCalled();
  expect(screen.queryByRole('textbox', { name: t('move.recoverHash') })).toBeNull(); expect(document.activeElement).toBe(change());
  await user.click(change()!); await user.type(field(), OTHER); await user.click(submit());
  expect(p.recoverHash).toHaveBeenCalledExactlyOnceWith(OTHER, 'savedmove');
  expect((await waitFor(() => { const m = document.querySelector('p.issue-block') as HTMLElement; expect(m).toBeTruthy(); return m; })).textContent).toBe(t('move.referenceNotFound')); expect(field().value).toBe(OTHER);
  p.update(savedMove({ hash: OTHER, commitment: null, state: 'source', entered: true }));
  expect(screen.queryByRole('textbox', { name: t('move.recoverHash') })).toBeNull(); expect(change()).not.toBeNull();
});
test.each([
  ['sent by this app', { hash: TX, commitment: null, state: 'source' as const }],
  ['confirmed by the sending network', { hash: TX, state: 'delivery' as const, entered: true }],
  ['delivered', { hash: TX, state: 'delivered' as const, entered: true }],
])('a reference %s offers no change', (_name, patch) => {
  progress(savedMove(patch)); expect(change()).toBeNull();
  expect(screen.queryByRole('textbox', { name: t('move.recoverHash') })).toBeNull();
});
test('a move without a reference shows the form at once, with no change action', () => {
  progress(savedMove({ hash: null, commitment: null, state: 'unknown' }));
  expect(field()).toBeTruthy(); expect(change()).toBeNull();
  fireEvent.change(field(), { target: { value: TX } }); expect(field().value).toBe(TX);
});

test.each(['', TX])('composition Enter preserves reference %s until ordinary submission', async (value) => {
  const user = userEvent.setup(), onRecover = vi.fn();
  render(<RecoveryReferenceForm onRecover={onRecover} />);
  const input = field(); input.focus(); fireEvent.change(input, { target: { value } });
  expect(fireEvent.keyDown(input, { key: 'Enter', isComposing: true })).toBe(false);
  expect(fireEvent.keyDown(input, { key: 'a', isComposing: true })).toBe(true);
  expect(fireEvent.keyDown(input, { key: 'Enter', isComposing: false })).toBe(true);
  expect(input.value).toBe(value); expect(document.activeElement).toBe(input);
  expect(onRecover).not.toHaveBeenCalled(); expect(input.getAttribute('aria-invalid')).toBe('false');
  fireEvent.change(input, { target: { value: TX } });
  await user.keyboard('{Enter}');
  expect(onRecover).toHaveBeenCalledExactlyOnceWith(TX);
  await waitFor(() => expect(submit().disabled).toBe(false));
});
