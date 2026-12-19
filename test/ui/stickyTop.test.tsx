// @vitest-environment happy-dom
// #333. Measure only when revealing focus, including after a route or layout change.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { blake2AsU8a } from '@polkadot/util-crypto';
import type { AppServiceFactories } from '../../src/ui/factories.ts';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';
import { App } from '../../src/App.tsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.documentElement.style.removeProperty('--sticky-top'); });

async function mount() {
  const f = fakeSession(), timers = manualTimers();
  const factories: AppServiceFactories = { connect: async () => f.session, loadHash: async () => (b) => blake2AsU8a(b, 512), win: null, storage: memoryStorage(), ...timers, now: () => 1, random: () => 0.5, randomId: () => 'unused' };
  const view = render(<App net={TESTNET} build={{ version: 'test', commit: 'abc', network: TESTNET.id }} framed={false} pathGateway={false} configOk factories={factories} />);
  await act(async () => { await flush(); });
  const bar = document.querySelector<HTMLElement>('.topbar')!;
  return { view, bar };
}

test('the shell uses the current bar on focus and stops revealing after unmount', async () => {
  const { view, bar } = await mount();
  const scroll = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
  const measure = vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: 69 } as DOMRect);
  vi.spyOn(document, 'elementFromPoint').mockReturnValue(bar);
  bar.style.position = 'sticky';
  fireEvent.keyDown(document, { key: 'Tab' });
  expect(measure).not.toHaveBeenCalled();
  expect(document.documentElement.style.getPropertyValue('--sticky-top')).toBe('');
  const button = document.createElement('button');
  button.getBoundingClientRect = () => ({ top: 10, left: 0, width: 100 }) as DOMRect;
  document.body.append(button);
  const focus = async () => {
    button.blur();
    button.focus();
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise(resolve => setTimeout(resolve, 0));
  };
  try {
    await focus();
    expect(scroll).toHaveBeenCalledWith({ top: 10 - 69 - 8, behavior: 'instant' });
    measure.mockReturnValue({ top: 0, bottom: 127 } as DOMRect);
    await focus();
    expect(scroll).toHaveBeenLastCalledWith({ top: 10 - 127 - 8, behavior: 'instant' });
    bar.style.position = 'relative';
    await focus();
    expect(scroll).toHaveBeenCalledTimes(2);
    bar.style.position = 'sticky';
    view.unmount();
    document.body.append(bar);
    await focus();
    expect(scroll).toHaveBeenCalledTimes(2);
  } finally { button.remove(); bar.remove(); }
});
