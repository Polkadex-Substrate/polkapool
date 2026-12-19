// @vitest-environment happy-dom
// #333: Enter on "Try again" moves focus to the content. Like the skip link (#331), the start of the content
// comes into view below the top bar while the bar is sticky; the browser's own scroll on focus left it under
// the bar. happy-dom does not lay pages out, so the boxes and the scroll are stubbed.
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RetryLoadButton } from '../../src/ui/reload.tsx';
import { t } from '../../src/copy/en.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function retryWith(position: 'sticky' | 'relative') {
  const onRetry = vi.fn();
  render(<><header className="topbar" style={{ position }} /><main id="main-content" tabIndex={-1}><RetryLoadButton onRetry={onRetry} /></main></>);
  const main = screen.getByRole('main');
  main.getBoundingClientRect = () => ({ top: -240 }) as DOMRect;
  document.querySelector<HTMLElement>('.topbar')!.getBoundingClientRect = () => ({ height: 69 }) as DOMRect;
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const retry = screen.getByRole('button', { name: t('move.retryLoad') });
  retry.focus();
  await userEvent.setup().keyboard('{Enter}');
  expect(onRetry).toHaveBeenCalledOnce();
  return { main, scroll };
}

test('with a sticky top bar the start of the content lands just below the bar', async () => {
  const { main, scroll } = await retryWith('sticky');
  expect(document.activeElement).toBe(main);
  expect(scroll).toHaveBeenLastCalledWith({ top: -240 + window.scrollY - 69, behavior: 'instant' });
});

test('with a top bar that scrolls with the page the start of the content lands at the top of the window', async () => {
  const { main, scroll } = await retryWith('relative');
  expect(document.activeElement).toBe(main);
  expect(scroll).toHaveBeenLastCalledWith({ top: -240 + window.scrollY, behavior: 'instant' });
});
