// @vitest-environment happy-dom
import { afterEach, expect, test } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Listbox } from '../../src/ui/Listbox.tsx';

afterEach(cleanup);
function Choices({ selected, extra = false }: { selected: boolean; extra?: boolean }) {
  return <><Listbox label="Wallet choices"><li role="presentation"><button role="option" aria-selected={selected}>Alpha</button></li>
    <li role="presentation"><button role="option" aria-selected={false}>Beta</button></li>
    {extra && <li role="presentation"><button role="option" aria-selected={false}>Gamma</button></li>}
  </Listbox><button>Next action</button></>;
}
test.each([false, true])('list updates preserve the focused option as the only tab stop (selected account: %s)', async (selected) => {
  const user = userEvent.setup(); const view = render(<Choices selected={selected} />);
  const alpha = screen.getByRole('option', { name: 'Alpha' }), beta = screen.getByRole('option', { name: 'Beta' });
  alpha.focus(); await user.keyboard('{ArrowDown}'); expect(document.activeElement).toBe(beta);
  view.rerender(<Choices selected={selected} extra />);
  expect(document.activeElement).toBe(beta); expect(beta.tabIndex).toBe(0); expect(alpha.tabIndex).toBe(-1);
  expect(screen.getAllByRole('option').filter((option) => option.tabIndex === 0)).toEqual([beta]);
  expect(alpha.getAttribute('aria-selected')).toBe(String(selected)); expect(beta.getAttribute('aria-selected')).toBe('false');
  await user.tab(); expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Next action' }));
  await user.tab({ shift: true }); expect(document.activeElement).toBe(beta);
});

test('an update while focus is outside the list keeps focus outside and uses the selected entry point', async () => {
  const user = userEvent.setup(); const view = render(<Choices selected extra />);
  screen.getByRole('option', { name: 'Beta' }).focus(); await user.tab();
  const next = screen.getByRole('button', { name: 'Next action' }); expect(document.activeElement).toBe(next);
  view.rerender(<Choices selected />);
  expect(document.activeElement).toBe(next); expect(screen.getByRole('option', { name: 'Alpha' }).tabIndex).toBe(0);
  expect(screen.getByRole('option', { name: 'Beta' }).tabIndex).toBe(-1);
});
