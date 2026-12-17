// @vitest-environment happy-dom
// #331: the skip link moves focus to the content and scrolls its start into view, below the top bar only
// while the bar is sticky. happy-dom does not lay pages out, so the boxes and the scroll are stubbed.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { blake2AsU8a } from '@polkadot/util-crypto';
import type { AppServiceFactories } from '../../src/ui/factories.ts';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';
import { App } from '../../src/App.tsx';
import { t } from '../../src/copy/en.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function skipFrom(change: (main: HTMLElement, bar: HTMLElement) => void) {
  const f = fakeSession(), timers = manualTimers();
  const factories: AppServiceFactories = { connect: async () => f.session, loadHash: async () => (b) => blake2AsU8a(b, 512), win: null, storage: memoryStorage(), ...timers, now: () => 1, random: () => 0.5, randomId: () => 'unused' };
  render(<App net={TESTNET} build={{ version: 'test', commit: 'abc', network: TESTNET.id }} framed={false} pathGateway={false} configOk factories={factories} />);
  await act(async () => { await flush(); });
  const main = document.getElementById('main-content')!, bar = document.querySelector<HTMLElement>('.topbar')!;
  main.getBoundingClientRect = () => ({ top: 152 }) as DOMRect;
  bar.getBoundingClientRect = () => ({ height: 120 }) as DOMRect;
  change(main, bar);
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  await userEvent.setup().click(screen.getByRole('link', { name: t('shell.skipToContent') }));
  return { main, scroll };
}

test('with a sticky top bar the start of the content lands just below the bar', async () => {
  const { main, scroll } = await skipFrom((_, bar) => { bar.style.position = 'sticky'; });
  expect(document.activeElement).toBe(main);
  expect(scroll).toHaveBeenLastCalledWith({ top: 32, behavior: 'instant' });
});

test('with a top bar that scrolls with the page the start of the content lands at the top of the window', async () => {
  const { main, scroll } = await skipFrom((_, bar) => { bar.style.position = 'relative'; });
  expect(document.activeElement).toBe(main);
  expect(scroll).toHaveBeenLastCalledWith({ top: 152, behavior: 'instant' });
});

test('without a top bar the start of the content lands at the top of the window', async () => {
  const { main, scroll } = await skipFrom((_, bar) => { bar.classList.remove('topbar'); });
  expect(document.activeElement).toBe(main);
  expect(scroll).toHaveBeenLastCalledWith({ top: 152, behavior: 'instant' });
});

test('without the content to skip to, the link moves nothing', async () => {
  const { main, scroll } = await skipFrom((m) => { m.removeAttribute('id'); });
  expect(document.activeElement).not.toBe(main);
  expect(scroll).not.toHaveBeenCalled();
});
